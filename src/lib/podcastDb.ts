/**
 * Podcasts kept on the device, one SQLite database per profile. Not in the
 * download catalog, which can be emptied for space; a show the user opened is
 * theirs, so it lives here and not in a disposable cache.
 *
 * `podcast_channels` is both what gets refreshed and what was read from each
 * feed, including the error when the last read failed and the validators that
 * make the next read cheap. `podcast_episodes` is what the last read listed,
 * `podcast_favorites` the user's own hearts: a row is a favorited channel
 * (`kind = 'channel'`, `channel_id` its own id) or a favorited episode
 * (`kind = 'episode'`, `channel_id` the show it belongs to) — `channel_id`
 * names the show either way. `podcast_added` is the shows the user asked to keep:
 * opening one stores it too, and only this tells them apart. A column only earns existing when SQL reads it;
 * everything else is the `data` blob, which is what the getters hand back.
 */
import { NEXT_PODCAST_EPISODE_LIMIT } from './homeShelfLimits';
import * as FileSystem from 'expo-file-system/legacy';
import * as SQLite from 'expo-sqlite';

import { hashKey } from '@/lib/localLibrary';
import { podcastUrlExtension as urlExtension } from './podcastMedia';
import { isManualOffline } from '@/api/netGate';

import type { PodcastChannel, PodcastEpisode } from '@/api/subsonic';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA journal_size_limit = 524288;
CREATE TABLE IF NOT EXISTS podcast_transcript_cache(episode_id TEXT PRIMARY KEY NOT NULL,channel_id TEXT NOT NULL,url TEXT NOT NULL,data TEXT NOT NULL,updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS podcast_transcript_channel ON podcast_transcript_cache(channel_id);
CREATE TABLE IF NOT EXISTS podcast_channels (
  id TEXT PRIMARY KEY NOT NULL,
  feed_url TEXT NOT NULL,
  title TEXT NOT NULL,
  last_published_at INTEGER,
  refreshed_at INTEGER,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS podcast_episodes (
  id TEXT PRIMARY KEY NOT NULL,
  channel_id TEXT NOT NULL,
  published_at INTEGER,
  url TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS podcast_episodes_channel
  ON podcast_episodes(channel_id, published_at DESC);
CREATE INDEX IF NOT EXISTS podcast_recent_playable
  ON podcast_episodes(published_at DESC, id ASC, channel_id) WHERE url IS NOT NULL AND url <> '';
CREATE TABLE IF NOT EXISTS podcast_favorites (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  channel_id TEXT,
  favorited_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS podcast_favorites_order
  ON podcast_favorites(kind, favorited_at DESC);
CREATE TABLE IF NOT EXISTS podcast_added (
  channel_id TEXT PRIMARY KEY NOT NULL,
  added_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS podcast_auto_download (
  channel_id TEXT PRIMARY KEY NOT NULL
);
CREATE TABLE IF NOT EXISTS podcast_downloads (
  episode_id TEXT PRIMARY KEY NOT NULL,
  channel_id TEXT NOT NULL,
  file TEXT NOT NULL,
  bytes INTEGER,
  downloaded_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS podcast_downloads_channel
  ON podcast_downloads(channel_id, downloaded_at DESC);
CREATE TABLE IF NOT EXISTS podcast_progress (
  episode_id TEXT PRIMARY KEY NOT NULL,
  channel_id TEXT NOT NULL,
  position_sec REAL NOT NULL,
  duration_sec REAL NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS podcast_access (
  channel_id TEXT PRIMARY KEY NOT NULL,
  last_accessed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS podcast_manual_downloads (
  episode_id TEXT PRIMARY KEY NOT NULL,
  requested_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS podcast_maintenance (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  last_started_at INTEGER,
  last_completed_at INTEGER
);
CREATE TABLE IF NOT EXISTS podcast_smart_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  channel_ids TEXT NOT NULL,
  episode_status TEXT NOT NULL,
  max_duration_sec INTEGER,
  episode_order TEXT NOT NULL,
  episode_limit INTEGER NOT NULL
);
`;

const ROOT = `${FileSystem.documentDirectory}podcasts/`;

const open = new Map<string, Promise<SQLite.SQLiteDatabase>>();

// Only locale-sorted identities are retained, never complete episode blobs.
// Writes and these reads share writeQueue.
const alphaEpisodePages = new Map<string, { scope: string; channel: string; ids: string[]; bytes: number }>();
const ALPHA_PAGE_CACHE_BYTES = 4 * 1024 * 1024;
function clearEpisodePageOrder(scope: string, channel?: string): void {
  for (const [key, value] of alphaEpisodePages) {
    if (value.scope === scope && (channel === undefined || value.channel === channel)) alphaEpisodePages.delete(key);
  }
}

function cacheEpisodePageOrder(key: string, scope: string, channel: string, ids: string[]): void {
  const bytes = ids.reduce((sum, id) => sum + id.length * 2 + 32, 0);
  if (bytes > ALPHA_PAGE_CACHE_BYTES) return;
  alphaEpisodePages.delete(key);
  let used = [...alphaEpisodePages.values()].reduce((sum, value) => sum + value.bytes, 0);
  while (alphaEpisodePages.size >= 8 || used + bytes > ALPHA_PAGE_CACHE_BYTES) {
    const oldest = alphaEpisodePages.keys().next().value;
    if (oldest === undefined) break;
    used -= alphaEpisodePages.get(oldest)!.bytes; alphaEpisodePages.delete(oldest);
  }
  alphaEpisodePages.set(key, { scope, channel, ids, bytes });
}

/** Where one profile's podcasts are kept. */
export function podcastDbDir(scope: string): string {
  return `${ROOT}${scope}/`;
}

/** The file a show's picture is saved to: derived from the show and its
 *  address, so a reader finds the same path without being told it. It lives
 *  next to the database, not in the downloads folder — the picture belongs
 *  to the kept show, and "delete all downloads" must not take it away. */
function podcastArtFile(scope: string, channelId: string, imageUrl: string): string {
  return `${podcastDbDir(scope)}art/${hashKey(`${channelId}|${imageUrl}`)}.${urlExtension(imageUrl, 'jpg')}`;
}
const PODCAST_ART_BUDGET_MS = 2000;
let artSequence = 0;

/** Files a show's picture, once: the feed read that brought the address brings
 * the bytes too, so manual offline has a real file to draw and expo-image's
 * evictable cache is no longer a promise. `known` is what an earlier read filed
 * for the same show, remembered on its row: one stat says whether those bytes
 * are still on disk, which is why the folder no longer has to be listed every
 * time the database opens. The path is what the row remembers, so drawing the
 * cover stays synchronous. A picture that will not land is not a failed read:
 * the show is already on the device, so this answers nothing. */
export async function savePodcastArt(
  scope: string,
  channelId: string,
  imageUrl: string,
  known?: string,
  current: () => boolean = () => true,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const dir = podcastDbDir(scope);
  const file = podcastArtFile(scope, channelId, imageUrl);
  if (!current() || signal?.aborted || isManualOffline() || !/^https?:\/\//i.test(imageUrl)) return known;
  const part = `${file}.${Date.now().toString(36)}.${++artSequence}.part`;
  let active = true, finished = false;
  let transfer: ReturnType<typeof FileSystem.createDownloadResumable> | undefined;
  const owns = () => active && !signal?.aborted && current() && !isManualOffline();
  const cancel = () => { if (transfer && !finished) void transfer.cancelAsync().catch(() => {}); };
  const cleanup = () => { void FileSystem.deleteAsync(part, { idempotent: true }).catch(() => {}); };
  let settleStop!: (value: string | undefined) => void;
  const stopped = new Promise<string | undefined>((resolve) => { settleStop = resolve; });
  const stop = () => { active = false; cancel(); cleanup(); settleStop(known); };
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, PODCAST_ART_BUDGET_MS);
  const work = (async () => {
    if (known === file && (await FileSystem.getInfoAsync(file)).exists && owns()) return file;
    if (!owns()) return known;
    await FileSystem.makeDirectoryAsync(`${dir}art/`, { intermediates: true });
    if (!owns()) return known;
    transfer = FileSystem.createDownloadResumable(imageUrl, part, {}, () => { if (!owns()) stop(); });
    const res = await transfer.downloadAsync(); finished = true;
    if (!res || res.status !== 200 || !owns()) return known;
    const mime = Object.entries(res.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1]?.toLowerCase();
    if (mime && !mime.startsWith('image/')) return known;
    const info = await FileSystem.getInfoAsync(part);
    if (!info.exists || (info.size ?? 0) < 100 || (info.size ?? 0) > 16 * 1024 * 1024 || !owns()) return known;
    await FileSystem.moveAsync({ from: part, to: file });
    return owns() ? file : known;
  })().catch(() => known).finally(cleanup);
  try { return await Promise.race([work, stopped]); }
  finally {
    active = false; clearTimeout(timer); signal?.removeEventListener('abort', stop); cancel();
    // Never await native cleanup: a stuck cancellation/FS call must not become
    // another navigation deadline. Only this attempt's unique part is touched.
    cleanup();
  }
}

async function openDb(dir: string): Promise<SQLite.SQLiteDatabase> {
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const db = await SQLite.openDatabaseAsync('podcasts.db', {}, dir.replace(/^file:\/\//, ''));
  const migration = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  await db.execAsync(SCHEMA);
  // The marker and legacy rows commit together. A crash after CREATE TABLE
  // must not make all the pre-upgrade subscriptions disappear on next launch.
  if ((migration?.user_version ?? 0) < 1) await db.withTransactionAsync(async () => {
    await db.runAsync(
      'INSERT OR IGNORE INTO podcast_added (channel_id, added_at) SELECT id, ? FROM podcast_channels',
      [Date.now()],
    );
    await db.execAsync('PRAGMA user_version = 1');
  });
  if ((migration?.user_version ?? 0) < 2) await db.withTransactionAsync(async () => {
    // Legacy files are always protected as manual downloads. Old completion
    // timestamps cannot be inferred from an arbitrary playback heartbeat.
    const now = Date.now();
    await db.execAsync('ALTER TABLE podcast_downloads ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0');
    await db.execAsync('ALTER TABLE podcast_progress ADD COLUMN finished_at INTEGER');
    await db.runAsync(`UPDATE podcast_progress SET finished_at = ?
      WHERE duration_sec > 0 AND position_sec >= MAX(duration_sec * .9, duration_sec - 30)`, [now]);
    await db.runAsync(`INSERT OR IGNORE INTO podcast_access(channel_id,last_accessed_at)
      SELECT id, ? FROM podcast_channels`, [now]);
    await db.execAsync('PRAGMA user_version = 2');
  });
  return db;
}

// Writes go one at a time. Two transactions at once on one connection is an
// error, not a wait — "cannot start a transaction within a transaction" is
// what two screens refreshing the same profile at once would look like. The
// downloads database keeps the same lock for the same reason.
let writeQueue: Promise<unknown> = Promise.resolve();

function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

function podcastDb(scope: string): Promise<SQLite.SQLiteDatabase> {
  const dir = podcastDbDir(scope);
  const existing = open.get(dir);
  if (existing) return existing;
  // A failure is not remembered, so the next caller tries again.
  const handle: Promise<SQLite.SQLiteDatabase> = openDb(dir).catch((e) => {
    if (open.get(dir) === handle) open.delete(dir);
    throw e;
  });
  open.set(dir, handle);
  return handle;
}

/** Closes one profile's database, for when its folder is about to go. */
export async function closePodcastDb(scope: string): Promise<void> {
  clearEpisodePageOrder(scope);
  const dir = podcastDbDir(scope);
  const handle = open.get(dir);
  if (!handle) return;
  open.delete(dir);
  await handle.then((db) => db.closeAsync()).catch(() => {});
}

export async function saveChannel(scope: string, channel: PodcastChannel, current: () => boolean = () => true): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() => {
    if (!current()) throw new Error('Podcast scope changed');
    return writeChannel(db, channel);
  });
}

/** Keep the current feed snapshot and any artwork that finished during the request. */
export async function recordFeedError(scope: string, id: string, error: string, startedAt: number, current: () => boolean): Promise<boolean> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    if (!current()) throw new Error('Podcast scope changed');
    const row = await db.getFirstAsync<{ data: string }>('SELECT data FROM podcast_channels WHERE id = ?', [id]);
    if (!row) return false;
    const channel: PodcastChannel = JSON.parse(row.data);
    if ((channel.refreshedAt ?? 0) > startedAt) return false;
    if (!current()) throw new Error('Podcast scope changed');
    await writeChannel(db, { ...channel, error,
      ...(channel.syncComplete === false ? {} : { refreshedAt: Date.now() }),
    });
    return true;
  });
}

async function writeChannel(db: SQLite.SQLiteDatabase, channel: PodcastChannel) {
  await db.runAsync(
      `INSERT OR REPLACE INTO podcast_channels
         (id, feed_url, title, last_published_at, refreshed_at, data)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        channel.id,
        channel.feedUrl ?? '',
        channel.title,
        channel.lastPublishedAt ?? null,
        channel.refreshedAt ?? null,
        JSON.stringify(channel),
      ],
  );
  await db.runAsync('INSERT OR IGNORE INTO podcast_access(channel_id,last_accessed_at) VALUES(?,?)', [channel.id, Date.now()]);
}

type EpisodeIdentity = { id: string; url?: string | null; firstSeenAt?: number | null };
function readEpisodeIdentities(db: SQLite.SQLiteDatabase, channelId: string) {
  return db.getAllAsync<EpisodeIdentity>(
    "SELECT id, url, json_extract(data, '$.firstSeenAt') AS firstSeenAt FROM podcast_episodes WHERE channel_id = ?",
    [channelId],
  );
}

/** Only identities cross the bridge, even for shows with thousands of full descriptions. */
export async function listEpisodeIdentities(scope: string, channelId: string) {
  const db = await podcastDb(scope);
  return serialized(() => readEpisodeIdentities(db, channelId));
}

/** Only an unambiguous enclosure within this show can identify a changed GUID. */
export function changedEpisodeIds(previous: EpisodeIdentity[], episodes: EpisodeIdentity[]): Map<string, string> {
  const moves = new Map<string, string>();
  if (!previous.length || !episodes.length) return moves;
  const listed = new Set(episodes.map((e) => e.id));
  const existing = new Set(previous.map((e) => e.id));
  if (episodes.every((e) => existing.has(e.id))) return moves;
  function uniqueUrls(rows: EpisodeIdentity[]) {
    const urls = new Map<string, string | null>();
    for (const { id, url } of rows) if (url) urls.set(url, urls.has(url) ? null : id);
    return urls;
  }
  const fresh = uniqueUrls(episodes);
  for (const [url, id] of uniqueUrls(previous)) {
    const target = fresh.get(url);
    if (id && target && !listed.has(id) && !existing.has(target)) moves.set(id, target);
  }
  return moves;
}

export async function replaceEpisodes(
  scope: string,
  channelId: string,
  episodes: PodcastEpisode[],
  current: () => boolean = () => true,
): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(async () => {
    await db.withTransactionAsync(async () => {
      await replaceEpisodeRows(db, channelId, episodes, current);
    });
    clearEpisodePageOrder(scope, channelId);
  });
}

const EPISODES_PER_INSERT = 100; // 500 bound parameters, below SQLite's default limit.

async function replaceEpisodeRows(
  db: SQLite.SQLiteDatabase, channelId: string, episodes: PodcastEpisode[], current: () => boolean,
  changed?: ReadonlyMap<string, string>,
): Promise<void> {
  if (!current()) throw new Error('Podcast scope changed');
  const moves = changed ?? changedEpisodeIds(await readEpisodeIdentities(db, channelId), episodes);
  // A trimmed feed cannot revoke a local download, manual request, heart, or resume point.
  await db.runAsync(`DELETE FROM podcast_episodes WHERE channel_id = ?
    AND NOT EXISTS (SELECT 1 FROM podcast_downloads d WHERE d.episode_id = podcast_episodes.id)
    AND NOT EXISTS (SELECT 1 FROM podcast_favorites f WHERE f.kind='episode' AND f.id = podcast_episodes.id)
    AND NOT EXISTS (SELECT 1 FROM podcast_progress p WHERE p.episode_id = podcast_episodes.id)
    AND NOT EXISTS (SELECT 1 FROM podcast_manual_downloads m WHERE m.episode_id = podcast_episodes.id)
    AND NOT EXISTS (SELECT 1 FROM podcast_transcript_cache t WHERE t.episode_id = podcast_episodes.id)`, [channelId]);
  if (moves.size) {
    // Limit migrations to rows that actually have local data. Never overwrite another saved file.
    const kept = await db.getAllAsync<{ id: string }>('SELECT id FROM podcast_episodes WHERE channel_id = ?', [channelId]);
    for (const { id } of kept) {
      if (!current()) throw new Error('Podcast scope changed');
      const target = moves.get(id);
      if (!target) continue;
      await db.runAsync('UPDATE podcast_downloads SET episode_id = ? WHERE episode_id = ?', [target, id]);
      await db.runAsync("UPDATE OR IGNORE podcast_favorites SET id = ? WHERE id = ? AND kind='episode'", [target, id]);
      await db.runAsync("DELETE FROM podcast_favorites WHERE id = ? AND kind='episode'", [id]);
      for (const table of ['podcast_progress', 'podcast_manual_downloads', 'podcast_transcript_cache']) {
        await db.runAsync(`UPDATE OR IGNORE ${table} SET episode_id = ? WHERE episode_id = ?`, [target, id]);
        await db.runAsync(`DELETE FROM ${table} WHERE episode_id = ?`, [id]);
      }
      await db.runAsync(`UPDATE podcast_downloads SET automatic=0 WHERE episode_id=?
        AND EXISTS(SELECT 1 FROM podcast_manual_downloads WHERE episode_id=?)`, [target, target]);
      await db.runAsync('DELETE FROM podcast_episodes WHERE id=? AND channel_id=?', [id, channelId]);
    }
  }
  for (let start = 0; start < episodes.length; start += EPISODES_PER_INSERT) {
    if (!current()) throw new Error('Podcast scope changed');
    const batch = episodes.slice(start, start + EPISODES_PER_INSERT);
    await db.runAsync(
      `INSERT OR REPLACE INTO podcast_episodes
         (id, channel_id, published_at, url, data)
       VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(',')}`,
      batch.flatMap((episode) => [
        episode.id, episode.channelId, episode.publishedAt ?? null, episode.url ?? null, JSON.stringify(episode),
      ]),
    );
  }
  if (!current()) throw new Error('Podcast scope changed');
}

/** Prefixes never replace a feed or validators, and never downgrade a full cache. */
export async function mergePreview(
  scope: string, channel: PodcastChannel, episodes: PodcastEpisode[], current: () => boolean = () => true,
): Promise<PodcastChannel | undefined> {
  if (episodes.length > 7 || episodes.some((episode) => episode.channelId !== channel.id || !episode.id.startsWith(`${channel.id}/`)))
    throw new Error('Invalid podcast preview');
  if (!current()) throw new Error('Podcast scope changed');
  const db = await podcastDb(scope); let merged: PodcastChannel | undefined;
  await serialized(async () => {
    await db.withTransactionAsync(async () => {
      if (!current()) throw new Error('Podcast scope changed');
      const row = await db.getFirstAsync<{ data: string }>('SELECT data FROM podcast_channels WHERE id=?', [channel.id]);
      if (!current()) throw new Error('Podcast scope changed');
      const existing = row ? JSON.parse(row.data) as PodcastChannel : undefined;
      if (existing && existing.syncComplete !== false) return;
      const preview: PodcastChannel = { ...existing, ...channel, syncComplete: false };
      delete preview.refreshedAt; delete preview.etag; delete preview.lastModified;
      delete preview.episodeCount; delete preview.lastPublishedAt; delete preview.newSinceAt; delete preview.error;
      await writeChannel(db, preview);
      for (const episode of episodes) {
        if (!current()) throw new Error('Podcast scope changed');
        // Existing richer records, firstSeenAt, downloads and progress are
        // untouched. Only the full snapshot may replace an existing episode.
        await db.runAsync(`INSERT OR IGNORE INTO podcast_episodes(id,channel_id,published_at,url,data) VALUES(?,?,?,?,?)`,
          [episode.id, episode.channelId, episode.publishedAt ?? null, episode.url ?? null, JSON.stringify(episode)]);
      }
      if (!current()) throw new Error('Podcast scope changed');
      merged = preview;
    });
    if (merged) clearEpisodePageOrder(scope, channel.id);
  });
  return merged;
}

/** Completeness, validators and the whole episode set land or roll back together. */
export async function saveFeedSnapshot(
  scope: string, channel: PodcastChannel, episodes: PodcastEpisode[], current: () => boolean = () => true,
  changed?: ReadonlyMap<string, string>,
): Promise<void> {
  if (episodes.some((episode) => episode.channelId !== channel.id)) throw new Error('Invalid podcast snapshot');
  if (!current()) throw new Error('Podcast scope changed');
  const db = await podcastDb(scope);
  await serialized(async () => {
    await db.withTransactionAsync(async () => {
      if (!current()) throw new Error('Podcast scope changed');
      await replaceEpisodeRows(db, channel.id, episodes, current, changed);
      await writeChannel(db, { ...channel, syncComplete: true });
      if (!current()) throw new Error('Podcast scope changed');
    });
    clearEpisodePageOrder(scope, channel.id);
  });
}

/** Artwork only merges into the exact full generation that requested it. */
export async function updateChannelArt(
  scope: string, id: string, imageUrl: string, refreshedAt: number | undefined, artFile: string, current: () => boolean,
): Promise<boolean> {
  const db = await podcastDb(scope); let updated = false;
  await serialized(() => db.withTransactionAsync(async () => {
    if (!current()) throw new Error('Podcast scope changed');
    const row = await db.getFirstAsync<{ data: string }>('SELECT data FROM podcast_channels WHERE id=?', [id]);
    if (!current()) throw new Error('Podcast scope changed');
    const channel = row ? JSON.parse(row.data) as PodcastChannel : undefined;
    if (!channel || channel.syncComplete === false || channel.imageUrl !== imageUrl || channel.refreshedAt !== refreshedAt) return;
    await writeChannel(db, { ...channel, artFile });
    if (!current()) throw new Error('Podcast scope changed'); updated = true;
  }));
  return updated;
}

export async function listChannels(scope: string): Promise<PodcastChannel[]> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{ data: string }>(
    `SELECT data FROM podcast_channels
     ORDER BY COALESCE(last_published_at, 0) DESC, title COLLATE NOCASE ASC`,
  );
    return rows.map((r) => JSON.parse(r.data) as PodcastChannel);
  });
}

/** Subscription dates and last playback drive the library's existing sort modes. */
export async function listAddedChannels(scope: string): Promise<(PodcastChannel & { addedAt: number; listenedAt: number })[]> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{ data: string; added_at: number; listened_at: number | null }>(
      `SELECT c.data, a.added_at, p.listened_at
       FROM podcast_added a JOIN podcast_channels c ON c.id = a.channel_id
       LEFT JOIN (SELECT channel_id, MAX(updated_at) AS listened_at FROM podcast_progress GROUP BY channel_id) p
         ON p.channel_id = c.id
       ORDER BY COALESCE(c.last_published_at, 0) DESC, c.title COLLATE NOCASE ASC`,
    );
    return rows.map((row) => ({ ...JSON.parse(row.data) as PodcastChannel, addedAt: row.added_at, listenedAt: row.listened_at ?? 0 }));
  });
}

export async function addChannel(scope: string, id: string, current: () => boolean = () => true): Promise<void> {
  if (!current()) throw new Error('Podcast scope changed');
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    if (!current()) throw new Error('Podcast scope changed');
    await db.runAsync('INSERT OR IGNORE INTO podcast_added (channel_id, added_at) VALUES (?, ?)', [id, Date.now()]);
    // The callback can be invalidated while the native INSERT is in flight.
    // Roll it back before COMMIT rather than reporting a cancelled add as kept.
    if (!current()) throw new Error('Podcast scope changed');
  }));
}

export async function addedIds(scope: string): Promise<Set<string>> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ channel_id: string }>('SELECT channel_id FROM podcast_added');
  return new Set(rows.map((r) => r.channel_id));
}

export async function autoDownloadIds(scope: string): Promise<Set<string>> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ channel_id: string }>(
    'SELECT channel_id FROM podcast_auto_download',
  );
  return new Set(rows.map((r) => r.channel_id));
}

export async function setAutoDownload(scope: string, id: string, on: boolean): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() =>
    on
      ? db.runAsync('INSERT OR IGNORE INTO podcast_auto_download (channel_id) VALUES (?)', [id])
      : db.runAsync('DELETE FROM podcast_auto_download WHERE channel_id = ?', [id]),
  );
}

export async function getChannel(
  scope: string,
  id: string,
): Promise<PodcastChannel | undefined> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const row = await db.getFirstAsync<{ data: string }>(
    'SELECT data FROM podcast_channels WHERE id = ?',
    [id],
  );
    return row ? (JSON.parse(row.data) as PodcastChannel) : undefined;
  });
}

/** One page of a channel's episodes, newest first: old feeds list thousands,
 *  so a read asks for a page at a time rather than the whole show. */
const MAX_EPISODES = 200;

async function listEpisodes(
  scope: string,
  channelId: string,
  limit: number,
  offset: number,
): Promise<PodcastEpisode[]> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ data: string }>(
    `SELECT data FROM podcast_episodes
     WHERE channel_id = ?
     ORDER BY COALESCE(published_at, 0) DESC, id ASC
     LIMIT ? OFFSET ?`,
    [channelId, limit, offset],
  );
  return rows.map((r) => JSON.parse(r.data) as PodcastEpisode);
}

/** Every episode of a channel, pages read to the end: a screen shows the
 *  whole show, and old feeds list thousands. */
export async function listAllEpisodes(scope: string, channelId: string): Promise<PodcastEpisode[]> {
  // One read owns all its pages. It cannot join another task's half-written
  // snapshot on the cached connection between DELETE and the final INSERT.
  return serialized(async () => {
    const all: PodcastEpisode[] = [];
    for (let offset = 0; ; offset += MAX_EPISODES) {
      const page = await listEpisodes(scope, channelId, MAX_EPISODES, offset);
      all.push(...page);
      if (page.length < MAX_EPISODES) return all;
    }
  });
}

export interface PodcastEpisodePageOptions {
  limit?: number;
  offset?: number;
  order?: 'recent' | 'added' | 'alpha';
  language?: string;
  filter?: 'all' | 'unplayed' | 'progress' | 'downloaded';
  season?: number | 'other';
}
export interface PodcastEpisodePage {
  items: PodcastEpisode[];
  total: number;
  nextOffset: number | null;
  /** Seasons of the complete show, not just this page or selected filter. */
  seasons: number[];
  /** First matching in-progress episode in full current order; first page only. */
  resumeId: string | null;
}

/** A bounded detail page. Full notes/chapters stay available through getEpisode. */
export async function listEpisodePage(
  scope: string, channelId: string, options: PodcastEpisodePageOptions = {}, current: () => boolean = () => true,
): Promise<PodcastEpisodePage> {
  const check = () => { if (!current()) throw new Error('Podcast scope changed'); };
  check(); const db = await podcastDb(scope); check();
  const limit = Math.max(1, Math.min(100, Math.floor(Number.isFinite(options.limit) ? options.limit! : 7)));
  const offset = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER,
    Math.floor(Number.isFinite(options.offset) ? options.offset! : 0)));
  const filter = ['unplayed', 'progress', 'downloaded'].includes(options.filter ?? '') ? options.filter : 'all';
  const order = options.order === 'added' || options.order === 'alpha' ? options.order : 'recent';
  const season = options.season === 'other' ? 'other'
    : Number.isSafeInteger(options.season) && Number(options.season) > 0 ? options.season : undefined;
  const seasonSql = season === 'other' ? 'AND season IS NULL' : season !== undefined ? 'AND season = ?' : '';
  const params = season !== undefined && season !== 'other' ? [channelId, season] : [channelId];
  const condition = filter === 'downloaded' ? 'downloaded = 1' : filter === 'unplayed' ? 'NOT played'
    : filter === 'progress' ? 'position_sec >= 5 AND NOT played' : '1';
  const eligible = `WITH source AS (
    SELECT e.id,e.data,e.published_at,
      json_extract(e.data,'$.season') AS season,
      CASE WHEN p.position_sec >= 0 AND p.position_sec <= 1.7976931348623157e308 THEN p.position_sec ELSE 0 END AS position_sec,
      CASE WHEN p.duration_sec > 0 AND p.duration_sec <= 1.7976931348623157e308 THEN p.duration_sec
        WHEN json_extract(e.data,'$.duration') > 0 THEN json_extract(e.data,'$.duration') ELSE 0 END AS duration_sec,
      CASE WHEN d.file IS NOT NULL AND d.file <> '' THEN 1 ELSE 0 END AS downloaded
    FROM podcast_episodes e LEFT JOIN podcast_progress p ON p.episode_id=e.id
      LEFT JOIN podcast_downloads d ON d.episode_id=e.id WHERE e.channel_id=?
  ), eligible AS (
    SELECT *,duration_sec > 0 AND position_sec >= MAX(duration_sec*.9,duration_sec-30) AS played FROM source
  )`;
  return serialized(async () => {
    check();
    const seasons = await db.getAllAsync<{ season: number }>(
      `SELECT DISTINCT json_extract(data,'$.season') AS season FROM podcast_episodes
       WHERE channel_id=? AND json_type(data,'$.season') IN ('integer','real')
       AND json_extract(data,'$.season') > 0 ORDER BY season DESC`, [channelId]); check();
    let ids: string[], total: number, resumeId: string | null = null;
    if (order === 'alpha') {
      const cacheKey = JSON.stringify([scope, channelId, options.language ?? '']);
      let cached = alphaEpisodePages.get(cacheKey);
      if (!cached) {
        // Read no episode blobs into JS. Preserve the old full-list base order
        // when the locale regards two titles as equal.
        const titles = await db.getAllAsync<{ id: string; title: string }>(
          `SELECT id,COALESCE(json_extract(data,'$.title'),'') AS title FROM podcast_episodes
           WHERE channel_id=? ORDER BY COALESCE(published_at,0) DESC,id ASC`, [channelId]); check();
        let compare: (left: string, right: string) => number;
        try { compare = new Intl.Collator(options.language).compare; }
        catch { compare = new Intl.Collator().compare; }
        // Small runs keep cancellation and UI work bounded even for very old
        // feeds; merging yields rather than sorting a large notes array at once.
        let runs: { id: string; title: string; index: number }[][] = [];
        for (let start = 0; start < titles.length; start += 256) {
          check(); runs.push(titles.slice(start, start + 256).map((row, index) => ({ ...row, index: start + index }))
            .sort((a, b) => compare(a.title, b.title) || a.index - b.index));
          if (start + 256 < titles.length) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        while (runs.length > 1) {
          const next: typeof runs = [];
          for (let part = 0; part < runs.length; part += 2) {
            check(); const left = runs[part], right = runs[part + 1];
            if (!right) { next.push(left); continue; }
            const merged: typeof left = []; let a = 0, b = 0;
            while (a < left.length || b < right.length) {
              if (b === right.length || a < left.length && (compare(left[a].title, right[b].title) || left[a].index - right[b].index) <= 0) merged.push(left[a++]);
              else merged.push(right[b++]);
              if (merged.length % 512 === 0) { await new Promise<void>((resolve) => setTimeout(resolve, 0)); check(); }
            }
            next.push(merged);
          }
          runs = next;
        }
        const sorted = (runs[0] ?? []).map((row) => row.id); check();
        cacheEpisodePageOrder(cacheKey, scope, channelId, sorted);
        cached = { scope, channel: channelId, ids: sorted, bytes: 0 };
      } else { alphaEpisodePages.delete(cacheKey); alphaEpisodePages.set(cacheKey, cached); }
      const matches = await db.getAllAsync<{ id: string; position_sec: number; played: number }>(
        `${eligible} SELECT id,position_sec,played FROM eligible WHERE ${condition} ${seasonSql}`, params); check();
      const matching = new Set(matches.map((row) => row.id));
      const sorted = cached.ids.filter((id) => matching.has(id)); total = sorted.length; ids = sorted.slice(offset, offset + limit);
      if (offset === 0) {
        const inProgress = new Set(matches.filter((row) => row.position_sec >= 5 && !row.played).map((row) => row.id));
        resumeId = sorted.find((id) => inProgress.has(id)) ?? null;
      }
    } else {
      const ordering = `CASE WHEN published_at > 0 THEN 0 ELSE 1 END,
        CASE WHEN published_at > 0 THEN published_at END ${order === 'added' ? 'ASC' : 'DESC'},id ASC`;
      const count = await db.getFirstAsync<{ total: number }>(`${eligible} SELECT COUNT(*) AS total FROM eligible WHERE ${condition} ${seasonSql}`, params); check();
      total = count?.total ?? 0;
      const rows = await db.getAllAsync<{ id: string }>(`${eligible} SELECT id FROM eligible WHERE ${condition} ${seasonSql}
        ORDER BY ${ordering} LIMIT ? OFFSET ?`, [...params, limit, offset]); check();
      ids = rows.map((row) => row.id);
      if (offset === 0) {
        const resume = await db.getFirstAsync<{ id: string }>(`${eligible} SELECT id FROM eligible
          WHERE ${condition} ${seasonSql} AND position_sec >= 5 AND NOT played ORDER BY ${ordering} LIMIT 1`, params); check();
        resumeId = resume?.id ?? null;
      }
    }
    if (!ids.length) return { items: [], total, nextOffset: null, seasons: seasons.map((row) => row.season), resumeId };
    const rows = await db.getAllAsync<{ id: string; data: string }>(
      `SELECT id,json_set(json_remove(data,'$.descriptionHtml','$.chapters','$.transcripts','$.description'),
        '$.description',substr(COALESCE(json_extract(data,'$.description'),''),1,512)) AS data
       FROM podcast_episodes WHERE channel_id=? AND id IN (${ids.map(() => '?').join(',')})`, [channelId, ...ids]); check();
    const byId = new Map(rows.map((row) => [row.id, JSON.parse(row.data) as PodcastEpisode]));
    return { items: ids.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []), total,
      nextOffset: offset + ids.length < total ? offset + ids.length : null, seasons: seasons.map((row) => row.season), resumeId };
  });
}

export async function getEpisode(scope: string, id: string): Promise<PodcastEpisode | undefined> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const row = await db.getFirstAsync<{ data: string }>('SELECT data FROM podcast_episodes WHERE id = ?', [id]);
    return row ? JSON.parse(row.data) as PodcastEpisode : undefined;
  });
}

/** Resolve exact episode identities using only evidence already kept for this profile. */
export async function findPodcastEpisodeChannels(scope: string, ids: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  const matches = new Map<string, string>();
  if (!wanted.length) return matches;
  return serialized(async () => {
    const dir = podcastDbDir(scope), existing = open.get(dir);
    if (!existing) {
      const stored = await FileSystem.getInfoAsync(`${dir}podcasts.db`);
      if (!stored.exists || stored.isDirectory) return matches;
    }
    const db = await (existing ?? podcastDb(scope));
    for (let offset = 0; offset < wanted.length; offset += 256) {
      const part = wanted.slice(offset, offset + 256);
      const rows = await db.getAllAsync<{ id: string; channelId: string }>(`
        WITH wanted(id) AS (VALUES ${part.map(() => '(?)').join(', ')}),
        found(id,channelId) AS (
          SELECT id,channel_id FROM podcast_episodes WHERE id IN (SELECT id FROM wanted)
          UNION SELECT episode_id,channel_id FROM podcast_progress WHERE episode_id IN (SELECT id FROM wanted)
          UNION SELECT episode_id,channel_id FROM podcast_downloads WHERE episode_id IN (SELECT id FROM wanted)
          UNION SELECT id,channel_id FROM podcast_favorites WHERE kind='episode' AND id IN (SELECT id FROM wanted)
        ), certain(id,channelId) AS (
          SELECT id,MIN(channelId) FROM found WHERE channelId IS NOT NULL AND channelId<>''
          GROUP BY id HAVING COUNT(*)=1
        )
        SELECT id,channelId FROM certain
        WHERE substr(id,1,length(channelId)+1)=channelId||'/' AND length(id)>length(channelId)+1`, part);
      for (const { id, channelId } of rows) matches.set(id, channelId);
    }
    return matches;
  });
}

/** One episode together with the show it belongs to, for a row that shows both. */
export interface RecentEpisode {
  episode: PodcastEpisode;
  channel: PodcastChannel;
}

/** When a kept item was hearted and last listened to, for the Library's orders. */
export interface FavoriteTimes {
  favoritedAt: number;
  listenedAt: number;
}

/** The newest playable episodes across every channel, each with its channel. */
export async function listRecentEpisodes(scope: string, limit = 20): Promise<RecentEpisode[]> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{ episode: string; channel: string }>(
    `SELECT e.data AS episode, c.data AS channel
     FROM podcast_episodes e
     JOIN podcast_channels c ON c.id = e.channel_id
     JOIN podcast_added a ON a.channel_id = c.id
     WHERE e.url IS NOT NULL AND e.url <> ''
     ORDER BY e.published_at DESC, e.id ASC
     LIMIT ?`,
    [limit],
  );
    return rows.map((r) => ({
    episode: JSON.parse(r.episode) as PodcastEpisode,
    channel: JSON.parse(r.channel) as PodcastChannel,
    }));
  });
}

export type PodcastLibraryFilter = 'continue' | 'unplayed' | 'downloaded';
export type PodcastLibraryConstraints = { downloaded?: boolean; favorites?: boolean };
export interface PodcastLibraryEpisode extends RecentEpisode {
  positionSec: number;
  durationSec: number;
  downloaded: boolean;
  updatedAt: number;
}

export type PodcastSmartListStatus = 'all' | 'unplayed' | 'progress' | 'played';
export type PodcastSmartListOrder = 'newest' | 'oldest' | 'shortest';
export interface PodcastSmartListDraft {
  name: string;
  /** null follows every subscription, even shows added after the list was saved. */
  channelIds: string[] | null;
  status: PodcastSmartListStatus;
  maxDurationSec: number | null;
  order: PodcastSmartListOrder;
  limit: number;
}
export interface PodcastSmartList extends PodcastSmartListDraft {
  id: number;
}

export const PODCAST_SMART_LIST_LIMITS = { lists: 50, name: 80, shows: 200, minutes: 1440, episodes: 100 } as const;
const SMART_LIST_STATUS: Record<PodcastSmartListStatus, string> = {
  all: '1', unplayed: 'NOT played', progress: 'position_sec >= 5 AND NOT played', played: 'played',
};
const SMART_LIST_ORDER: Record<PodcastSmartListOrder, string> = {
  newest: 'l.published_at DESC, l.id ASC',
  oldest: 'l.published_at IS NULL, l.published_at ASC, l.id ASC',
  shortest: 'l.duration_sec <= 0, l.duration_sec ASC, l.published_at DESC, l.id ASC',
};

function validateSmartList(draft: PodcastSmartListDraft): PodcastSmartListDraft {
  const name = draft.name.trim();
  const bounds = PODCAST_SMART_LIST_LIMITS;
  const { channelIds, maxDurationSec, limit, status, order } = draft;
  if (!name || name.length > bounds.name || !Object.hasOwn(SMART_LIST_STATUS, status)
    || !Object.hasOwn(SMART_LIST_ORDER, order) || !Number.isInteger(limit) || limit < 1 || limit > bounds.episodes
    || maxDurationSec !== null && (!Number.isInteger(maxDurationSec) || maxDurationSec % 60 !== 0
      || maxDurationSec < 60 || maxDurationSec > bounds.minutes * 60)
    || channelIds !== null && (!Array.isArray(channelIds) || channelIds.length < 1 || channelIds.length > bounds.shows
      || channelIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 256))) {
    throw new Error('Invalid podcast smart list');
  }
  return { name, status, order, limit, maxDurationSec, channelIds: channelIds && [...new Set(channelIds)].sort() };
}

export async function listPodcastSmartLists(scope: string): Promise<PodcastSmartList[]> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{
      id: number; name: string; channelIds: string; status: PodcastSmartListStatus;
      maxDurationSec: number | null; order: PodcastSmartListOrder; limit: number;
    }>(`SELECT id, name, channel_ids AS channelIds, episode_status AS status, max_duration_sec AS maxDurationSec,
      episode_order AS "order", episode_limit AS "limit" FROM podcast_smart_lists ORDER BY id LIMIT ?`, [PODCAST_SMART_LIST_LIMITS.lists]);
    return rows.map((row) => ({ ...row, channelIds: JSON.parse(row.channelIds) as string[] | null }));
  });
}

export async function savePodcastSmartList(scope: string, draft: PodcastSmartListDraft,
  current: () => boolean, id?: number): Promise<PodcastSmartList> {
  const value = validateSmartList(draft);
  const params = [value.name, JSON.stringify(value.channelIds), value.status, value.maxDurationSec, value.order, value.limit];
  const db = await podcastDb(scope);
  return serialized(async () => {
    let savedId = id ?? 0;
    await db.withTransactionAsync(async () => {
      if (!current()) throw new Error('Podcast scope changed');
      const result = id === undefined ? await db.runAsync(`INSERT INTO podcast_smart_lists
        (name, channel_ids, episode_status, max_duration_sec, episode_order, episode_limit)
        SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM podcast_smart_lists) < ?`, [...params, PODCAST_SMART_LIST_LIMITS.lists])
        : await db.runAsync(`UPDATE podcast_smart_lists SET name=?, channel_ids=?, episode_status=?,
          max_duration_sec=?, episode_order=?, episode_limit=? WHERE id=?`, [...params, id]);
      if (!current()) throw new Error('Podcast scope changed');
      if (!result.changes) throw new Error('Podcast smart list could not be saved');
      savedId = id ?? result.lastInsertRowId;
    });
    return { ...value, id: savedId };
  });
}

export async function deletePodcastSmartList(scope: string, id: number, current: () => boolean): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    if (!current()) throw new Error('Podcast scope changed');
    await db.runAsync('DELETE FROM podcast_smart_lists WHERE id=?', [id]);
    if (!current()) throw new Error('Podcast scope changed');
  }));
}

/** SQLite filters, sorts and limits candidate IDs before reading full episode rows. */
export async function listPodcastSmartListEpisodes(scope: string, draft: PodcastSmartListDraft, offline: boolean,
  page?: { offset: number; limit: number }): Promise<PodcastLibraryEpisode[]> {
  const value = validateSmartList(draft);
  const { channelIds, status, order, maxDurationSec, limit } = value;
  const offset = page?.offset ?? 0;
  const count = Math.min(page?.limit ?? limit, limit - offset);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 1) return [];
  const db = await podcastDb(scope);
  const shows = channelIds ? 'AND a.channel_id IN (SELECT value FROM json_each(?))' : '';
  return serialized(async () => {
    const rows = await db.getAllAsync<{ episode: string; channel: string; position_sec: number; duration_sec: number; downloaded: number; updated_at: number }>(
      `WITH candidates AS (
        SELECT e.id, e.channel_id, e.published_at, COALESCE(p.position_sec, 0) AS position_sec,
          CASE WHEN p.duration_sec > 0 THEN p.duration_sec
            WHEN json_type(e.data, '$.duration') IN ('integer','real') THEN MAX(json_extract(e.data, '$.duration'), 0)
            ELSE 0 END AS duration_sec,
          COALESCE(p.updated_at, 0) AS updated_at, (d.file IS NOT NULL AND d.file <> '') AS downloaded
        FROM podcast_added a JOIN podcast_episodes e ON e.channel_id = a.channel_id
        LEFT JOIN podcast_progress p ON p.episode_id = e.id AND p.channel_id = e.channel_id
        LEFT JOIN podcast_downloads d ON d.episode_id = e.id AND d.channel_id = e.channel_id
        WHERE ((d.file IS NOT NULL AND d.file <> '') OR (? = 0 AND e.url IS NOT NULL AND e.url <> '')) ${shows}
      ), listening AS (
        SELECT *, (duration_sec > 0 AND position_sec >= MAX(duration_sec * .9, duration_sec - 30)) AS played FROM candidates
      ), matching AS MATERIALIZED (
        SELECT * FROM listening l WHERE ${SMART_LIST_STATUS[status]}
          AND (? IS NULL OR (duration_sec > 0 AND duration_sec <= ?))
        ORDER BY ${SMART_LIST_ORDER[order]} LIMIT ? OFFSET ?
      ) SELECT json_set(json_remove(e.data, '$.descriptionHtml', '$.chapters', '$.transcripts', '$.description'),
          '$.description', substr(COALESCE(json_extract(e.data, '$.description'), ''), 1, 512)) AS episode,
        c.data AS channel, l.position_sec, l.duration_sec, l.downloaded, l.updated_at
      FROM matching l JOIN podcast_episodes e ON e.id = l.id JOIN podcast_channels c ON c.id = l.channel_id
      ORDER BY ${SMART_LIST_ORDER[order]}`,
      [offline ? 1 : 0, ...(channelIds ? [JSON.stringify(channelIds)] : []), maxDurationSec, maxDurationSec, count, offset],
    );
    return rows.map((row) => ({ episode: JSON.parse(row.episode) as PodcastEpisode, channel: JSON.parse(row.channel) as PodcastChannel,
      positionSec: row.position_sec, durationSec: row.duration_sec, downloaded: !!row.downloaded, updatedAt: row.updated_at }));
  });
}

/** Home's queue: two new releases and up to two unfinished older episodes per favorite. */
export async function listNextPodcastEpisodes(scope: string, offline: boolean, limit = NEXT_PODCAST_EPISODE_LIMIT): Promise<PodcastLibraryEpisode[]> {
  const db = await podcastDb(scope);
  const size = Math.max(1, Math.min(NEXT_PODCAST_EPISODE_LIMIT, Math.floor(Number.isFinite(limit) ? limit : NEXT_PODCAST_EPISODE_LIMIT)));
  return serialized(async () => {
    const rows = await db.getAllAsync<{ episode: string; channel: string; position_sec: number; duration_sec: number; downloaded: number; updated_at: number }>(
      `WITH latest AS MATERIALIZED (
        SELECT e.id, 0 AS tier
        FROM podcast_favorites f
        JOIN podcast_episodes e ON e.id IN (
          SELECT n.id FROM podcast_episodes n WHERE n.channel_id = f.id
          ORDER BY n.published_at DESC, n.id ASC LIMIT 2
        )
        WHERE f.kind = 'channel'
      ), candidates AS (
        SELECT id, tier FROM latest
        UNION ALL
        SELECT p.episode_id, 1 AS tier
        FROM podcast_progress p JOIN podcast_favorites f ON f.id = p.channel_id AND f.kind = 'channel'
        WHERE p.position_sec > 0 AND p.episode_id NOT IN (SELECT id FROM latest)
      ), progress AS (
        SELECT e.id, e.channel_id, e.published_at, cand.tier,
          COALESCE(p.position_sec, 0) AS position_sec,
          CASE WHEN COALESCE(p.duration_sec, 0) > 0 THEN p.duration_sec
            ELSE COALESCE(json_extract(e.data, '$.duration'), 0) END AS duration_sec,
          COALESCE(p.updated_at, 0) AS updated_at,
          CASE WHEN d.file IS NOT NULL AND d.file <> '' THEN 1 ELSE 0 END AS downloaded
        FROM candidates cand JOIN podcast_episodes e ON e.id = cand.id
        LEFT JOIN podcast_progress p ON p.episode_id = e.id AND p.channel_id = e.channel_id
        LEFT JOIN podcast_downloads d ON d.episode_id = e.id AND d.channel_id = e.channel_id
        WHERE (d.file IS NOT NULL AND d.file <> '') OR (? = 0 AND e.url IS NOT NULL AND e.url <> '')
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY tier, channel_id ORDER BY updated_at DESC, id ASC) AS rank
        FROM progress
        WHERE (tier = 0 OR position_sec > 0)
          AND NOT (duration_sec > 0 AND position_sec >= MAX(duration_sec * .9, duration_sec - 30))
      )
      SELECT json_set(json_remove(e.data, '$.descriptionHtml', '$.chapters', '$.transcripts', '$.description'),
          '$.description', substr(COALESCE(json_extract(e.data, '$.description'), ''), 1, 512)) AS episode,
        c.data AS channel, r.position_sec, r.duration_sec, r.downloaded, r.updated_at
      FROM ranked r JOIN podcast_episodes e ON e.id = r.id JOIN podcast_channels c ON c.id = r.channel_id
      WHERE r.rank <= 2
      ORDER BY r.tier, CASE WHEN r.tier = 0 THEN r.published_at ELSE r.updated_at END DESC, r.id
      LIMIT ?`, [offline ? 1 : 0, size],
    );
    return rows.map((row) => ({ episode: JSON.parse(row.episode) as PodcastEpisode, channel: JSON.parse(row.channel) as PodcastChannel,
      positionSec: row.position_sec, durationSec: row.duration_sec, downloaded: !!row.downloaded, updatedAt: row.updated_at }));
  });
}

/** A bounded cross-show shelf, read on the existing connection after queued writes. */
export async function listLibraryEpisodes(scope: string, filter: PodcastLibraryFilter, limit = 80, offset = 0,
  search = '', constraints: PodcastLibraryConstraints = {}): Promise<PodcastLibraryEpisode[]> {
  const db = await podcastDb(scope);
  const pageSize = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 80)));
  const start = Math.max(0, Math.floor(Number.isFinite(offset) ? offset : 0));
  const term = search.trim().slice(0, 200);
  const condition = filter === 'downloaded' ? 'downloaded = 1'
    : filter === 'continue' ? 'position_sec >= 5 AND NOT played' : 'NOT played';
  const order = filter === 'continue' ? 'updated_at DESC, id ASC'
    : filter === 'downloaded' ? 'downloaded_at DESC, id ASC' : 'published_at DESC, id ASC';
  return serialized(async () => {
    const rows = await db.getAllAsync<{ episode: string; channel: string; position_sec: number; duration_sec: number; downloaded: number; updated_at: number }>(
      `WITH library AS (
        SELECT e.id,
          json_set(json_remove(e.data, '$.descriptionHtml', '$.chapters', '$.transcripts', '$.description'),
            '$.description', substr(COALESCE(json_extract(e.data, '$.description'), ''), 1, 512)) AS episode,
          c.data AS channel, COALESCE(e.published_at, 0) AS published_at,
          COALESCE(p.position_sec, 0) AS position_sec,
          CASE WHEN COALESCE(p.duration_sec, 0) > 0 THEN p.duration_sec ELSE COALESCE(json_extract(e.data, '$.duration'), 0) END AS duration_sec,
          COALESCE(p.updated_at, 0) AS updated_at, COALESCE(d.downloaded_at, 0) AS downloaded_at,
          CASE WHEN d.file IS NOT NULL AND d.file <> '' THEN 1 ELSE 0 END AS downloaded
        FROM podcast_episodes e JOIN podcast_channels c ON c.id = e.channel_id
        JOIN podcast_added a ON a.channel_id = c.id
        LEFT JOIN podcast_progress p ON p.episode_id = e.id
        LEFT JOIN podcast_downloads d ON d.episode_id = e.id
        WHERE ((e.url IS NOT NULL AND e.url <> '') OR (d.file IS NOT NULL AND d.file <> ''))
          AND (? = 0 OR (d.file IS NOT NULL AND d.file <> ''))
          AND (? = 0 OR EXISTS (
            SELECT 1 FROM podcast_favorites f WHERE f.id = e.id AND f.kind = 'episode'
          ))
      ), listening AS (
        SELECT *, (duration_sec > 0 AND position_sec >= MAX(duration_sec * .9, duration_sec - 30)) AS played FROM library
      ) SELECT episode, channel, position_sec, duration_sec, downloaded, updated_at FROM listening
      WHERE ${condition} AND (? = '' OR instr(lower(json_extract(episode, '$.title')), lower(?)) > 0
        OR instr(lower(json_extract(channel, '$.title')), lower(?)) > 0)
      ORDER BY ${order} LIMIT ? OFFSET ?`, [constraints.downloaded ? 1 : 0, constraints.favorites ? 1 : 0, term, term, term, pageSize, start],
    );
    return rows.map((row) => ({ episode: JSON.parse(row.episode) as PodcastEpisode, channel: JSON.parse(row.channel) as PodcastChannel,
      positionSec: row.position_sec, durationSec: row.duration_sec, downloaded: !!row.downloaded, updatedAt: row.updated_at }));
  });
}

/** Only ids, regardless of how many episodes each show stores. */
export async function downloadedPodcastChannelIds(scope: string): Promise<Set<string>> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{ channel_id: string }>(
      `SELECT DISTINCT channel_id FROM podcast_downloads WHERE file <> ''`,
    );
    return new Set(rows.map((row) => row.channel_id));
  });
}

/** Only subscribed shows. Viewing a preview, retaining an episode or
 * keeping a local file cannot opt a show into background network access. */
export async function duePodcastFeeds(scope: string, before: number) {
  const db = await podcastDb(scope);
  return serialized(() => db.getAllAsync<{ id: string; url: string }>(
    `SELECT c.id, c.feed_url AS url FROM podcast_added a JOIN podcast_channels c ON c.id=a.channel_id
     WHERE c.feed_url<>'' AND COALESCE(c.refreshed_at,0)<=?
     ORDER BY COALESCE(c.refreshed_at,0) ASC, c.id ASC LIMIT 12`, [before]));
}

export async function podcastFeedStillDue(scope: string, id: string, url: string, before: number) {
  const db = await podcastDb(scope);
  return serialized(() => db.getFirstAsync<{ id: string }>(
    `SELECT c.id FROM podcast_added a JOIN podcast_channels c ON c.id=a.channel_id
     WHERE c.id=? AND c.feed_url=? AND COALESCE(c.refreshed_at,0)<=?`, [id, url, before]));
}

/** A parser error or partial cache must not monopolize the first batch.
 * Only advance the SQL scheduling clock; leave the last good channel,
 * episodes, validators and syncComplete flag exactly as they were. */
export async function deferPodcastFeed(scope: string, id: string, before: number, current: () => boolean) {
  const db = await podcastDb(scope);
  await serialized(async () => {
    if (!current()) return;
    await db.runAsync(
      `UPDATE podcast_channels SET refreshed_at=? WHERE id=? AND COALESCE(refreshed_at,0)<=?
       AND EXISTS (SELECT 1 FROM podcast_added WHERE channel_id=?)`, [Date.now(), id, before, id]);
  });
}

/** Refresh subscriptions only. Previewing a show never signs it up for periodic reads. */
export async function listFeeds(scope: string): Promise<string[]> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ feed_url: string }>(
    `SELECT c.feed_url FROM podcast_channels c JOIN podcast_added a ON a.channel_id=c.id
     WHERE c.feed_url IS NOT NULL AND c.feed_url<>'' ORDER BY COALESCE(c.refreshed_at, 0) ASC`,
  );
  return rows.map((r) => r.feed_url);
}

/**
 * Hearts on/off. A favorite is the user's own, so it lives here and not in the
 * server's starring: `kind` says whether the id is a show or one of its episodes,
 * and `channel_id` is the show either way — the id for a channel, its show for an
 * episode — so one row can find the show an episode belongs to. Returns whether
 * the item is favorited now.
 */
export async function toggleFavorite(
  scope: string,
  id: string,
  kind: 'channel' | 'episode',
  channelId: string,
): Promise<boolean> {
  const db = await podcastDb(scope);
  // Read and write as one step: two taps on the same heart must not both see
  // the old state and write the same answer.
  return serialized(async () => {
    const existing = await db.getFirstAsync<{ favorited_at: number }>(
      'SELECT favorited_at FROM podcast_favorites WHERE id = ?',
      [id],
    );
    if (existing) {
      await db.runAsync('DELETE FROM podcast_favorites WHERE id = ?', [id]);
      return false;
    }
    await db.runAsync(
      'INSERT INTO podcast_favorites (id, kind, channel_id, favorited_at) VALUES (?, ?, ?, ?)',
      [id, kind, channelId, Date.now()],
    );
    return true;
  });
}

/** The ids the user has hearted, for a row to show its heart without a query each. */
export async function favoriteIds(scope: string): Promise<Set<string>> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM podcast_favorites',
    [],
  );
  return new Set(rows.map((r) => r.id));
}

/** The favorited shows, most recently hearted first. */
export async function listFavoriteChannels(
  scope: string,
  downloadedOnly = false,
): Promise<(PodcastChannel & FavoriteTimes)[]> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{ data: string; favorited_at: number; listened_at: number | null }>(
    `SELECT c.data, f.favorited_at,
       (SELECT MAX(p.updated_at) FROM podcast_progress p WHERE p.channel_id = c.id) AS listened_at
     FROM podcast_favorites f
     JOIN podcast_channels c ON c.id = f.id
     WHERE f.kind = 'channel'
       AND (? = 0 OR EXISTS (
         SELECT 1 FROM podcast_downloads d
         JOIN podcast_episodes e ON e.id = d.episode_id AND e.channel_id = d.channel_id
         WHERE d.channel_id = c.id AND d.file <> ''
       ))
     ORDER BY f.favorited_at DESC`,
     [downloadedOnly ? 1 : 0],
  );
    return rows.map((r) => ({
    ...(JSON.parse(r.data) as PodcastChannel),
    favoritedAt: r.favorited_at,
    listenedAt: r.listened_at ?? 0,
    }));
  });
}

/** The favorited episodes, each with its show, most recently hearted first. */
export async function listFavoriteEpisodes(
  scope: string,
  limit = 100,
  downloadedOnly = false,
): Promise<(RecentEpisode & FavoriteTimes)[]> {
  const db = await podcastDb(scope);
  return serialized(async () => {
    const rows = await db.getAllAsync<{
    episode: string;
    channel: string;
    favorited_at: number;
    listened_at: number | null;
  }>(
    `SELECT e.data AS episode, c.data AS channel, f.favorited_at, p.updated_at AS listened_at
     FROM podcast_favorites f
     JOIN podcast_episodes e ON e.id = f.id
     JOIN podcast_channels c ON c.id = e.channel_id
     LEFT JOIN podcast_progress p ON p.episode_id = e.id
     WHERE f.kind = 'episode'
       AND (? = 0 OR EXISTS (
         SELECT 1 FROM podcast_downloads d
         WHERE d.episode_id = e.id AND d.channel_id = e.channel_id AND d.file <> ''
       ))
     ORDER BY f.favorited_at DESC
     LIMIT ?`,
    [downloadedOnly ? 1 : 0, limit],
  );
    return rows.map((r) => ({
    episode: JSON.parse(r.episode) as PodcastEpisode,
    channel: JSON.parse(r.channel) as PodcastChannel,
    favoritedAt: r.favorited_at,
    listenedAt: r.listened_at ?? 0,
    }));
  });
}

/** Where an episode was left. Its own table: a feed read replaces the episodes. */
export async function saveEpisodeProgress(
  scope: string,
  episode: { id: string; channelId: string; positionSec: number; durationSec: number },
  current: () => boolean = () => true,
): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    if (!current()) return;
    await writeEpisodeProgress(db, episode, Date.now());
    if (!current()) throw new Error('Podcast scope changed');
  }));
}

function writeEpisodeProgress(db: SQLite.SQLiteDatabase,
  episode: { id: string; channelId: string; positionSec: number; durationSec: number }, now: number) {
  const position = Number.isFinite(episode.positionSec) ? Math.max(0, episode.positionSec) : 0;
  const duration = Number.isFinite(episode.durationSec) ? Math.max(0, episode.durationSec) : 0;
  // Same threshold as episodePlayed. Completed heartbeats keep one timestamp;
  // starting a replay resets it so its next completion gets a fresh grace day.
  const finishedAt = duration > 0 && position >= Math.max(duration * .9, duration - 30) ? now : null;
  return db.runAsync(`INSERT INTO podcast_progress
    (episode_id,channel_id,position_sec,duration_sec,updated_at,finished_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(episode_id) DO UPDATE SET channel_id=excluded.channel_id,
      position_sec=excluded.position_sec,duration_sec=excluded.duration_sec,updated_at=excluded.updated_at,
      finished_at=CASE WHEN excluded.finished_at IS NULL THEN NULL
        ELSE COALESCE(podcast_progress.finished_at,excluded.finished_at) END`,
  [episode.id, episode.channelId, position, duration, now, finishedAt]);
}

export async function clearEpisodeProgress(scope: string, id: string, current: () => boolean = () => true): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    if (!current()) return;
    await db.runAsync('DELETE FROM podcast_progress WHERE episode_id = ?', [id]);
    if (!current()) throw new Error('Podcast scope changed');
  }));
}

/** One atomic bulk mark, without re-reading/re-rendering the library per episode. */
export async function markManyPlayed(scope: string, episodes: { id: string; channelId: string; durationSec: number }[], current: () => boolean): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    const now = Date.now();
    for (const episode of episodes) {
      if (!current()) throw new Error('Podcast marks superseded');
      const duration = episode.durationSec > 0 && Number.isFinite(episode.durationSec) ? episode.durationSec : 1;
      await writeEpisodeProgress(db, { ...episode, positionSec: duration, durationSec: duration }, now);
    }
    if (!current()) throw new Error('Podcast marks superseded');
  }));
}

export async function listEpisodeProgress(
  scope: string,
  channelId: string,
): Promise<{ id: string; positionSec: number; durationSec: number }[]> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ episode_id: string; position_sec: number; duration_sec: number }>(
    'SELECT episode_id, position_sec, duration_sec FROM podcast_progress WHERE channel_id = ?',
    [channelId],
  );
  return rows.map((r) => ({ id: r.episode_id, positionSec: r.position_sec, durationSec: r.duration_sec }));
}

export async function getEpisodeProgress(
  scope: string,
  id: string,
): Promise<{ positionSec: number; durationSec: number } | undefined> {
  const db = await podcastDb(scope);
  const row = await db.getFirstAsync<{ position_sec: number; duration_sec: number }>(
    'SELECT position_sec, duration_sec FROM podcast_progress WHERE episode_id = ?',
    [id],
  );
  return row ? { positionSec: row.position_sec, durationSec: row.duration_sec } : undefined;
}

/**
 * Takes a show off the device: its row, its episodes, its hearts, its download
 * records and its picture. The downloaded files are unlinked by the caller
 * first, from the same records this clears.
 */
export async function removeChannel(scope: string, id: string): Promise<void> {
  const channel = await getChannel(scope, id);
  const db = await podcastDb(scope);
  await serialized(() =>
    db.withTransactionAsync(async () => {
      await db.runAsync(`DELETE FROM podcast_manual_downloads WHERE episode_id IN
        (SELECT id FROM podcast_episodes WHERE channel_id=? UNION SELECT episode_id FROM podcast_downloads WHERE channel_id=?)`, [id, id]);
      await db.runAsync('DELETE FROM podcast_channels WHERE id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_transcript_cache WHERE channel_id=?', [id]);
    await db.runAsync('DELETE FROM podcast_episodes WHERE channel_id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_favorites WHERE channel_id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_added WHERE channel_id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_auto_download WHERE channel_id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_downloads WHERE channel_id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_progress WHERE channel_id = ?', [id]);
      await db.runAsync('DELETE FROM podcast_access WHERE channel_id = ?', [id]);
    }),
  );
  clearEpisodePageOrder(scope, id);
  if (channel?.imageUrl) {
    await FileSystem.deleteAsync(podcastArtFile(scope, id, channel.imageUrl), {
      idempotent: true,
    }).catch(() => {});
  }
}

/**
 * A downloaded episode: its file on disk, remembered so a cold start can hand
 * the same path back to the player. `channel_id` lets a whole show's downloads
 * be counted and cleared together.
 */
export async function saveDownload(
  scope: string,
  episode: { id: string; channelId: string },
  fileUri: string,
  bytes: number | undefined,
  current: () => boolean = () => true,
  automatic = false,
): Promise<void> {
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    if (!current()) throw new Error('Podcast download stopped');
    await db.runAsync(
      `INSERT INTO podcast_downloads
         (episode_id,channel_id,file,bytes,downloaded_at,automatic)
       VALUES(?,?,?,?,?, CASE WHEN ? = 0 OR EXISTS(SELECT 1 FROM podcast_manual_downloads WHERE episode_id=?) THEN 0 ELSE 1 END)
       ON CONFLICT(episode_id) DO UPDATE SET channel_id=excluded.channel_id,file=excluded.file,
         bytes=excluded.bytes,downloaded_at=excluded.downloaded_at,
         automatic=CASE WHEN podcast_downloads.automatic=0 OR excluded.automatic=0 THEN 0 ELSE 1 END`,
      [episode.id, episode.channelId, fileUri, bytes ?? null, Date.now(), automatic ? 1 : 0, episode.id],
    );
    if (!current()) throw new Error('Podcast download stopped');
  }));
}

/** Records a manual tap before an automatic transfer can commit its file. */
export async function markDownloadsManual(scope: string, ids: readonly string[], current: () => boolean = () => true): Promise<void> {
  if (!ids.length) return;
  const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    const now = Date.now();
    for (const id of new Set(ids)) {
      if (!current()) throw new Error('Podcast scope changed');
      await db.runAsync('INSERT OR IGNORE INTO podcast_manual_downloads(episode_id,requested_at) VALUES(?,?)', [id, now]);
      await db.runAsync('UPDATE podcast_downloads SET automatic=0 WHERE episode_id=?', [id]);
    }
    if (!current()) throw new Error('Podcast scope changed');
  }));
}

export async function getDownload(scope: string, id: string): Promise<{ file: string; bytes: number | null } | undefined> {
  const db = await podcastDb(scope);
  return serialized(async () => await db.getFirstAsync<{ file: string; bytes: number | null }>(
    'SELECT file, bytes FROM podcast_downloads WHERE episode_id = ?', [id],
  ) ?? undefined);
}

/** Drops downloads from the record (the file itself is unlinked by the
 *  caller). Chunked like every other id list: SQLite counts placeholders,
 *  and a whole show's ids would otherwise pass the parameter limit. */
const PARAM_CHUNK = 400;

export async function dropDownloads(scope: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await podcastDb(scope);
  for (let i = 0; i < ids.length; i += PARAM_CHUNK) {
    const part = ids.slice(i, i + PARAM_CHUNK);
    await serialized(() => db.withTransactionAsync(async () => {
      await db.runAsync(
        `DELETE FROM podcast_downloads WHERE episode_id IN (${part.map(() => '?').join(', ')})`,
        part,
      );
      await db.runAsync(`DELETE FROM podcast_manual_downloads WHERE episode_id IN (${part.map(() => '?').join(', ')})`, part);
    }));
  }
}

/** Every downloaded episode's file, keyed by episode id, for the player's map. */
export async function listDownloads(scope: string): Promise<Record<string, string>> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ id: string; file: string }>(
    `SELECT episode_id AS id, file FROM podcast_downloads
     WHERE EXISTS (SELECT 1 FROM podcast_episodes AS e WHERE e.id = episode_id)`,
    [],
  );
  const out: Record<string, string> = {};
  for (const r of rows) out[r.id] = r.file;
  return out;
}

/**
 * What the downloaded episodes take, added up by the database: the size was
 * written down when each file landed, so this is a sum, not a walk.
 */
export async function downloadedBytes(scope: string): Promise<number> {
  const db = await podcastDb(scope);
  const row = await db.getFirstAsync<{ total: number | null }>(
    // Only what an episode still reaches counts: a row whose episode the
    // publisher pulled is cleaned by the read that pulled it, and this is the
    // belt that keeps such a row from sitting in the number anyway.
    `SELECT SUM(bytes) AS total FROM podcast_downloads
     WHERE EXISTS (SELECT 1 FROM podcast_episodes AS e WHERE e.id = episode_id)`,
  );
  return row?.total ?? 0;
}

/**
 * Forgets every downloaded episode in every profile's database, and closes the
 * handles: the files under `podcast-downloads/` are about to go, and rows
 * pointing at them would hand the player a path that no longer exists. The
 * databases themselves stay — the shows and the hearts are the person's own.
 */
export async function clearDownloadRecords(): Promise<void> {
  const scopes = await FileSystem.readDirectoryAsync(ROOT).catch(() => [] as string[]);
  for (const scope of scopes) {
    try {
      const db = await podcastDb(scope);
      await serialized(() => db.withTransactionAsync(async () => {
        await db.runAsync('DELETE FROM podcast_downloads', []);
        await db.runAsync('DELETE FROM podcast_manual_downloads', []);
      }));
    } catch {
      // A database that cannot be opened has no rows anyone can read.
    }
    // Closed right after: touching every profile's database must not leave a
    // handle open for each of them.
    await closePodcastDb(scope);
  }
}

/** How many of a show's episodes are downloaded, and their ids. */
export async function downloadedForChannel(
  scope: string,
  channelId: string,
): Promise<{ ids: string[]; count: number }> {
  const db = await podcastDb(scope);
  const rows = await db.getAllAsync<{ id: string }>(
    'SELECT episode_id AS id FROM podcast_downloads WHERE channel_id = ?',
    [channelId],
  );
  const ids = rows.map((r) => r.id);
  return { ids, count: ids.length };
}

const MAINTENANCE_DAY_MS = 24 * 60 * 60 * 1000;
const checkMaintenanceOwner = (current: () => boolean) => { if (!current()) throw new Error('Podcast scope changed'); };

export interface PodcastDownloadRecord {
  episodeId: string;
  channelId: string;
  file: string;
  bytes: number | null;
  downloadedAt: number;
  automatic: boolean;
  finishedAt: number | null;
}

const DOWNLOAD_RECORD_SQL = `SELECT d.episode_id AS episodeId,d.channel_id AS channelId,d.file,d.bytes,
  d.downloaded_at AS downloadedAt,d.automatic,p.finished_at AS finishedAt
  FROM podcast_downloads d LEFT JOIN podcast_progress p ON p.episode_id=d.episode_id`;
const downloadRecord = (row: Omit<PodcastDownloadRecord, 'automatic'> & { automatic: number }): PodcastDownloadRecord =>
  ({ ...row, automatic: row.automatic === 1 });

/** Metadata only: never reads the audio or episode notes for a storage summary. */
export async function listPodcastDownloadRecords(scope: string, current: () => boolean = () => true): Promise<PodcastDownloadRecord[]> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  return serialized(async () => {
    checkMaintenanceOwner(current);
    const rows = await db.getAllAsync<Omit<PodcastDownloadRecord, 'automatic'> & { automatic: number }>(DOWNLOAD_RECORD_SQL);
    checkMaintenanceOwner(current); return rows.map(downloadRecord);
  });
}

/** Only automatic, still-completed files whose first completion is a day old. */
export async function eligibleAutoDownloads(scope: string, now: number, excludedEpisodeIds: readonly string[] = [],
  current: () => boolean = () => true): Promise<PodcastDownloadRecord[]> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  if (!Number.isFinite(now) || now < 0) return [];
  const excluded = new Set(excludedEpisodeIds);
  return serialized(async () => {
    checkMaintenanceOwner(current);
    const rows = await db.getAllAsync<Omit<PodcastDownloadRecord, 'automatic'> & { automatic: number }>(
      `${DOWNLOAD_RECORD_SQL} WHERE d.automatic=1 AND p.finished_at IS NOT NULL AND p.finished_at<=?
        AND p.duration_sec>0 AND p.position_sec>=MAX(p.duration_sec*.9,p.duration_sec-30)
        AND NOT EXISTS(SELECT 1 FROM podcast_manual_downloads m WHERE m.episode_id=d.episode_id)
        ORDER BY p.finished_at ASC,d.episode_id ASC`, [now - MAINTENANCE_DAY_MS]);
    checkMaintenanceOwner(current); return rows.filter((row) => !excluded.has(row.episodeId)).map(downloadRecord);
  });
}

/** Last-moment claim; the caller reserves this identity until its unlink settles. */
export async function claimAutoDownloadRemoval(scope: string, entry: PodcastDownloadRecord,
  current: () => boolean = () => true, now = Date.now()): Promise<boolean> {
  if (!Number.isFinite(now) || entry.finishedAt === null || !Number.isFinite(entry.finishedAt)) return false;
  return claimDownloadRemoval(scope, entry, current, now);
}

/** Explicitly confirmed audio removal, including manual files, for this exact path. */
export async function claimPodcastDownloadRemoval(scope: string, entry: PodcastDownloadRecord,
  current: () => boolean = () => true): Promise<boolean> {
  return claimDownloadRemoval(scope, entry, current);
}

async function claimDownloadRemoval(scope: string, entry: PodcastDownloadRecord, current: () => boolean,
  automaticAt?: number): Promise<boolean> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope); let claimed = false;
  await serialized(() => db.withTransactionAsync(async () => {
    checkMaintenanceOwner(current);
    const condition = automaticAt === undefined ? '' : ` AND automatic=1
      AND NOT EXISTS(SELECT 1 FROM podcast_manual_downloads m WHERE m.episode_id=podcast_downloads.episode_id)
      AND EXISTS(SELECT 1 FROM podcast_progress p WHERE p.episode_id=podcast_downloads.episode_id
        AND p.finished_at=? AND p.finished_at<=? AND p.duration_sec>0
        AND p.position_sec>=MAX(p.duration_sec*.9,p.duration_sec-30))`;
    const result = await db.runAsync(`DELETE FROM podcast_downloads WHERE episode_id=? AND file=?${condition}`,
      [entry.episodeId, entry.file, ...(automaticAt === undefined ? [] : [entry.finishedAt, automaticAt - MAINTENANCE_DAY_MS])]);
    claimed = result.changes > 0;
    if (claimed && automaticAt === undefined)
      await db.runAsync('DELETE FROM podcast_manual_downloads WHERE episode_id=?', [entry.episodeId]);
    checkMaintenanceOwner(current);
  }));
  return claimed;
}

/** A failed unlink may restore a still-reachable row, never undo unsubscribe or replace a newer file. */
export async function restoreClaimedPodcastDownload(scope: string, entry: PodcastDownloadRecord,
  current: () => boolean = () => true): Promise<void> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    checkMaintenanceOwner(current);
    await db.runAsync(`INSERT OR IGNORE INTO podcast_downloads(episode_id,channel_id,file,bytes,downloaded_at,automatic)
      SELECT ?,?,?,?,?,CASE WHEN ?=0 OR EXISTS(SELECT 1 FROM podcast_manual_downloads WHERE episode_id=?) THEN 0 ELSE 1 END
      WHERE EXISTS(SELECT 1 FROM podcast_episodes WHERE id=? AND channel_id=?)
        AND EXISTS(SELECT 1 FROM podcast_channels WHERE id=?)`,
    [entry.episodeId, entry.channelId, entry.file, entry.bytes, entry.downloadedAt, entry.automatic ? 1 : 0, entry.episodeId,
      entry.episodeId, entry.channelId, entry.channelId]);
    checkMaintenanceOwner(current);
  }));
}

/** Browsing refreshes access; background RSS synchronization does not. */
export async function touchChannel(scope: string, id: string, now = Date.now(), current: () => boolean = () => true): Promise<void> {
  if (!Number.isFinite(now) || now < 0) return;
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    checkMaintenanceOwner(current);
    await db.runAsync(`INSERT INTO podcast_access(channel_id,last_accessed_at) VALUES(?,?)
      ON CONFLICT(channel_id) DO UPDATE SET last_accessed_at=MAX(podcast_access.last_accessed_at,excluded.last_accessed_at)`, [id, now]);
    checkMaintenanceOwner(current);
  }));
}

export interface PodcastMaintenanceState { lastStartedAt: number | null; lastCompletedAt: number | null }
export async function getMaintenanceState(scope: string, current: () => boolean = () => true): Promise<PodcastMaintenanceState> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  return serialized(async () => {
    checkMaintenanceOwner(current);
    const row = await db.getFirstAsync<PodcastMaintenanceState>(
      'SELECT last_started_at AS lastStartedAt,last_completed_at AS lastCompletedAt FROM podcast_maintenance WHERE id=1');
    checkMaintenanceOwner(current); return row ?? { lastStartedAt: null, lastCompletedAt: null };
  });
}

/** One persisted start per24 hours, even when startup and refresh both request it. */
export async function claimMaintenance(scope: string, now = Date.now(), current: () => boolean = () => true): Promise<boolean> {
  if (!Number.isFinite(now) || now < 0) return false;
  checkMaintenanceOwner(current); const db = await podcastDb(scope); let claimed = false;
  await serialized(() => db.withTransactionAsync(async () => {
    checkMaintenanceOwner(current);
    const result = await db.runAsync(`INSERT INTO podcast_maintenance(id,last_started_at) VALUES(1,?)
      ON CONFLICT(id) DO UPDATE SET last_started_at=excluded.last_started_at
      WHERE podcast_maintenance.last_started_at IS NULL OR podcast_maintenance.last_started_at<=?`, [now, now - MAINTENANCE_DAY_MS]);
    claimed = result.changes > 0; checkMaintenanceOwner(current);
  }));
  return claimed;
}

export async function completeMaintenance(scope: string, startedAt: number, now = Date.now(),
  current: () => boolean = () => true): Promise<void> {
  if (!Number.isFinite(now) || !Number.isFinite(startedAt) || now < startedAt) return;
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    checkMaintenanceOwner(current);
    await db.runAsync('UPDATE podcast_maintenance SET last_completed_at=? WHERE id=1 AND last_started_at=?', [now, startedAt]);
    checkMaintenanceOwner(current);
  }));
}

export async function listPodcastArtReferences(scope: string, current: () => boolean = () => true): Promise<{ channelId: string; file: string }[]> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  return serialized(async () => {
    checkMaintenanceOwner(current);
    const rows = await db.getAllAsync<{ channelId: string; file: string }>(`SELECT id AS channelId,json_extract(data,'$.artFile') AS file
      FROM podcast_channels WHERE json_type(data,'$.artFile')='text' AND json_extract(data,'$.artFile')<>''`);
    checkMaintenanceOwner(current); return rows;
  });
}

/** Call only for files successfully removed; a concurrent new pointer survives. */
export async function clearPodcastArtReferences(scope: string, files: readonly string[], current: () => boolean = () => true): Promise<void> {
  if (!files.length) return;
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  await serialized(() => db.withTransactionAsync(async () => {
    for (let offset = 0; offset < files.length; offset += PARAM_CHUNK) {
      checkMaintenanceOwner(current); const part = files.slice(offset, offset + PARAM_CHUNK);
      await db.runAsync(`UPDATE podcast_channels SET data=json_remove(data,'$.artFile')
        WHERE json_extract(data,'$.artFile') IN (${part.map(() => '?').join(',')})`, part);
    }
    checkMaintenanceOwner(current);
  }));
}

export interface PodcastCatalogPruneResult { removedChannels: number; removedEpisodes: number; removedArtFiles: string[] }
/** Removes only rebuildable, unopened previews. User-owned references stay reachable. */
export async function prunePreviewCatalog(scope: string, olderThan: number, protectedChannelIds: readonly string[] = [],
  current: () => boolean = () => true, excessBytes?: number): Promise<PodcastCatalogPruneResult> {
  const result: PodcastCatalogPruneResult = { removedChannels: 0, removedEpisodes: 0, removedArtFiles: [] };
  if (!Number.isFinite(olderThan) || olderThan < 0 || (excessBytes !== undefined &&
    (!Number.isSafeInteger(excessBytes) || excessBytes <= 0))) return result;
  checkMaintenanceOwner(current); const db = await podcastDb(scope), protectedIds = new Set(protectedChannelIds), changed: string[] = [];
  await serialized(() => db.withTransactionAsync(async () => {
    checkMaintenanceOwner(current);
    const rows = await db.getAllAsync<{ id: string; artFile: string | null }>(`SELECT c.id,json_extract(c.data,'$.artFile') AS artFile
      FROM podcast_channels c JOIN podcast_access x ON x.channel_id=c.id
      WHERE x.last_accessed_at<=? AND NOT EXISTS(SELECT 1 FROM podcast_added a WHERE a.channel_id=c.id)
      ORDER BY x.last_accessed_at,c.id`, [olderThan]);
    let reclaimed = 0;
    for (const row of rows) {
      checkMaintenanceOwner(current); if (protectedIds.has(row.id)) continue;
      if (excessBytes !== undefined) {
        if (reclaimed >= excessBytes || changed.length >= 32) break;
        // A storage budget is not permission to evict a saved episode,
        // its show notes, playback position, transcript, or subscription.
        const candidate = await db.getFirstAsync<{ bytes: number }>(`SELECT
          length(CAST(c.data AS BLOB)) +
          COALESCE((SELECT SUM(length(CAST(e.data AS BLOB))) FROM podcast_episodes e WHERE e.channel_id=c.id),0) AS bytes
          FROM podcast_channels c WHERE c.id=?
            AND NOT EXISTS(SELECT 1 FROM podcast_favorites WHERE id=c.id OR channel_id=c.id)
            AND NOT EXISTS(SELECT 1 FROM podcast_progress WHERE channel_id=c.id)
            AND NOT EXISTS(SELECT 1 FROM podcast_downloads WHERE channel_id=c.id)
            AND NOT EXISTS(SELECT 1 FROM podcast_auto_download WHERE channel_id=c.id)
            AND NOT EXISTS(SELECT 1 FROM podcast_manual_downloads m JOIN podcast_episodes e ON m.episode_id=e.id WHERE e.channel_id=c.id)`,
          [row.id]);
        checkMaintenanceOwner(current);
        if (!candidate) continue;
        reclaimed += candidate.bytes;
      }
      const deleted = await db.runAsync(`DELETE FROM podcast_episodes WHERE channel_id=?
        AND NOT EXISTS(SELECT 1 FROM podcast_downloads d WHERE d.episode_id=podcast_episodes.id)
        AND NOT EXISTS(SELECT 1 FROM podcast_progress p WHERE p.episode_id=podcast_episodes.id)
        AND NOT EXISTS(SELECT 1 FROM podcast_favorites f WHERE f.kind='episode' AND f.id=podcast_episodes.id)
        AND NOT EXISTS(SELECT 1 FROM podcast_manual_downloads m WHERE m.episode_id=podcast_episodes.id)`, [row.id]);
      result.removedEpisodes += deleted.changes;
      const retained = await db.getFirstAsync<{ keep: number }>(`SELECT (
        EXISTS(SELECT 1 FROM podcast_episodes WHERE channel_id=?) OR
        EXISTS(SELECT 1 FROM podcast_favorites WHERE id=? OR channel_id=?) OR
        EXISTS(SELECT 1 FROM podcast_progress WHERE channel_id=?) OR
        EXISTS(SELECT 1 FROM podcast_downloads WHERE channel_id=?) OR
        EXISTS(SELECT 1 FROM podcast_auto_download WHERE channel_id=?)) AS keep`, [row.id, row.id, row.id, row.id, row.id, row.id]);
      await db.runAsync('DELETE FROM podcast_transcript_cache WHERE channel_id=?', [row.id]);
      if (retained?.keep) {
        await db.runAsync(`UPDATE podcast_episodes SET data=json_remove(data,'$.description','$.descriptionHtml','$.chapters','$.chaptersUrl','$.chaptersType','$.transcripts')
          WHERE channel_id=?
            AND NOT EXISTS(SELECT 1 FROM podcast_downloads d WHERE d.episode_id=podcast_episodes.id)
            AND NOT EXISTS(SELECT 1 FROM podcast_manual_downloads m WHERE m.episode_id=podcast_episodes.id)`, [row.id]);
        // An incomplete retained stub must never send validators or claim that
        // its handful of user-referenced rows are the whole publisher feed.
        await db.runAsync(`UPDATE podcast_channels SET refreshed_at=NULL,last_published_at=NULL,
          data=json_set(json_remove(data,'$.description','$.descriptionHtml','$.etag','$.lastModified','$.refreshedAt',
            '$.episodeCount','$.lastPublishedAt','$.newSinceAt','$.error'),'$.syncComplete',json('false')) WHERE id=?`, [row.id]);
      } else {
        await db.runAsync('DELETE FROM podcast_channels WHERE id=?', [row.id]);
        await db.runAsync('DELETE FROM podcast_access WHERE channel_id=?', [row.id]);
        result.removedChannels++; if (row.artFile) result.removedArtFiles.push(row.artFile);
      }
      changed.push(row.id);
    }
    checkMaintenanceOwner(current);
  }));
  for (const id of changed) clearEpisodePageOrder(scope, id);
  return result;
}

export interface PodcastStorageStats {
  databaseAllocatedBytes: number;
  databaseFreeBytes: number;
  /** Allocated pages minus wholly free pages, not exact JSON payload bytes. */
  databaseLiveBytes: number;
  channelCount: number;
  episodeCount: number;
  downloadsBytes: number;
  automaticDownloadsBytes: number;
  manualDownloadsBytes: number;
}
export async function podcastStorageStats(scope: string, current: () => boolean = () => true): Promise<PodcastStorageStats> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  return serialized(async () => {
    checkMaintenanceOwner(current);
    const size = await db.getFirstAsync<{ page_size: number }>('PRAGMA page_size');
    const pages = await db.getFirstAsync<{ page_count: number }>('PRAGMA page_count');
    const free = await db.getFirstAsync<{ freelist_count: number }>('PRAGMA freelist_count');
    const counts = await db.getFirstAsync<{ channelCount: number; episodeCount: number }>(`SELECT
      (SELECT COUNT(*) FROM podcast_channels) AS channelCount,(SELECT COUNT(*) FROM podcast_episodes) AS episodeCount`);
    const audio = await db.getFirstAsync<{ downloadsBytes: number; automaticDownloadsBytes: number; manualDownloadsBytes: number }>(`SELECT
      COALESCE(SUM(bytes),0) AS downloadsBytes,COALESCE(SUM(CASE WHEN automatic=1 THEN bytes ELSE 0 END),0) AS automaticDownloadsBytes,
      COALESCE(SUM(CASE WHEN automatic=0 THEN bytes ELSE 0 END),0) AS manualDownloadsBytes FROM podcast_downloads`);
    checkMaintenanceOwner(current); const pageSize = size?.page_size ?? 0, allocated = pages?.page_count ?? 0, available = free?.freelist_count ?? 0;
    return { databaseAllocatedBytes: pageSize * allocated, databaseFreeBytes: pageSize * available,
      databaseLiveBytes: pageSize * Math.max(0, allocated - available), channelCount: counts?.channelCount ?? 0, episodeCount: counts?.episodeCount ?? 0,
      downloadsBytes: audio?.downloadsBytes ?? 0, automaticDownloadsBytes: audio?.automaticDownloadsBytes ?? 0, manualDownloadsBytes: audio?.manualDownloadsBytes ?? 0 };
  });
}

/** Explicit manual compaction only, after the caller has released active shows. */
export async function compactPodcastCatalog(scope: string, current: () => boolean = () => true): Promise<void> {
  checkMaintenanceOwner(current); const db = await podcastDb(scope);
  await serialized(async () => {
    const checkpoint = async () => {
      checkMaintenanceOwner(current);
      const result = await db.getFirstAsync<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
      checkMaintenanceOwner(current);
      if (result?.busy) throw new Error('Podcast catalog is busy');
    };
    await checkpoint();
    // SQLite owns VACUUM's atomic replacement. It must not be nested in one of
    // our write transactions, and never changes any subscription or progress.
    await db.execAsync('VACUUM'); checkMaintenanceOwner(current);
    await checkpoint();
  });
}

/** Publisher text belongs to disposable catalog data; progress/favorites live elsewhere. */
export async function readPodcastTranscript(scope: string, id: string, url: string, current: () => boolean): Promise<string | undefined> {
  checkMaintenanceOwner(current); const value = await podcastDb(scope);
  return serialized(async () => { checkMaintenanceOwner(current); const row = await value.getFirstAsync<{ data: string }>('SELECT data FROM podcast_transcript_cache WHERE episode_id=? AND url=?', [id, url]); checkMaintenanceOwner(current); return row?.data; });
}
export async function savePodcastTranscript(scope: string, id: string, channel: string, url: string, data: string, current: () => boolean): Promise<void> {
  if (data.length > 1_500_000) throw new Error('Publisher transcript is too large');
  checkMaintenanceOwner(current); const value = await podcastDb(scope);
  await serialized(() => value.withTransactionAsync(async () => { checkMaintenanceOwner(current); await value.runAsync('INSERT OR REPLACE INTO podcast_transcript_cache(episode_id,channel_id,url,data,updated_at) VALUES(?,?,?,?,?)', [id,channel,url,data,Date.now()]); checkMaintenanceOwner(current); }));
}
