/**
 * The index of the song cache (#180), in SQLite, one database per profile next
 * to that profile's cached files.
 *
 * Kept apart from the download catalog on purpose: what is in here can be
 * thrown away at any moment to make room, and the catalog holds what somebody
 * chose to keep.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as SQLite from 'expo-sqlite';

import type { Song } from '@/api/subsonic';
import { musicFileOwned } from './downloadFiles';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA journal_size_limit = 524288;
CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY NOT NULL,
  local_uri TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  bit_rate INTEGER,
  cached_at INTEGER NOT NULL,
  played_at INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cache_reclaim (uri TEXT PRIMARY KEY NOT NULL);
CREATE INDEX IF NOT EXISTS cache_paths ON songs(local_uri);
CREATE TRIGGER IF NOT EXISTS cache_removed AFTER DELETE ON songs
BEGIN INSERT OR IGNORE INTO cache_reclaim(uri) VALUES(old.local_uri); END;
CREATE TRIGGER IF NOT EXISTS cache_replaced AFTER UPDATE OF local_uri ON songs WHEN old.local_uri<>new.local_uri
BEGIN INSERT OR IGNORE INTO cache_reclaim(uri) VALUES(old.local_uri); END;
CREATE TRIGGER IF NOT EXISTS cache_inserted AFTER INSERT ON songs
BEGIN DELETE FROM cache_reclaim WHERE uri=new.local_uri; END;
CREATE TRIGGER IF NOT EXISTS cache_stored AFTER UPDATE OF local_uri ON songs
BEGIN DELETE FROM cache_reclaim WHERE uri=new.local_uri; END;
`;

/** What playback needs to know about a cached song, without the song. */
export interface CacheRow {
  id: string;
  uri: string;
  bytes: number;
  /** Transcode bitrate it was fetched at; absent for the original file. */
  bitRate?: number;
  playedAt: number;
}

/** The same, with the song and when it came in, for the screen that lists them. */
export interface CachedSong extends CacheRow {
  song: Song;
  cachedAt: number;
}

const open = new Map<string, Promise<SQLite.SQLiteDatabase>>();
export const openedSongCacheDb = (dir: string) => open.get(dir);

async function openDb(dir: string): Promise<SQLite.SQLiteDatabase> {
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const db = await SQLite.openDatabaseAsync('cache.db', {}, dir.replace(/^file:\/\//, ''));
  if (await db.getFirstAsync('SELECT 1 FROM sqlite_master LIMIT 1') === null) {
    await db.execAsync('PRAGMA auto_vacuum=INCREMENTAL');
  }
  await db.execAsync(SCHEMA);
  return db;
}

function cacheDb(dir: string): Promise<SQLite.SQLiteDatabase> {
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

/** Closes one profile's index, for when its directory is about to go. */
export async function closeCacheDb(dir: string): Promise<void> {
  const handle = open.get(dir);
  if (!handle) return;
  open.delete(dir);
  await handle.then((db) => db.closeAsync()).catch(() => {});
}

interface Raw {
  id: string;
  local_uri: string;
  bytes: number;
  bit_rate: number | null;
  played_at: number;
}

function toRow(r: Raw): CacheRow {
  return {
    id: r.id,
    uri: r.local_uri,
    bytes: r.bytes,
    bitRate: r.bit_rate ?? undefined,
    playedAt: r.played_at,
  };
}

/** Every entry, without the songs: what hydrating needs. */
export async function allRows(dir: string): Promise<CacheRow[]> {
  const db = await cacheDb(dir);
  const rows = await db.getAllAsync<Raw>(
    'SELECT id, local_uri, bytes, bit_rate, played_at FROM songs',
  );
  return rows.map(toRow);
}

/** Every entry with its song, last played first. */
export async function allSongs(dir: string): Promise<CachedSong[]> {
  const db = await cacheDb(dir);
  const rows = await db.getAllAsync<Raw & { cached_at: number; data: string }>(
    'SELECT * FROM songs ORDER BY played_at DESC',
  );
  const out: CachedSong[] = [];
  for (const r of rows) {
    try {
      out.push({ ...toRow(r), cachedAt: r.cached_at, song: JSON.parse(r.data) as Song });
    } catch {
      // A row that cannot be read is left for eviction to take.
    }
  }
  return out;
}

export async function insert(
  dir: string,
  row: CacheRow & { song: Song; cachedAt: number },
): Promise<void> {
  const db = await cacheDb(dir);
  await db.runAsync(
    `INSERT INTO songs (id, local_uri, bytes, bit_rate, cached_at, played_at, data)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
       local_uri=excluded.local_uri, bytes=excluded.bytes, bit_rate=excluded.bit_rate,
       cached_at=excluded.cached_at, played_at=excluded.played_at, data=excluded.data`,
    [
      row.id,
      row.uri,
      row.bytes,
      row.bitRate ?? null,
      row.cachedAt,
      row.playedAt,
      JSON.stringify(row.song),
    ],
  );
}

export async function touch(dir: string, id: string, at: number): Promise<void> {
  const db = await cacheDb(dir);
  await db.runAsync('UPDATE songs SET played_at = ? WHERE id = ?', [at, id]);
}

/** A new file has a unique name. Before any bytes are written it is a
 * recoverable draft. The insert trigger adopts it in the same commit. */
export async function beginDraft(dir: string, uri: string) {
  if (!musicFileOwned(dir, uri)) throw new Error('Invalid song cache location');
  const db = await cacheDb(dir);
  await db.runAsync('INSERT INTO cache_reclaim(uri) VALUES (?)', [uri]);
}

export async function remove(dir: string, rows: { id: string; uri: string }[], current: () => boolean) {
  if (!rows.length) return;
  const db = await cacheDb(dir);
  for (let i = 0; i < rows.length; i += 200) {
    if (!current()) throw new Error('Song cache owner changed');
    const chunk = rows.slice(i, i + 200);
    await db.runAsync(
      `DELETE FROM songs WHERE (id,local_uri) IN (VALUES ${chunk.map(() => '(?,?)').join(',')})`,
      chunk.flatMap(({ id, uri }) => [id, uri]),
    );
  }
}

/** A failed unlink remains pending after a restart. No directory walk or
 * speculative deletes: even a stale journal cannot reach another account. */
export async function reclaim(dir: string, allowed: (uri: string) => boolean, max = 64) {
  const db = await open.get(dir);
  if (!db) return 0;
  let after = '', failures = 0;
  while (max > 0) {
    const rows: { uri: string }[] = await db.getAllAsync<{ uri: string }>(
      `SELECT uri FROM cache_reclaim WHERE uri>? AND NOT EXISTS
       (SELECT 1 FROM songs WHERE local_uri=cache_reclaim.uri) ORDER BY uri LIMIT ?`, [after, Math.min(64, max)]);
    if (!rows.length) break;
    const done: string[] = [];
    for (const { uri } of rows) {
      after = uri;
      if (!allowed(uri)) continue;
      if (!musicFileOwned(dir, uri)) { failures++; continue; }
      try { await FileSystem.deleteAsync(uri, { idempotent: true }); done.push(uri); }
      catch { failures++; }
    }
    if (done.length) await db.runAsync(`DELETE FROM cache_reclaim WHERE uri IN (${done.map(() => '?')})`, done);
    max -= rows.length;
  }
  return failures;
}
