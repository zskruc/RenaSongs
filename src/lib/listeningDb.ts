/** Profile-partitioned, batched local listening ledger and saved smart-list rules. */
import * as SQLite from 'expo-sqlite';
import type { Song } from '@/api/subsonic';
import type { ListeningCredit } from './listeningMath';
import { normalizeSmartRule, type SmartRule } from './smartRules';
import { getSongContentKind } from './currentContentKind';
import type { ListeningContentKind } from './contentKind';
import { artistRadioKey, artistRadioTracks, ARTIST_RADIO_LIMIT, type ArtistRadioSeed } from './artistRadio';
import { hashKey } from './localLibrary';
import { findPodcastEpisodeChannels } from './podcastDb';

// The old RSS queue wrote the show as both artist and album, omitted catalogue
// IDs and used "<feed hash>/<episode key>". This only selects candidates: an
// exact episode identity from this profile is still required to classify one.
const legacyPodcastCandidate = `INSTR(m.song_id,'/') BETWEEN 2 AND 8
  AND LENGTH(m.song_id)>INSTR(m.song_id,'/')
  AND SUBSTR(m.song_id,1,INSTR(m.song_id,'/')-1) NOT GLOB '*[^a-z0-9]*'
  AND CASE WHEN json_valid(m.song) THEN
    json_extract(m.song,'$.id')=m.song_id
    AND json_extract(m.song,'$.mediaKind') IS NULL
    AND NULLIF(json_extract(m.song,'$.artistId'),'') IS NULL
    AND NULLIF(json_extract(m.song,'$.albumId'),'') IS NULL
    AND m.artist<>'' AND json_extract(m.song,'$.album')=m.artist
  ELSE 0 END`;

const classifiedListeningDays = `
  CREATE VIEW IF NOT EXISTS listening_classified_days AS
  WITH legacy AS (
    SELECT m.*, CASE WHEN json_valid(m.song) THEN
      CASE WHEN json_extract(m.song,'$.mediaKind') IS NULL AND json_extract(m.song,'$.id')=m.song_id
        AND json_type(m.song,'$.podcastChannelId')='text'
        THEN COALESCE(NULLIF(TRIM(json_extract(m.song,'$.podcastChannelId')),''),p.channel_id)
        ELSE p.channel_id END
      ELSE NULL END episode_channel
    FROM listening_days m
      LEFT JOIN listening_podcast_identity p ON p.profile=m.profile AND p.song_id=m.song_id
        AND (${legacyPodcastCandidate})
  )
  SELECT profile,CASE WHEN episode_channel IS NULL THEN 'music' ELSE 'podcast' END kind,day,song_id,
    CASE WHEN episode_channel IS NULL THEN song
      ELSE json_set(song,'$.mediaKind','podcast','$.podcastChannelId',episode_channel) END song,
    artist,seconds,plays
  FROM legacy
  UNION ALL
  SELECT profile,kind,day,song_id,song,artist,seconds,plays FROM listening_spoken_days;`;

let opening: Promise<SQLite.SQLiteDatabase> | undefined;
async function database() {
  if (!opening) opening = SQLite.openDatabaseAsync('resonus-music-tools.db').then(async (db) => {
    await db.execAsync(`PRAGMA journal_mode=WAL; PRAGMA journal_size_limit=524288;
      CREATE TABLE IF NOT EXISTS listening_meta(profile TEXT PRIMARY KEY NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, started_at INTEGER);
      CREATE TABLE IF NOT EXISTS listening_days(profile TEXT NOT NULL, day TEXT NOT NULL, song_id TEXT NOT NULL, song TEXT NOT NULL, artist TEXT NOT NULL, seconds REAL NOT NULL, plays INTEGER NOT NULL, PRIMARY KEY(profile,day,song_id));
      CREATE TABLE IF NOT EXISTS listening_spoken_days(profile TEXT NOT NULL,kind TEXT NOT NULL,day TEXT NOT NULL,song_id TEXT NOT NULL,song TEXT NOT NULL,artist TEXT NOT NULL,seconds REAL NOT NULL,plays INTEGER NOT NULL,PRIMARY KEY(profile,kind,day,song_id));
      CREATE TABLE IF NOT EXISTS listening_details(
        profile TEXT NOT NULL,kind TEXT NOT NULL,day TEXT NOT NULL,hour INTEGER NOT NULL,
        genre_key TEXT NOT NULL,genre TEXT NOT NULL,seconds REAL NOT NULL,
        PRIMARY KEY(profile,kind,day,hour,genre_key));
      CREATE TABLE IF NOT EXISTS listening_podcast_identity(profile TEXT NOT NULL,song_id TEXT NOT NULL,channel_id TEXT NOT NULL,PRIMARY KEY(profile,song_id));
      ${classifiedListeningDays}
      CREATE TABLE IF NOT EXISTS artist_radios(profile TEXT NOT NULL, radio_key TEXT NOT NULL, tracks TEXT NOT NULL, refreshed_at INTEGER NOT NULL, PRIMARY KEY(profile,radio_key));
      CREATE TABLE IF NOT EXISTS smart_rules(profile TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(profile,id));`);
    return db;
  }).catch((error) => { opening = undefined; throw error; });
  return opening;
}
let writing: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = writing.catch(() => {}).then(work);
  writing = next;
  return next;
}
function safeSong(song: Song): Song {
  // Never persist playable URLs, local paths, comments, authentication or transient queue flags.
  return { id: song.id, title: song.title, artist: song.artist, album: song.album,
    albumId: song.albumId, artistId: song.artistId, coverArt: song.coverArt && !/:\/\//.test(song.coverArt) ? song.coverArt : undefined,
    duration: song.duration, year: song.year, mediaKind: song.mediaKind, podcastChannelId: song.podcastChannelId };
}

/** Record an exact identity without rewriting old playback credits or the
 * backup. Retain verified classifications when the podcast cache is cleared. */
async function resolveLegacyPodcastIdentities(
  db: SQLite.SQLiteDatabase, profile: string, check: () => void,
): Promise<void> {
  const batchSize = 256;
  let next = '';
  while (true) {
    check();
    const rows = await db.getAllAsync<{ song_id: string }>(`
      SELECT DISTINCT m.song_id FROM listening_days m WHERE m.profile=? AND m.song_id>?
        AND (${legacyPodcastCandidate})
        AND NOT EXISTS (SELECT 1 FROM listening_podcast_identity p WHERE p.profile=m.profile AND p.song_id=m.song_id)
      ORDER BY m.song_id LIMIT ?`, profile, next, batchSize);
    check();
    if (!rows.length) return;
    const ids = rows.map(({ song_id }) => song_id);
    const matches = await findPodcastEpisodeChannels(hashKey(profile), ids).catch(() => new Map<string, string>());
    check();
    const proven = ids.flatMap((id) => {
      const channelId = matches.get(id);
      return channelId && id.startsWith(`${channelId}/`) ? [{ id, channelId }] : [];
    });
    if (proven.length) {
      await db.withExclusiveTransactionAsync(async (tx) => {
        check();
        await tx.runAsync(`
          INSERT OR IGNORE INTO listening_podcast_identity(profile,song_id,channel_id)
          SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.channelId') FROM json_each(?)`,
        profile, JSON.stringify(proven));
        check();
      });
    }
    if (rows.length < batchSize) return;
    next = ids[ids.length - 1];
  }
}

export async function listeningPreferences(profile: string): Promise<{ enabled: boolean; startedAt?: number }> {
  await writing.catch(() => {});
  const db = await database();
  const result = await db.getFirstAsync<{ enabled: number; started_at: number | null }>('SELECT enabled,started_at FROM listening_meta WHERE profile=?', profile);
  return { enabled: result ? result.enabled === 1 : true, startedAt: result?.started_at ?? undefined };
}
export function setListeningEnabled(profile: string, enabled: boolean): Promise<void> {
  return serialized(async () => {
    const db = await database();
    await db.runAsync('INSERT INTO listening_meta(profile,enabled) VALUES(?,?) ON CONFLICT(profile) DO UPDATE SET enabled=excluded.enabled', profile, enabled ? 1 : 0);
  });
}

type PendingListeningCredit = ListeningCredit & { kind: ListeningContentKind; genre: string };
const pending = new Map<string, PendingListeningCredit>();
const profileVersions = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | undefined;
let consecutiveFailures = 0;
function boundGenre(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 100) : '';
}
function addPending(credit: PendingListeningCredit) {
  const key = JSON.stringify([credit.profile, credit.day, credit.song.id, credit.kind, credit.hour, credit.genre.toLowerCase()]);
  const old = pending.get(key);
  pending.set(key, old ? { ...credit, seconds: old.seconds + credit.seconds, plays: old.plays + credit.plays, at: Math.min(old.at, credit.at) } : credit);
}
function scheduleFlush() {
  // A persistent storage failure must not start an endless background retry loop.
  // Credits remain pending; a track/pause/manual flush can try again later.
  if (!timer && pending.size && consecutiveFailures < 3) timer = setTimeout(() => { timer = undefined; void flushListeningCredits().catch(() => {}); }, 15_000);
}
export function queueListeningCredit(credit: ListeningCredit) {
  const kind = getSongContentKind(credit.song);
  const genre = kind === 'music' ? boundGenre(credit.song.genre) || boundGenre(credit.song.genres?.[0]?.name) : '';
  addPending({ ...credit, kind, genre, song: { ...credit.song, mediaKind: kind } }); scheduleFlush();
}
export function flushListeningCredits(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = undefined; }
  const batch = [...pending.values()].map((credit) => ({ credit, version: profileVersions.get(credit.profile) ?? 0 })); pending.clear();
  if (!batch.length) return writing.then(() => {}, () => {});
  return serialized(async () => {
    try {
      const db = await database();
      await db.withTransactionAsync(async () => {
        for (const { credit: row, version } of batch) {
          if ((profileVersions.get(row.profile) ?? 0) !== version) continue;
          await db.runAsync('INSERT INTO listening_meta(profile,enabled,started_at) VALUES(?,1,?) ON CONFLICT(profile) DO UPDATE SET started_at=CASE WHEN started_at IS NULL THEN excluded.started_at ELSE MIN(started_at,excluded.started_at) END', row.profile, row.at);
          if (row.song.mediaKind === 'podcast' || row.song.mediaKind === 'audiobook') {
            await db.runAsync(`INSERT INTO listening_spoken_days(profile,kind,day,song_id,song,artist,seconds,plays) VALUES(?,?,?,?,?,?,?,?)
              ON CONFLICT(profile,kind,day,song_id) DO UPDATE SET song=excluded.song,artist=excluded.artist,seconds=seconds+excluded.seconds,plays=plays+excluded.plays`,
            row.profile, row.song.mediaKind, row.day, row.song.id, JSON.stringify(safeSong(row.song)), row.song.artist ?? '', row.seconds, row.plays);
          } else await db.runAsync(`INSERT INTO listening_days(profile,day,song_id,song,artist,seconds,plays) VALUES(?,?,?,?,?,?,?)
              ON CONFLICT(profile,day,song_id) DO UPDATE SET song=excluded.song,artist=excluded.artist,seconds=seconds+excluded.seconds,plays=plays+excluded.plays`,
            row.profile, row.day, row.song.id, JSON.stringify(safeSong(row.song)), row.song.artist ?? '', row.seconds, row.plays);
          if (validDetailHour(row.hour) && row.seconds > 0) {
            await db.runAsync(`INSERT INTO listening_details(profile,kind,day,hour,genre_key,genre,seconds) VALUES(?,?,?,?,?,?,?)
              ON CONFLICT(profile,kind,day,hour,genre_key) DO UPDATE SET seconds=seconds+excluded.seconds`,
            row.profile, row.kind, row.day, row.hour, row.genre.toLowerCase(), row.genre, row.seconds);
          }
        }
      });
      consecutiveFailures = 0;
    } catch (error) {
      consecutiveFailures++;
      for (const { credit, version } of batch) if ((profileVersions.get(credit.profile) ?? 0) === version) addPending(credit);
      scheduleFlush();
      throw error;
    }
  });
}

/** Called with the raw URL|username scope when a saved account is removed. */
export function clearMusicToolsProfile(profile: string): Promise<void> {
  profileVersions.set(profile, (profileVersions.get(profile) ?? 0) + 1);
  const discardPending = () => {
    for (const [key, credit] of pending) if (credit.profile === profile) pending.delete(key);
    if (!pending.size && timer) { clearTimeout(timer); timer = undefined; }
  };
  discardPending();
  return serialized(async () => {
    const db = await database();
    // Existing serialized writes finish before this transaction; their failed
    // batches cannot restore credits after the profile generation was changed.
    discardPending();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM listening_days WHERE profile=?', profile);
      await db.runAsync('DELETE FROM listening_spoken_days WHERE profile=?', profile);
      await db.runAsync('DELETE FROM listening_details WHERE profile=?', profile);
      await db.runAsync('DELETE FROM listening_podcast_identity WHERE profile=?', profile);
      await db.runAsync('DELETE FROM artist_radios WHERE profile=?', profile);
      await db.runAsync('DELETE FROM listening_meta WHERE profile=?', profile);
      await db.runAsync('DELETE FROM smart_rules WHERE profile=?', profile);
    });
  });
}

export async function homeListeningTotals(profile: string) {
  const version = profileVersions.get(profile) ?? 0;
  const check = () => {
    if (version !== (profileVersions.get(profile) ?? 0)) throw new Error('Listening profile changed');
  };
  await flushListeningCredits();
  return serialized(async () => {
    check();
    const db = await database();
    await resolveLegacyPodcastIdentities(db, profile, check);
    const totals = await db.getFirstAsync<{ seconds: number; activeDays: number; songs: number }>(
      `SELECT COALESCE(SUM(seconds), 0) seconds, COUNT(DISTINCT day) activeDays, COUNT(DISTINCT song_id) songs
       FROM listening_classified_days WHERE profile=? AND kind='music' AND seconds>0`, profile);
    check();
    return totals ?? { seconds: 0, activeDays: 0, songs: 0 };
  });
}

export interface ListeningSummary {
  seconds: number; plays: number; songs: number;
  days: { day: string; seconds: number }[];
  top: { song: Song; seconds: number; plays: number }[];
  artists: { name: string; seconds: number }[];
}
export async function listeningSummary(profile: string, from: string, until: string, kind: ListeningContentKind = 'music'): Promise<ListeningSummary> {
  const version = profileVersions.get(profile) ?? 0;
  const check = () => {
    if (version !== (profileVersions.get(profile) ?? 0)) throw new Error('Listening profile changed');
  };
  await flushListeningCredits();
  return serialized(async () => {
  check();
  const db = await database(), args = [profile, kind, from, until];
  if (kind !== 'audiobook') await resolveLegacyPodcastIdentities(db, profile, check);
  const table = 'listening_classified_days';
  const where = 'profile=? AND kind=? AND day>=? AND day<?';
  const total = await db.getFirstAsync<{ seconds: number; plays: number; songs: number }>(`SELECT COALESCE(SUM(seconds),0) seconds,COALESCE(SUM(plays),0) plays,COUNT(DISTINCT song_id) songs FROM ${table} WHERE ${where}`, args);
  const days = await db.getAllAsync<{ day: string; seconds: number }>(`SELECT day,SUM(seconds) seconds FROM ${table} WHERE ${where} GROUP BY day ORDER BY day`, args);
  const top = await db.getAllAsync<{ song: string; seconds: number; plays: number }>(`SELECT song,SUM(seconds) seconds,SUM(plays) plays FROM ${table} WHERE ${where} GROUP BY song_id ORDER BY seconds DESC LIMIT 30`, args);
  const artists = await db.getAllAsync<{ name: string; seconds: number }>(`SELECT artist name,SUM(seconds) seconds FROM ${table} WHERE ${where} GROUP BY artist ORDER BY seconds DESC LIMIT 10`, args);
  check();
  return { seconds: total?.seconds ?? 0, plays: total?.plays ?? 0, songs: total?.songs ?? 0, days,
    top: top.flatMap((row) => { try { return [{ ...row, song: JSON.parse(row.song) as Song }]; } catch { return []; } }), artists };
  });
}

export type ListeningRankSort = 'seconds' | 'plays';
export interface ListeningArtistRank {
  key: string;
  id?: string;
  name: string;
  song: Song;
  seconds: number;
  plays: number;
}
export interface ListeningAlbumRank extends ListeningArtistRank {
  artist: string;
}

export interface HomeArtistRank {
  key: string;
  id?: string;
  name: string;
  plays: number;
  albumCovers: string[];
}

/** Music-only rankings stay in SQLite. Artwork comes from the same listening
 * ledger, so a shelf needs no per-artist metadata requests. */
export async function homeArtistRankPage(profile: string, offset: number, limit: number, current: () => boolean): Promise<HomeArtistRank[]> {
  const version = profileVersions.get(profile) ?? 0;
  const check = () => {
    if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Listening profile changed');
  };
  check(); await flushListeningCredits(); check();
  return serialized(async () => {
    check(); const db = await database(); check();
    const field = (key: string) => `CASE WHEN json_valid(song) THEN CASE
      WHEN json_type(song,'$.${key}')='text' THEN NULLIF(TRIM(json_extract(song,'$.${key}')),'') END END`;
    const rows = await db.getAllAsync<{ key: string; id: string | null; name: string; plays: number; covers: string | null }>(`
      WITH fields AS (
        SELECT TRIM(artist) name,day,plays,${field('artistId')} id,
          ${field('albumId')} album_id,${field('coverArt')} cover_id
        FROM listening_classified_days WHERE profile=? AND kind='music' AND artist<>'' AND plays>0
      ), entries AS (
        SELECT *,CASE WHEN id IS NULL THEN 'name:'||name ELSE 'id:'||id END artist_key
        FROM fields WHERE name<>''
      ), ranked AS (
        SELECT artist_key,id,name,SUM(plays) plays,MAX(day) latest_day
        FROM entries GROUP BY artist_key ORDER BY plays DESC,artist_key LIMIT ? OFFSET ?
      ), albums AS (
        SELECT entries.artist_key,entries.album_id,SUM(entries.plays) plays,
          COALESCE(entries.cover_id,entries.album_id) cover_id,MAX(entries.day) latest_day
        FROM entries JOIN ranked USING(artist_key)
        WHERE entries.album_id IS NOT NULL GROUP BY entries.artist_key,entries.album_id
      ), numbered AS (
        SELECT *,ROW_NUMBER() OVER (PARTITION BY artist_key ORDER BY plays DESC,album_id) position FROM albums
      )
      SELECT ranked.artist_key key,ranked.id,ranked.name,ranked.plays,
        (SELECT group_concat(cover_id,char(10)) FROM (
          SELECT cover_id FROM numbered WHERE artist_key=ranked.artist_key AND position<=3 ORDER BY position
        )) covers FROM ranked ORDER BY plays DESC,ranked.artist_key`, profile, limit, offset);
    check();
    return rows.map(({ key, id, name, plays, covers }) => ({
      key, id: id ?? undefined, name, plays, albumCovers: [...new Set(covers?.split('\n') ?? [])],
    }));
  });
}

export interface ListeningReport extends ListeningSummary {
  /** Earliest actual ledger day for this profile/content kind, even outside
   * the selected window. Imported history can predate the device preference. */
  firstRecordedDay?: string;
  days: { day: string; seconds: number; plays: number }[];
  activeDays: number;
  artistCount: number;
  albumCount: number;
  artistRanks: ListeningArtistRank[];
  albumRanks: ListeningAlbumRank[];
  /** Collected separately from legacy daily totals. */
  details?: {
    hourly: { hour: number; seconds: number }[];
    genres: { genre: string; seconds: number }[];
    taggedSeconds: number;
  };
}

function validDetailHour(hour: unknown): hour is number {
  return typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour < 24;
}

function reportSong(raw: string, id: string): Song | undefined {
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || Array.isArray(value) || value.id !== id || typeof value.title !== 'string') return;
    const text = (key: string) => typeof value[key] === 'string' ? value[key] as string : undefined;
    const number = (key: string) => typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0 ? value[key] as number : undefined;
    return safeSong({ id, title: value.title, artist: text('artist'), album: text('album'),
      albumId: text('albumId'), artistId: text('artistId'), coverArt: text('coverArt'),
      duration: number('duration'), year: number('year'), podcastChannelId: text('podcastChannelId'),
      mediaKind: value.mediaKind === 'music' || value.mediaKind === 'podcast' || value.mediaKind === 'audiobook' ? value.mediaKind : undefined });
  } catch { return; }
}

/** Rank the previous 90 days in SQLite and keep only one song per artist. */
export async function listeningRadioSeeds(profile: string, from: string, until: string, current: () => boolean): Promise<ArtistRadioSeed[]> {
  const version = profileVersions.get(profile) ?? 0;
  const check = () => {
    if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Listening profile changed');
  };
  check();
  await flushListeningCredits();
  check();
  return serialized(async () => {
    check();
    const db = await database();
    await resolveLegacyPodcastIdentities(db, profile, check);
    const rows = await db.getAllAsync<{ artistId: string | null; artist: string; song: string; songId: string }>(`
      WITH music AS (
        SELECT day,song_id,song,TRIM(artist) artist,seconds,plays,
          CASE WHEN json_valid(song) THEN CASE WHEN json_type(song,'$.artistId')='text'
            THEN NULLIF(TRIM(json_extract(song,'$.artistId')),'') END END artistId
        FROM listening_classified_days WHERE profile=? AND kind='music' AND day>=? AND day<? AND (seconds>0 OR plays>0)
      )
      SELECT artistId,artist,song,song_id songId,MAX(day) latest FROM music WHERE artist<>'' AND json_valid(song)
      GROUP BY CASE WHEN artistId IS NOT NULL THEN 'id:'||artistId ELSE 'name:'||LOWER(artist) END
      ORDER BY SUM(seconds) DESC, SUM(plays) DESC, latest DESC LIMIT ?`, profile, from, until, ARTIST_RADIO_LIMIT);
    check();
    const items = new Map<string, ArtistRadioSeed>();
    for (const row of rows) {
      const song = reportSong(row.song, row.songId);
      const key = artistRadioKey(row.artist, row.artistId ?? undefined);
      if (song && !items.has(key)) items.set(key, { key, name: row.artist, artistId: row.artistId ?? undefined, song });
    }
    return [...items.values()];
  });
}

export async function readArtistRadio(profile: string, key: string, current: () => boolean): Promise<{ tracks: Song[]; refreshedAt: number }> {
  return serialized(async () => {
    if (!current()) throw new Error('Radio profile changed');
    const db = await database();
    const row = await db.getFirstAsync<{ tracks: string; refreshed_at: number }>(
      'SELECT tracks,refreshed_at FROM artist_radios WHERE profile=? AND radio_key=?', profile, key,
    );
    if (!current()) throw new Error('Radio profile changed');
    if (row) {
      try {
        const saved: unknown = JSON.parse(row.tracks);
        if (Array.isArray(saved)) return { tracks: artistRadioTracks(saved, []), refreshedAt: row.refreshed_at };
      } catch { /* Rebuild an unreadable snapshot. */ }
    }
    return { tracks: [], refreshedAt: 0 };
  });
}

export function saveArtistRadio(profile: string, key: string, tracks: Song[], current: () => boolean): Promise<void> {
  const version = profileVersions.get(profile) ?? 0;
  const snapshot = artistRadioTracks(tracks, []);
  const check = () => {
    if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Radio profile changed');
  };
  return serialized(async () => {
    check();
    const db = await database();
    await db.withExclusiveTransactionAsync(async (tx) => {
      check();
      await tx.runAsync(`INSERT INTO artist_radios(profile,radio_key,tracks,refreshed_at) VALUES(?,?,?,?)
        ON CONFLICT(profile,radio_key) DO UPDATE SET tracks=excluded.tracks,refreshed_at=excluded.refreshed_at`,
      profile, key, JSON.stringify(snapshot), Date.now());
      await tx.runAsync(`DELETE FROM artist_radios WHERE profile=? AND radio_key NOT IN (
        SELECT radio_key FROM artist_radios WHERE profile=? ORDER BY refreshed_at DESC,radio_key LIMIT ?
      )`, profile, profile, ARTIST_RADIO_LIMIT * 3);
      check();
    });
  });
}

/** A detailed report is opt-in. Widgets keep using the inexpensive summary.
 * All ranking and distinct counts run in native SQLite before the bounded
 * result reaches JS; no library scan or per-item metadata request is needed. */
export async function listeningReport(
  profile: string, from: string, until: string, kind: ListeningContentKind = 'music',
  sort: ListeningRankSort = 'seconds', current: () => boolean = () => true,
): Promise<ListeningReport> {
  const version = profileVersions.get(profile) ?? 0;
  const check = () => {
    if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Listening report changed');
  };
  check(); await flushListeningCredits(); check();
  return serialized(async () => {
    check(); const db = await database(); check();
    if (kind !== 'audiobook') await resolveLegacyPodcastIdentities(db, profile, check);
    const table = 'listening_classified_days';
    const args = [profile, kind, from, until];
    const where = 'profile=? AND kind=? AND day>=? AND day<?';
    const firstDay = await db.getFirstAsync<{ day: string | null }>(
      `SELECT MIN(day) day FROM ${table} WHERE profile=? AND kind=?
        AND (seconds>0 OR plays>0) AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
        AND date(day,'+0 days')=day`, profile, kind);
    check();
    // Legacy or damaged metadata must not make real numeric listening totals
    // disappear. JSON fields are only used after json_valid has succeeded.
    const textField = (key: string) => `CASE WHEN json_valid(song) THEN CASE WHEN json_type(song,'$.${key}')='text' THEN NULLIF(TRIM(json_extract(song,'$.${key}')),'') END END`;
    const tagged = `WITH fields AS (
      SELECT day,song_id,song,TRIM(artist) artist,seconds,plays,
        ${textField('artistId')} artist_id,${textField('albumId')} album_id,
        ${textField('album')} album_name,${textField('albumArtist')} album_artist
      FROM ${table} WHERE ${where}
    ), entries AS (
      SELECT *,CASE WHEN artist_id IS NOT NULL THEN 'id:'||artist_id WHEN artist<>'' THEN 'name:'||artist END artist_key,
        CASE WHEN album_id IS NOT NULL THEN 'id:'||album_id
          WHEN album_name IS NOT NULL THEN 'name:'||album_name||char(0)||COALESCE(album_artist,artist,'') END album_key
      FROM fields WHERE seconds>0 OR plays>0
    )`;
    const order = sort === 'plays' ? 'plays DESC,seconds DESC' : 'seconds DESC,plays DESC';
    const totals = await db.getFirstAsync<{
      seconds: number; plays: number; songs: number; activeDays: number; artistCount: number; albumCount: number;
    }>(`${tagged} SELECT COALESCE(SUM(seconds),0) seconds,COALESCE(SUM(plays),0) plays,
      COUNT(DISTINCT song_id) songs,COUNT(DISTINCT day) activeDays,
      COUNT(DISTINCT artist_key) artistCount,COUNT(DISTINCT album_key) albumCount FROM entries`, args);
    check();
    const days = await db.getAllAsync<{ day: string; seconds: number; plays: number }>(
      `SELECT day,SUM(seconds) seconds,SUM(plays) plays FROM ${table} WHERE ${where} GROUP BY day ORDER BY day`, args);
    check();
    const hourly = await db.getAllAsync<{ hour: number; seconds: number }>(
      `SELECT hour,SUM(seconds) seconds FROM listening_details WHERE ${where} GROUP BY hour ORDER BY hour`, args);
    check();
    const genreRows = kind === 'music' && hourly.length ? await db.getAllAsync<{ genre: string; seconds: number; tagged_seconds: number }>(
      `WITH genres AS (
        SELECT MIN(genre) genre,SUM(seconds) seconds FROM listening_details
        WHERE ${where} AND genre_key<>'' GROUP BY genre_key
      ) SELECT genre,seconds,SUM(seconds) OVER () tagged_seconds FROM genres
      ORDER BY seconds DESC,genre LIMIT 7`, args) : [];
    check();
    // SQLite's single MAX aggregate binds the representative bare columns to
    // the most recent recorded day, so renamed tracks do not show stale titles.
    const top = await db.getAllAsync<{ song_id: string; song: string; seconds: number; plays: number }>(
      `${tagged} SELECT song_id,song,SUM(seconds) seconds,SUM(plays) plays,MAX(day) latest_day
        FROM entries GROUP BY song_id ORDER BY ${order},song_id LIMIT 30`, args);
    check();
    const artists = await db.getAllAsync<{ key: string; id: string | null; name: string; song_id: string; song: string; seconds: number; plays: number }>(
      `${tagged} SELECT artist_key key,artist_id id,artist name,song_id,song,SUM(seconds) seconds,SUM(plays) plays,MAX(day) latest_day
        FROM entries WHERE artist_key IS NOT NULL GROUP BY artist_key ORDER BY ${order},artist_key LIMIT 30`, args);
    check();
    const albums = await db.getAllAsync<{ key: string; id: string | null; name: string | null; artist: string; song_id: string; song: string; seconds: number; plays: number }>(
      `${tagged} SELECT album_key key,album_id id,album_name name,COALESCE(album_artist,artist,'') artist,song_id,song,
        SUM(seconds) seconds,SUM(plays) plays,MAX(day) latest_day
        FROM entries WHERE album_key IS NOT NULL GROUP BY album_key ORDER BY ${order},album_key LIMIT 30`, args);
    check();
    const artistRanks = artists.flatMap((row): ListeningArtistRank[] => {
      const song = reportSong(row.song, row.song_id);
      return song ? [{ key: row.key, id: row.id ?? undefined, name: row.name, song, seconds: row.seconds, plays: row.plays }] : [];
    });
    const albumRanks = albums.flatMap((row): ListeningAlbumRank[] => {
      const song = reportSong(row.song, row.song_id);
      return song ? [{ key: row.key, id: row.id ?? undefined, name: row.name ?? '', artist: row.artist, song, seconds: row.seconds, plays: row.plays }] : [];
    });
    return { seconds: totals?.seconds ?? 0, plays: totals?.plays ?? 0, songs: totals?.songs ?? 0,
      firstRecordedDay: firstDay?.day ?? undefined,
      activeDays: totals?.activeDays ?? 0, artistCount: totals?.artistCount ?? 0, albumCount: totals?.albumCount ?? 0,
      days, top: top.flatMap((row) => {
        const song = reportSong(row.song, row.song_id);
        return song ? [{ song, seconds: row.seconds, plays: row.plays }] : [];
      }), artists: artists.slice(0, 10).map((row) => ({ name: row.name, seconds: row.seconds })), artistRanks, albumRanks,
      details: hourly.length ? { hourly, genres: genreRows.map(({ genre, seconds }) => ({ genre, seconds })), taggedSeconds: genreRows[0]?.tagged_seconds ?? 0 } : undefined };
  });
}
export async function savedSmartRules(profile: string): Promise<SmartRule[]> {
  await writing.catch(() => {});
  const rows = await (await database()).getAllAsync<{ data: string }>('SELECT data FROM smart_rules WHERE profile=? ORDER BY id', profile);
  return rows.flatMap((row) => { try { const rule = normalizeSmartRule(JSON.parse(row.data)); return rule ? [rule] : []; } catch { return []; } });
}
export function saveSmartRule(profile: string, rule: SmartRule, current: () => boolean = () => true): Promise<void> {
  const normalized = normalizeSmartRule(rule);
  if (!normalized) return Promise.reject(new Error('Invalid smart playlist rule'));
  const version = profileVersions.get(profile) ?? 0;
  return serialized(async () => {
    const check = () => { if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Library changed'); };
    check(); const db = await database(); check();
    await db.withExclusiveTransactionAsync(async (tx) => { await tx.runAsync('INSERT INTO smart_rules(profile,id,data) VALUES(?,?,?) ON CONFLICT(profile,id) DO UPDATE SET data=excluded.data', profile, normalized.id, JSON.stringify(normalized)); check(); });
  });
}
/** Replace only this account's rules, in one transaction, on explicit local undo. */
export function replaceSmartRules(profile: string, value: unknown, current: () => boolean): Promise<void> {
  if (!Array.isArray(value)) throw new Error('Invalid smart playlist rules');
  const rules = value.map((item) => {
    const rule = normalizeSmartRule(item);
    if (!rule) throw new Error('Invalid smart playlist rule');
    return rule;
  });
  const version = profileVersions.get(profile) ?? 0;
  return serialized(async () => {
    const check = () => { if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Library changed'); };
    check();
    const db = await database();
    await db.withExclusiveTransactionAsync(async (tx) => {
      check();
      await tx.runAsync('DELETE FROM smart_rules WHERE profile=?', profile);
      for (const rule of rules) {
        check();
        await tx.runAsync('INSERT INTO smart_rules(profile,id,data) VALUES(?,?,?)', profile, rule.id, JSON.stringify(rule));
      }
      check();
    });
  });
}
export function deleteSmartRule(profile: string, id: string, current: () => boolean = () => true): Promise<void> {
  const version = profileVersions.get(profile) ?? 0;
  return serialized(async () => {
    const check = () => { if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Library changed'); };
    check(); const db = await database(); check();
    await db.withExclusiveTransactionAsync(async (tx) => { await tx.runAsync('DELETE FROM smart_rules WHERE profile=? AND id=?', profile, id); check(); });
  });
}

export interface ListeningLedgerBackup {
  version: 1;
  preferences: { enabled: boolean; startedAt?: number };
  rows: { day: string; song: Song; seconds: number; plays: number }[];
  details?: ListeningDetailBackupRow[];
}
interface ListeningDetailBackupRow {
  kind: ListeningContentKind;
  day: string;
  hour: number;
  genre: string;
  seconds: number;
}

export function validateListeningLedger(raw: unknown): ListeningLedgerBackup {
  const x = raw as ListeningLedgerBackup;
  if (!x || x.version !== 1 || !x.preferences || typeof x.preferences.enabled !== 'boolean' || !Array.isArray(x.rows) || x.rows.length > 100000) throw new Error('Invalid listening history');
  const seen = new Set<string>();
  const rows = x.rows.map((r) => {
    const kind = r?.song?.mediaKind ?? 'music';
    if (!['music', 'podcast', 'audiobook'].includes(kind) || !r || !/^\d{4}-\d{2}-\d{2}$/.test(r.day) || !r.song || typeof r.song.id !== 'string' || !r.song.id || r.song.id.length > 1024
      || typeof r.song.title !== 'string' || r.song.title.length > 500 || !Number.isFinite(r.seconds) || r.seconds < 0 || r.seconds > 86400
      || !Number.isInteger(r.plays) || r.plays < 0 || r.plays > 100000 || seen.has(JSON.stringify([kind, r.day, r.song.id]))) throw new Error('Invalid listening history row');
    seen.add(JSON.stringify([kind, r.day, r.song.id]));
    return { day: r.day, song: safeSong(r.song), seconds: r.seconds, plays: r.plays };
  });
  let details: ListeningDetailBackupRow[] | undefined;
  if (x.details !== undefined) {
    if (!Array.isArray(x.details) || x.details.length > 100000) throw new Error('Invalid listening details');
    const detailKeys = new Set<string>();
    details = x.details.map((r) => {
      if (!r || !['music', 'podcast', 'audiobook'].includes(r.kind) || typeof r.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.day) ||
        !validDetailHour(r.hour) || typeof r.genre !== 'string' || r.genre.length > 100 ||
        (r.kind !== 'music' && r.genre !== '') || !Number.isFinite(r.seconds) || r.seconds <= 0 || r.seconds > 86400) {
        throw new Error('Invalid listening detail');
      }
      const genre = boundGenre(r.genre);
      const key = JSON.stringify([r.kind, r.day, r.hour, genre.toLowerCase()]);
      if (detailKeys.has(key)) throw new Error('Invalid listening detail');
      detailKeys.add(key);
      return { kind: r.kind, day: r.day, hour: r.hour, genre, seconds: r.seconds };
    });
  }
  return { version: 1, preferences: { enabled: x.preferences.enabled, startedAt: Number.isFinite(x.preferences.startedAt) ? x.preferences.startedAt : undefined }, rows, details };
}
export async function exportListeningLedger(profile: string): Promise<ListeningLedgerBackup> {
  await flushListeningCredits();
  return serialized(async () => {
    const db = await database();
    const rows = await db.getAllAsync<{ day: string; song: string; seconds: number; plays: number }>(`SELECT day,song,seconds,plays FROM listening_days WHERE profile=? UNION ALL SELECT day,song,seconds,plays FROM listening_spoken_days WHERE profile=? ORDER BY day LIMIT 100001`, profile, profile);
    const pref = await db.getFirstAsync<{ enabled: number; started_at: number | null }>('SELECT enabled,started_at FROM listening_meta WHERE profile=?', profile);
    const details = await db.getAllAsync<ListeningDetailBackupRow>(
      'SELECT kind,day,hour,genre,seconds FROM listening_details WHERE profile=? ORDER BY kind,day,hour,genre_key LIMIT 100001', profile);
    return validateListeningLedger({ version: 1, preferences: { enabled: pref ? pref.enabled === 1 : true, startedAt: pref?.started_at ?? undefined },
      rows: rows.map((r) => ({ ...r, song: JSON.parse(r.song) })), details });
  });
}
/** Merge with MAX by day/song, so importing the same file never doubles totals. */
export function importListeningLedger(profile: string, raw: unknown, current: () => boolean, replace = false): Promise<void> {
  const value = validateListeningLedger(raw), version = profileVersions.get(profile) ?? 0;
  return serialized(async () => {
    const check = () => { if (!current() || version !== (profileVersions.get(profile) ?? 0)) throw new Error('Library changed'); };
    check(); const db = await database(); check();
    await db.withExclusiveTransactionAsync(async (tx) => {
      if (replace) {
        check();
        await tx.runAsync('DELETE FROM listening_days WHERE profile=?', profile);
        await tx.runAsync('DELETE FROM listening_spoken_days WHERE profile=?', profile);
        await tx.runAsync('DELETE FROM listening_details WHERE profile=?', profile);
        await tx.runAsync('DELETE FROM listening_meta WHERE profile=?', profile);
      }
      for (const r of value.rows) {
        check();
        if (r.song.mediaKind === 'podcast' || r.song.mediaKind === 'audiobook') {
          await tx.runAsync(`INSERT INTO listening_spoken_days(profile,kind,day,song_id,song,artist,seconds,plays) VALUES(?,?,?,?,?,?,?,?)
            ON CONFLICT(profile,kind,day,song_id) DO UPDATE SET seconds=MAX(seconds,excluded.seconds),plays=MAX(plays,excluded.plays)`, profile, r.song.mediaKind, r.day, r.song.id, JSON.stringify(r.song), r.song.artist ?? '', r.seconds, r.plays);
        } else await tx.runAsync(`INSERT INTO listening_days(profile,day,song_id,song,artist,seconds,plays) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(profile,day,song_id) DO UPDATE SET seconds=MAX(seconds,excluded.seconds),plays=MAX(plays,excluded.plays)`, profile, r.day, r.song.id, JSON.stringify(r.song), r.song.artist ?? '', r.seconds, r.plays);
      }
      const details = value.details ?? [];
      for (let offset = 0; offset < details.length; offset += 400) {
        check();
        const batch = details.slice(offset, offset + 400).map((r) => ({ ...r, genreKey: r.genre.toLowerCase() }));
        await tx.runAsync(`INSERT INTO listening_details(profile,kind,day,hour,genre_key,genre,seconds)
          SELECT ?,json_extract(value,'$.kind'),json_extract(value,'$.day'),json_extract(value,'$.hour'),
            json_extract(value,'$.genreKey'),json_extract(value,'$.genre'),json_extract(value,'$.seconds')
          FROM json_each(?) WHERE true
          ON CONFLICT(profile,kind,day,hour,genre_key) DO UPDATE SET seconds=MAX(seconds,excluded.seconds)`, profile, JSON.stringify(batch));
      }
      check(); await tx.runAsync('INSERT INTO listening_meta(profile,enabled,started_at) VALUES(?,?,?) ON CONFLICT(profile) DO NOTHING', profile, value.preferences.enabled ? 1 : 0, value.preferences.startedAt ?? null);
      check();
    });
  });
}
