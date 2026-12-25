/** Persistent metadata-only discovery index. Search and intentions never scan audio or artwork. */
import * as SQLite from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import { pinyin } from 'pinyin-pro';
import type { Song, SearchResult, Album, Artist } from '@/api/subsonic';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useLibraries } from '@/store/libraries';
import { hashKey } from '@/lib/localLibrary';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { ownedPlayCounts } from '@/store/playCounts';
import { getCatalogSongPage } from '@/api/data';
import { trackAlbumEdition } from './albumEdition';
import { musicIndexAlbumSource, type AlbumListing, type IndexedAlbum } from './musicIndexAlbumCatalog';
export interface MusicIndexIdentity { profile: string; source: string }
export interface MusicIndexStatus { count: number; updatedAt: number }
export const LISTENING_INTENTS = [
  { key: 'focus', label: 'Focus', explanation: 'Ambient, classical and instrumental genre tags, or a moderate tagged tempo.', hours: [8, 18] },
  { key: 'calm', label: 'Unwind', explanation: 'Acoustic and ambient genre tags, or a slower tagged tempo.', hours: [18, 24] },
  { key: 'energy', label: 'More energy', explanation: 'Dance, electronic and rock genre tags, or a faster tagged tempo.', hours: [6, 19] },
  { key: 'short', label: 'A short break', explanation: 'Tracks up to four minutes, based on their actual duration.', hours: [8, 22] },
  { key: 'long', label: 'Long listening', explanation: 'Tracks at least ten minutes long.', hours: [18, 24] },
  { key: 'nineties', label: 'Back to the nineties', explanation: 'Release years from 1990 to 1999.', hours: [0, 24] },
  { key: 'unplayed', label: 'Still unheard', explanation: 'Tracks without a reported play count.', hours: [0, 24] },
  { key: 'rediscover', label: 'Hear it again', explanation: 'Previously played tracks, ordered by the fewest reported plays.', hours: [0, 24] },
  { key: 'favorites', label: 'Familiar favourites', explanation: 'Tracks marked as favourites in the indexed library.', hours: [0, 24] },
] as const;
export type ListeningIntentKey = typeof LISTENING_INTENTS[number]['key'];
export const foldMusicText = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
export function musicSearchFields(song: Song) {
  const original = [song.title, song.artist, song.album, trackAlbumEdition(song), ...(song.artists ?? []).map((x) => x.name)].filter(Boolean).join(' ');
  const full = /\p{Script=Han}/u.test(original) ? pinyin(original, { toneType: 'none', type: 'array', nonZh: 'consecutive' }) : [];
  const path = [(song as Song & { path?: string }).path, song.localUri].filter((x): x is string => typeof x === 'string').join(' ');
  return { original: foldMusicText(original), roman: foldMusicText(full.join(' ')), compact: foldMusicText(full.join('')),
    initials: foldMusicText(full.map((s) => /\p{Script=Han}/u.test(s) ? s : s[0] ?? '').join('')), path: foldMusicText(path) };
}
export function musicIndexIdentity(): MusicIndexIdentity {
  const auth = useAuthStore.getState();
  return { profile: profileScopeId(), source: hashKey(JSON.stringify([auth.offline, auth.offlineSource, useLibraries.getState().disabled])) };
}
const sameIdentity = (identity: MusicIndexIdentity) => { const active = musicIndexIdentity(); return active.profile === identity.profile && active.source === identity.source; };
interface IndexConnection { promise: Promise<SQLite.SQLiteDatabase>; active: number; touched: number }
const open = new Map<string, IndexConnection>();
function evictIdle() {
  if (open.size <= 3) return;
  for (const [key, entry] of [...open].filter(([, value]) => value.active === 0).sort((a, b) => a[1].touched - b[1].touched)) {
    if (open.size <= 3) break; open.delete(key); void entry.promise.then((handle) => handle.closeAsync()).catch(() => {});
  }
}
const ROOT = `${FileSystem.cacheDirectory}music-discovery-v1/`;
const retired = new Map<string, { accounts: WeakSet<object>; noAuth: boolean }>();
const retiredCurrent = (identity: MusicIndexIdentity) => { const auth = useAuthStore.getState().auth, state = retired.get(identity.profile); return auth ? state?.accounts.has(auth) === true : state?.noAuth === true; };
async function db(identity: MusicIndexIdentity) {
  if (!sameIdentity(identity) || retiredCurrent(identity)) throw new Error('Music source changed');
  const key = `${hashKey(identity.profile)}-${identity.source}`;
  let connection = open.get(key);
  if (!connection) {
    const promise = (async () => { await FileSystem.makeDirectoryAsync(ROOT, { intermediates: true });
      const handle = await SQLite.openDatabaseAsync(`${key}.db`, {}, ROOT.replace(/^file:\/\//, ''));
      await handle.execAsync(`PRAGMA journal_mode=WAL; PRAGMA journal_size_limit=524288;
        CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT, count INTEGER, updated INTEGER);
        CREATE TABLE IF NOT EXISTS tracks (generation TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,original TEXT,roman TEXT,compact TEXT,initials TEXT,path TEXT,genre TEXT,bpm REAL,duration REAL,year INTEGER,plays INTEGER,favourite INTEGER,PRIMARY KEY(generation,id));
        CREATE INDEX IF NOT EXISTS tracks_gen ON tracks(generation);
        CREATE INDEX IF NOT EXISTS tracks_album ON tracks(generation,json_extract(data,'$.albumId'));
        CREATE TABLE IF NOT EXISTS indexed_albums (id TEXT PRIMARY KEY, signature TEXT NOT NULL, count INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS album_catalogue (id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL, kind TEXT NOT NULL);`);
      return handle;
    })();
    connection = { promise, active: 0, touched: Date.now() }; open.set(key, connection);
    const created = connection; void promise.catch(() => { if (open.get(key) === created) open.delete(key); });
  }
  const entry = connection; entry.active++; entry.touched = Date.now(); let released = false;
  const release = () => { if (released) return; released = true; entry.active--; entry.touched = Date.now(); evictIdle(); };
  try { return { handle: await entry.promise, release }; } catch (error) { release(); throw error; }
}
export async function musicIndexStatus(identity = musicIndexIdentity()): Promise<MusicIndexStatus> {
  const owns = captureLyricOwner(identity.profile), lease = await db(identity), handle = lease.handle;
  try { const state = await handle.getFirstAsync<{ count: number; updated: number }>('SELECT count,updated FROM state WHERE id=1');
  if (!owns() || !sameIdentity(identity)) throw new Error('Music source changed');
  return { count: state?.count ?? 0, updatedAt: state?.updated ?? 0 };
  } finally { lease.release(); }
}
type IndexDb = Pick<SQLite.SQLiteDatabase, 'runAsync' | 'getAllAsync' | 'getFirstAsync'>;
type SongPage = (count: number, offset: number, source: number) => ReturnType<typeof getCatalogSongPage>;
type AlbumSource = NonNullable<ReturnType<typeof musicIndexAlbumSource>>;
interface IndexBuild {
  handle: SQLite.SQLiteDatabase;
  generation: string;
  ensureCurrent: () => void;
  verifyServer: () => Promise<void>;
  stage: (songs: Song[], count: number) => Promise<void>;
}

function trackRow(generation: string, input: Song, counts: ReturnType<typeof ownedPlayCounts>) {
  const { coverBase64: _, coverMime: __, ...song } = input;
  const fields = musicSearchFields(song);
  return [generation, song.id, JSON.stringify(song), fields.original, fields.roman, fields.compact, fields.initials, fields.path,
    foldMusicText([song.genre, ...(song.genres ?? []).map((x) => x.name)].filter(Boolean).join(' ')), song.bpm ?? 0,
    song.duration ?? 0, song.year ?? 0, Math.max(song.playCount ?? 0, counts[song.id] ?? 0), song.starred ? 1 : 0];
}

async function writeAlbums(tx: IndexDb, albums: IndexedAlbum[]) {
  for (let offset = 0; offset < albums.length; offset += 500) {
    await tx.runAsync(`INSERT INTO indexed_albums (id,signature,count)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.signature'),json_extract(value,'$.count') FROM json_each(?)`,
    JSON.stringify(albums.slice(offset, offset + 500)));
  }
}

async function publishFullIndex(build: IndexBuild, page: SongPage, listing: AlbumListing | null) {
  const { handle, generation, ensureCurrent, verifyServer, stage } = build;
  let sources = 1, expectedSources: number | undefined;
  const globalIds = new Set<string>();
  for (let source = 0; source < sources; source++) {
    let offset = 0;
    const seen = new Set<string>();
    while (true) {
      ensureCurrent();
      const result = await page(200, offset, source);
      ensureCurrent();
      if (!Number.isInteger(result.sourceCount) || result.sourceCount < 1 || result.sourceCount > 1000
        || (expectedSources !== undefined && expectedSources !== result.sourceCount)) throw new Error('Catalogue sources changed');
      sources = expectedSources = result.sourceCount;
      if (!result.songs.length) break;
      const fresh = result.songs.filter((song) => {
        if (!song?.id || typeof song.title !== 'string') throw new Error('Invalid catalogue track');
        if (seen.has(song.id)) return false;
        seen.add(song.id);
        globalIds.add(song.id);
        return true;
      });
      if (!fresh.length) throw new Error('The server repeated a catalogue page');
      offset += result.songs.length;
      if (globalIds.size > 250000 || offset > 500000) throw new Error('Catalogue is too large');
      await stage(fresh, globalIds.size);
    }
  }
  // A legacy or incomplete album listing can never enable incremental deletion.
  const comparable = listing !== null && (await handle.getAllAsync<{ id: string | null; count: number }>(
    "SELECT json_extract(data,'$.albumId') AS id, COUNT(*) AS count FROM tracks WHERE generation=? GROUP BY 1", generation,
  )).every((row) => row.id !== null && listing.albums.get(row.id)?.count === row.count)
    && [...listing.albums.values()].reduce((sum, album) => sum + album.count, 0) === globalIds.size;
  await verifyServer();
  await handle.withExclusiveTransactionAsync(async (tx) => {
    ensureCurrent();
    await tx.runAsync('DELETE FROM indexed_albums');
    await tx.runAsync('DELETE FROM album_catalogue');
    if (comparable) {
      await writeAlbums(tx, [...listing.albums.values()]);
      await tx.runAsync('INSERT INTO album_catalogue VALUES(1,?,?)', [generation, listing.kind]);
    }
    await tx.runAsync('INSERT OR REPLACE INTO state VALUES(1,?,?,?)', [generation, globalIds.size, Date.now()]);
    await tx.runAsync('DELETE FROM tracks WHERE generation<>?', generation);
    ensureCurrent();
  });
  return globalIds.size;
}

async function publishAlbumDelta(build: IndexBuild, source: AlbumSource, listing: AlbumListing): Promise<number | undefined> {
  const { handle, generation, ensureCurrent, verifyServer, stage } = build;
  const baseline = await handle.getFirstAsync<{ generation: string; count: number; kind: string }>(
    'SELECT state.generation,state.count,album_catalogue.kind FROM state JOIN album_catalogue USING (generation) WHERE state.id=1',
  );
  if (!baseline || baseline.kind !== listing.kind) return;
  const previous = await handle.getAllAsync<IndexedAlbum>('SELECT id,signature,count FROM indexed_albums');
  const known = new Map(previous.map((album) => [album.id, album]));
  const removed = previous.filter((album) => !listing.albums.has(album.id));
  const changed = [...listing.albums.values()].filter((album) => known.get(album.id)?.signature !== album.signature);
  const affected = [...removed, ...changed];
  const expectedCount = [...listing.albums.values()].reduce((sum, album) => sum + album.count, 0);
  const fetchBudget = Math.max(8, Math.min(128, Math.ceil(baseline.count / 100)));
  if (affected.length > fetchBudget || expectedCount > 250000) return;

  // Absence from an offset-paginated list is not itself proof of deletion.
  const songs = new Set<string>();
  for (const album of affected) {
    ensureCurrent();
    const detail = await source.album(album.id);
    ensureCurrent();
    const listed = listing.albums.get(album.id);
    if (!listed) {
      if (detail && (detail.songs.length !== 0 || detail.album.songCount !== 0)) return;
      continue;
    }
    if (!detail || detail.songs.length !== album.count || detail.album.songCount !== album.count) return;
    const tracks: Song[] = [];
    for (const song of detail.songs) {
      if (!song?.id || typeof song.title !== 'string' || songs.has(song.id) || (song.albumId && song.albumId !== album.id)) return;
      songs.add(song.id); tracks.push(song.albumId ? song : { ...song, albumId: album.id });
    }
    await stage(tracks, songs.size);
  }
  const ids = JSON.stringify(affected.map((album) => album.id));
  if (affected.length && await handle.getFirstAsync(`SELECT 1 FROM tracks AS incoming
    JOIN tracks AS previous ON previous.id=incoming.id AND previous.generation=?
    WHERE incoming.generation=? AND NOT EXISTS (SELECT 1 FROM json_each(?) WHERE value=json_extract(previous.data,'$.albumId')) LIMIT 1`,
  [baseline.generation, generation, ids])) {
    // A song moved out of a release whose summary did not change. Reconcile both songs from the full catalogue.
    return;
  }
  await verifyServer();
  await handle.withExclusiveTransactionAsync(async (tx) => {
    ensureCurrent();
    const current = await tx.getFirstAsync<{ generation: string }>('SELECT generation FROM state WHERE id=1');
    if (current?.generation !== baseline.generation) throw new Error('Music index changed');
    if (affected.length) {
      await tx.runAsync("DELETE FROM tracks WHERE generation=? AND json_extract(data,'$.albumId') IN (SELECT value FROM json_each(?))", [baseline.generation, ids]);
      await tx.runAsync('UPDATE tracks SET generation=? WHERE generation=?', [baseline.generation, generation]);
      await tx.runAsync('DELETE FROM indexed_albums WHERE id IN (SELECT value FROM json_each(?))', ids);
      await writeAlbums(tx, changed);
    }
    const total = await tx.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM tracks WHERE generation=?', baseline.generation);
    if (total?.count !== expectedCount) throw new Error('The server catalogue changed while indexing');
    await tx.runAsync('UPDATE state SET count=?, updated=? WHERE id=1', [expectedCount, Date.now()]);
    ensureCurrent();
  });
  return expectedCount;
}

let buildSequence = 0;
const builds = new Map<string, { sequence: number; work: Promise<number> }>();
export async function rebuildMusicIndex(identity = musicIndexIdentity(), signal?: AbortSignal, progress?: (count: number) => void, forceFull = false) {
  const owns = captureLyricOwner(identity.profile), key = `${identity.profile}|${identity.source}`, sequence = ++buildSequence;
  const previous = builds.get(key);
  const ensureCurrent = () => {
    if (signal?.aborted || !owns() || !sameIdentity(identity) || builds.get(key)?.sequence !== sequence || retiredCurrent(identity)) {
      throw new Error('Music index cancelled');
    }
  };
  const work = (async () => {
    await previous?.work.catch(() => {});
    ensureCurrent();
    const lease = await db(identity), handle = lease.handle, generation = `${Date.now()}-${sequence}`;
    try {
      ensureCurrent();
      const counts = ownedPlayCounts(), source = musicIndexAlbumSource();
      const revision = await source?.scanRevision();
      ensureCurrent();
      const listing = await source?.listing(ensureCurrent) ?? null;
      const build: IndexBuild = {
        handle, generation, ensureCurrent,
        async verifyServer() {
          ensureCurrent();
          const after = await source?.scanRevision();
          ensureCurrent();
          if (revision !== after) throw new Error('The server catalogue changed while indexing');
        },
        async stage(songs, count) {
          for (let start = 0; start < songs.length; start += 40) {
            await handle.withExclusiveTransactionAsync(async (tx) => {
              for (const song of songs.slice(start, start + 40)) {
                ensureCurrent();
                await tx.runAsync('INSERT OR REPLACE INTO tracks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', trackRow(generation, song, counts));
              }
            });
            progress?.(Math.max(0, count - songs.length + Math.min(start + 40, songs.length)));
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        },
      };
      if (!forceFull && source && listing) {
        const result = await publishAlbumDelta(build, source, listing);
        if (result !== undefined) return result;
        await handle.runAsync('DELETE FROM tracks WHERE generation=?', generation);
      }
      return await publishFullIndex(build, source?.songPage ?? getCatalogSongPage, listing);
    } catch (error) {
      await handle.runAsync("DELETE FROM tracks WHERE generation=? AND generation<>COALESCE((SELECT generation FROM state WHERE id=1),'')", generation).catch(() => {});
      throw error;
    } finally { lease.release(); }
  })();
  builds.set(key, { sequence, work });
  try { return await work; } finally { if (builds.get(key)?.sequence === sequence) builds.delete(key); }
}
const like = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;
function indexedResults(songs: Song[]): SearchResult {
  const albums = new Map<string, Album>(), artists = new Map<string, Artist>();
  for (const song of songs) {
    if (song.albumId && song.album && !albums.has(song.albumId)) albums.set(song.albumId, { id: song.albumId, name: song.album, version: trackAlbumEdition(song), artist: song.artist, coverArt: song.coverArt, year: song.year });
    const credits = song.artists?.length ? song.artists : song.artistId && song.artist ? [{ id: song.artistId, name: song.artist }] : [];
    for (const artist of credits) if (!artists.has(artist.id)) artists.set(artist.id, artist);
  }
  return { songs: songs.slice(0, 100), albums: [...albums.values()].slice(0, 30), artists: [...artists.values()].slice(0, 30) };
}
export async function searchMusicIndex(query: string, identity = musicIndexIdentity(), signal?: AbortSignal): Promise<SearchResult> {
  const owns = captureLyricOwner(identity.profile), current = () => owns() && sameIdentity(identity) && !signal?.aborted;
  if (!current()) throw new Error('Music source changed');
  const text = foldMusicText(query); if (!musicQueryReady(text)) return { songs: [], albums: [], artists: [] };
  const lease = await db(identity), handle = lease.handle, pattern = like(text), compact = like(text.replace(/\s/g, ''));
  try { const rows = await handle.getAllAsync<{ data: string }>(`SELECT data FROM tracks WHERE generation=(SELECT generation FROM state WHERE id=1)
    AND (original LIKE ? ESCAPE '\\' OR roman LIKE ? ESCAPE '\\' OR compact LIKE ? ESCAPE '\\' OR initials LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')
    ORDER BY CASE WHEN original LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, original,id LIMIT 150`, [pattern, pattern, compact, compact, pattern, pattern]);
  if (!current()) throw new Error('Music source changed');
  return indexedResults(rows.map((row) => JSON.parse(row.data) as Song));
  } finally { lease.release(); }
}
const INTENT_SQL: Record<ListeningIntentKey, string> = {
  focus: "(genre LIKE '%ambient%' OR genre LIKE '%classical%' OR genre LIKE '%instrumental%' OR bpm BETWEEN 85 AND 110)",
  calm: "(genre LIKE '%ambient%' OR genre LIKE '%acoustic%' OR genre LIKE '%chill%' OR bpm BETWEEN 45 AND 85)",
  energy: "(genre LIKE '%dance%' OR genre LIKE '%electronic%' OR genre LIKE '%rock%' OR bpm>=120)",
  short: 'duration>0 AND duration<=240', long: 'duration>=600', nineties: 'year BETWEEN 1990 AND 1999',
  unplayed: 'plays=0', rediscover: 'plays>0', favorites: 'favourite=1',
};
export async function readListeningIntent(intent: ListeningIntentKey, identity = musicIndexIdentity(), signal?: AbortSignal) {
  if (!Object.hasOwn(INTENT_SQL, intent)) return [];
  const owns = captureLyricOwner(identity.profile), lease = await db(identity), handle = lease.handle;
  try { const rows = await handle.getAllAsync<{ data: string }>(`SELECT data FROM tracks WHERE generation=(SELECT generation FROM state WHERE id=1) AND (${INTENT_SQL[intent]}) ORDER BY ${intent === 'rediscover' ? 'plays ASC,' : ''} RANDOM() LIMIT 200`);
  if (!owns() || !sameIdentity(identity) || signal?.aborted) throw new Error('Music source changed');
  return rows.map((row) => JSON.parse(row.data) as Song);
  } finally { lease.release(); }
}

/** Remove only this account's rebuildable cache. Old builders cannot republish after deletion. */
export async function clearMusicDiscoveryProfile(profile: string) {
  const state = retired.get(profile) ?? { accounts: new WeakSet<object>(), noAuth: false };
  const auth = useAuthStore.getState().auth; if (auth) state.accounts.add(auth); else state.noAuth = true; retired.set(profile, state);
  const cancelled = [];
  for (const [key, build] of builds) if (key.startsWith(`${profile}|`)) {
    builds.delete(key); cancelled.push(build.work);
  }
  await Promise.allSettled(cancelled);
  const prefix = `${hashKey(profile)}-`;
  for (const [key, connection] of open) if (key.startsWith(prefix)) {
    open.delete(key); const handle = await connection.promise.catch(() => undefined); await handle?.closeAsync().catch(() => {});
  }
  const files = await FileSystem.readDirectoryAsync(ROOT).catch(() => []);
  for (const name of files) if (name.startsWith(prefix) && /^[a-z0-9-]+\.db(?:-wal|-shm)?$/i.test(name)) await FileSystem.deleteAsync(`${ROOT}${name}`, { idempotent: true });
}
import { musicQueryReady } from '@/lib/searchGrid';
