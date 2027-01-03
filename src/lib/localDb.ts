/**
 * The phone's own music, catalogued, in a database.
 *
 * The local profile scans a folder or the whole device and ends up with every
 * song, album and artist it found. That used to be one JSON file per source,
 * written whole after a scan and parsed whole on every start: a library of a
 * few thousand files is several megabytes of string built in one piece and
 * taken apart again, on the thread that is trying to draw the first screen.
 *
 * Same shape as the downloads catalog next door, and for the same reasons: a
 * row per thing, the object itself kept as JSON in a column, and the columns
 * that get searched on pulled out beside it. Rows can be written in batches and
 * read back without a single string holding the library.
 *
 * One database per source, since "the device" and each chosen folder are
 * different libraries and are scanned apart.
 */
import * as SQLite from 'expo-sqlite';

import type { Song } from '@/api/subsonic';
import { albumEditionSearchText } from './albumEdition';
import { baseOf, dirOf, pathOfUri } from './localPaths';
import { timed } from './perfLog';
import { localRecordingStamp, planLocalRenames, checkpointSong, localDocumentKey, scanRanks, type FileStamp, type ScanSong } from './localScanPlan';

const SCHEMA = `
PRAGMA journal_mode = WAL;
-- See downloadsDb: without a limit the log keeps whatever it grew to.
PRAGMA journal_size_limit = 524288;
-- The columns are the ones that get sorted, searched or grouped on, pulled out
-- beside the object itself so that answering "the first fifty albums by name"
-- is the database's job and not fifteen thousand objects' walk through JS.
-- Same shape as the downloads catalog, so one set of queries serves both.
CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY NOT NULL,
  album_id TEXT,
  artist_key TEXT,
  title TEXT,
  artist TEXT,
  disc INTEGER,
  track INTEGER,
  added_at INTEGER,
  -- Lower case and without accents, so that searching for "nino" finds "Niño".
  -- SQLite's LIKE only folds case, and only for ASCII, so the folded text has
  -- to be a column of its own for the search to be the database's job.
  title_norm TEXT,
  artist_norm TEXT,
  folder_path TEXT,
  scan_order REAL,
  file_bytes INTEGER,
  document_key TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS songs_album ON songs(album_id);
CREATE INDEX IF NOT EXISTS songs_artist ON songs(artist_key);
CREATE INDEX IF NOT EXISTS songs_title ON songs(title);
CREATE TABLE IF NOT EXISTS local_relinks (old_id TEXT PRIMARY KEY NOT NULL,target TEXT NOT NULL, stamp TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS local_folders (
  path TEXT PRIMARY KEY NOT NULL,
  parent TEXT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  album_id TEXT
);
CREATE INDEX IF NOT EXISTS local_folders_parent ON local_folders(parent, name_key, path);
CREATE TABLE IF NOT EXISTS local_folder_index (version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS local_scan_resume (
  id TEXT PRIMARY KEY NOT NULL,
  stamp TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS albums (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT,
  artist TEXT,
  artist_key TEXT,
  added_at INTEGER,
  year INTEGER,
  name_norm TEXT,
  artist_norm TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS albums_name ON albums(name);
CREATE INDEX IF NOT EXISTS albums_artist ON albums(artist_key);
CREATE TABLE IF NOT EXISTS artists (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT,
  name_norm TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS artists_name ON artists(name);
`;

/** Rows per statement. Two placeholders each, well under the limit. */
const PER_INSERT = 200;

/** Which catalog a query is about: one database per source (see `dbName`). */
export interface Source {
  dir: string;
  name: string;
}

/** Lower case and without accents, which is how the searchable columns are
 *  written and how a query has to be folded before it is compared to them. */
export function norm(text: string | undefined): string | null {
  if (!text) return null;
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Columns added after the first catalogs were written. `ALTER TABLE` is the
 *  only way in, and it throws on the ones that are already there. */
const ADDED_COLUMNS: [string, string][] = [
  ['songs', 'title_norm'],
  ['songs', 'artist_norm'],
  ['albums', 'name_norm'],
  ['albums', 'artist_norm'],
  ['artists', 'name_norm'],
];

/**
 * Fills the searchable columns of a catalog scanned before they existed.
 *
 * Only the short columns are read, never the objects: this is the walk through
 * the whole library that the queries are here to stop doing, and it happens
 * once instead of on every start. A rescan would be the alternative, and on a
 * phone full of music that is minutes of reading tags for nothing.
 */
async function fill(
  handle: SQLite.SQLiteDatabase,
  table: string,
  column: string,
  from: string,
  value: (text: string | null) => string | null,
  includeNull: boolean,
): Promise<void> {
  // A row whose source column is empty is left alone unless the caller says
  // otherwise: writing NULL over NULL would leave it pending for ever and this
  // would run again on every open.
  const where = includeNull
    ? `${column} IS NULL`
    : `${column} IS NULL AND ${from} IS NOT NULL`;
  const pending = await handle.getAllAsync<{ id: string; value: string | null }>(
    `SELECT id, ${from} AS value FROM ${table} WHERE ${where}`,
  );
  if (pending.length === 0) return;
  await handle.withTransactionAsync(async () => {
    for (const row of pending) {
      await handle.runAsync(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [
        value(row.value),
        row.id,
      ]);
    }
  });
}

async function backfillNorm(handle: SQLite.SQLiteDatabase): Promise<void> {
  for (const [table, column] of ADDED_COLUMNS) {
    await handle.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`).catch(() => {});
  }
  await timed('local catalog backfill', async () => {
    for (const [table, column] of ADDED_COLUMNS) {
      await fill(handle, table, column, column.replace(/_norm$/, ''), (text) =>
        norm(text ?? undefined), false);
    }
  });
}

/**
 * Fills a column for rows that were written without one.
 *
 * The value is the caller's to work out: `artist_key` is the id the scan gives
 * an artist, made of their name in a particular way, and this module has no
 * business knowing how. Every row is touched once and then never again, since
 * what it looks for is the column still being empty.
 */
export async function backfillColumn(
  src: Source,
  table: string,
  column: string,
  from: string,
  value: (text: string | null) => string | null,
): Promise<void> {
  const handle = await db(src.dir, src.name);
  await timed('local catalog keys', () => fill(handle, table, column, from, value, true));
}

const open = new Map<string, Promise<SQLite.SQLiteDatabase>>();
/** Observe existing sources only. Storage maintenance must never open another catalog. */
export function openedLocalDatabases(source?: Source): Promise<SQLite.SQLiteDatabase>[] {
  if (source) {
    const handle = open.get(source.dir + '|' + source.name);
    return handle ? [handle] : [];
  }
  return [...open.values()];
}
const catalogWrites = new WeakMap<SQLite.SQLiteDatabase, Promise<unknown>>();

function writeCatalog<T>(handle: SQLite.SQLiteDatabase, work: () => Promise<T>): Promise<T> {
  const task = (catalogWrites.get(handle) ?? Promise.resolve()).catch(() => {}).then(work);
  catalogWrites.set(handle, task);
  void task.finally(() => {
    if (catalogWrites.get(handle) === task) catalogWrites.delete(handle);
  }).catch(() => {});
  return task;
}

/**
 * One handle per source, in the folder the catalogs already lived in, so that
 * "Scan again" deleting that folder still takes everything with it.
 */
function db(dir: string, name: string): Promise<SQLite.SQLiteDatabase> {
  const key = `${dir}|${name}`;
  const existing = open.get(key);
  if (existing) return existing;
  const work = (async () => {
    const handle = await SQLite.openDatabaseAsync(name, {}, dir.replace(/^file:\/\//, ''));
    // This must precede the first CREATE TABLE. Never rebuild a user's
    // existing catalog or alter its chosen auto-vacuum mode during startup.
    if (!await handle.getFirstAsync("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1")) {
      await handle.execAsync('PRAGMA auto_vacuum=INCREMENTAL;');
    }
    await handle.execAsync(SCHEMA);
    const columns = await handle.getAllAsync<{ name: string }>('PRAGMA table_info(songs)');
    for (const [column, type] of [['folder_path', 'TEXT'], ['scan_order', 'REAL'], ['file_bytes', 'INTEGER'], ['document_key', 'TEXT']]) {
      if (!columns.some(({ name }) => name === column)) await handle.execAsync(`ALTER TABLE songs ADD COLUMN ${column} ${type}`);
    }
    await handle.execAsync('CREATE INDEX IF NOT EXISTS songs_document ON songs(document_key) WHERE document_key IS NOT NULL');
    await handle.execAsync('CREATE INDEX IF NOT EXISTS songs_scan_order ON songs(scan_order)');
    await handle.execAsync(`CREATE INDEX IF NOT EXISTS songs_folder ON songs
      (folder_path, COALESCE(disc, 1), track IS NULL, track, title COLLATE NOCASE, id)`);
    await backfillNorm(handle);
    return handle;
  })();
  open.set(key, work);
  void work.catch(() => { if (open.get(key) === work) open.delete(key); });
  return work;
}

/** Closes them all, for when the directory they live in is about to go. */
export async function closeLocalDbs(): Promise<void> {
  const handles = [...open.values()];
  open.clear();
  for (const h of handles) await h.then(async (d) => {
    await catalogWrites.get(d)?.catch(() => {});
    await d.closeAsync();
  }).catch(() => {});
}

/** What a catalog holds, as the rest of the app knows it. */
export interface StoredCatalog<A, R> {
  songs: Song[];
  albums: A[];
  artists: R[];
}

/** Unpublished tag work. Only a fresh directory listing can validate a checkpoint. */
export async function resumeTags(src: Source, stamps: ReadonlyMap<string, string>): Promise<Map<string, ScanSong>> {
  const found = new Map<string, ScanSong>();
  const ids = [...stamps.keys()];
  if (!ids.length) return found;
  const handle = await db(src.dir, src.name);
  for (let i = 0; i < ids.length; i += PER_INSERT) {
    const part = ids.slice(i, i + PER_INSERT);
    const records = await handle.getAllAsync<{ id: string; stamp: string; data: string }>(
      `SELECT id, stamp, data FROM local_scan_resume WHERE id IN (${part.map(() => '?').join(',')})`, part);
    for (const row of records) {
      if (row.stamp !== stamps.get(row.id)) continue;
      try {
        const song: ScanSong = JSON.parse(row.data);
        if (song.id === row.id && song.localUri && song.title) found.set(row.id, song);
      } catch { /* A damaged checkpoint is a cache miss. */ }
    }
  }
  return found;
}

export async function checkpointTags(src: Source, records: { stamp: string; song: ScanSong }[], current: () => boolean) {
  if (!records.length) return;
  const handle = await db(src.dir, src.name);
  await writeCatalog(handle, async () => {
    if (!current()) throw new Error('Local music source changed');
    await handle.runAsync(`INSERT OR REPLACE INTO local_scan_resume(id, stamp, data)
      VALUES ${records.map(() => '(?,?,?)').join(',')}`,
    records.flatMap(({ stamp, song }) => [song.id, stamp, JSON.stringify(checkpointSong(song))]));
  });
}

/** Keyset pages avoid holding every serialized song alongside its parsed copy. */
async function rows<T>(handle: SQLite.SQLiteDatabase, table: string): Promise<T[]> {
  const result: T[] = [];
  const key = table === 'songs' && !await handle.getFirstAsync('SELECT 1 FROM songs WHERE scan_order IS NULL LIMIT 1')
    ? 'scan_order' : 'rowid';
  let last: number | undefined;
  for (;;) {
    const batch: { cursor: number; data: string }[] = await handle.getAllAsync(
      `SELECT ${key} AS cursor, data FROM ${table} ${last === undefined ? '' : 'WHERE ' + key + ' > ?'} ORDER BY ${key} LIMIT 400`,
      last === undefined ? [] : [last]);
    for (const row of batch) result.push(JSON.parse(row.data) as T);
    if (batch.length < 400) return result;
    last = batch[batch.length - 1].cursor;
  }
}

/** The whole catalog, or null if this source has never been scanned. */
export async function loadCatalog<A, R>(
  dir: string,
  name: string,
): Promise<StoredCatalog<A, R> | null> {
  const handle = await db(dir, name);
  return timed('local catalog read', async () => {
    const songs = await rows<Song>(handle, 'songs');
    if (songs.length === 0) return null;
    return {
      songs,
      albums: await rows<A>(handle, 'albums'),
      artists: await rows<R>(handle, 'artists'),
    };
  });
}

/** The columns each table carries besides the object itself. */
type Columns = (item: never) => (string | number | null)[];

const COLUMNS: Record<string, { names: string[]; of: Columns }> = {
  songs: {
    names: [
      'album_id',
      'artist_key',
      'title',
      'artist',
      'disc',
      'track',
      'added_at',
      'title_norm',
      'artist_norm',
      'folder_path',
      'file_bytes',
      'document_key',
    ],
    of: ((s: ScanSong) => [
      s.albumId ?? null,
      s.artistId ?? null,
      s.title ?? null,
      s.artist ?? null,
      s.discNumber ?? null,
      s.track ?? null,
      s.addedAt ?? null,
      norm(s.title),
      norm(s.artist),
      s.localUri ? dirOf(pathOfUri(s.localUri)) : null,
      s.localFileBytes ?? null,
      s.id.startsWith('local:content://') ? localDocumentKey(s.id) : null,
    ]) as Columns,
  },
  albums: {
    names: ['name', 'artist', 'artist_key', 'added_at', 'year', 'name_norm', 'artist_norm'],
    of: ((a: { name?: string; version?: string; artist?: string; artistId?: string; addedAt?: number; year?: number }) => [
      a.name ?? null,
      a.artist ?? null,
      a.artistId ?? null,
      a.addedAt ?? null,
      a.year ?? null,
      norm(albumEditionSearchText(a.name ?? '', a.version)),
      norm(a.artist),
    ]) as Columns,
  },
  artists: {
    names: ['name', 'name_norm'],
    of: ((a: { name?: string }) => [a.name ?? null, norm(a.name)]) as Columns,
  },
};

/** Delete only rows missing from the completed listing. The transaction is
 * shared with the metadata and the folder tree, never with partial scans. */
async function removeMissing(handle: SQLite.SQLiteDatabase, table: string, key: string, ids: string[]) {
  for (let i = 0; i < ids.length; i += PER_INSERT) {
    const part = ids.slice(i, i + PER_INSERT);
    await handle.runAsync(`DELETE FROM ${table} WHERE ${key} IN (${part.map(() => '?').join(',')})`, part);
  }
}

async function syncRows(
  handle: SQLite.SQLiteDatabase,
  table: string,
  items: { id: string }[],
  reused?: ReadonlyMap<string, Song>,
): Promise<void> {
  const songs = table === 'songs';
  const before = new Map<string, number>();
  const needsBackfill = new Set<string>();
  const existing = await handle.getAllAsync<{ id: string; rank: number; legacy: number }>(
    songs ? 'SELECT id, COALESCE(scan_order, rowid) AS rank, scan_order IS NULL AS legacy FROM songs'
      : `SELECT id, 0 AS rank FROM ${table}`);
  for (const row of existing) {
    before.set(row.id, row.rank);
    if (row.legacy) needsBackfill.add(row.id);
  }
  const ranks = songs ? scanRanks(items, before) : [];
  const spec = COLUMNS[table];
  const cols = ['id', ...spec.names, 'data', ...(songs ? ['scan_order'] : [])];
  const placeholders = `(${cols.map(() => '?').join(', ')})`;
  const update = cols.slice(1).map(key => `${key} = excluded.${key}`).join(', ');
  const changed = songs ? ' OR songs.scan_order IS NOT excluded.scan_order' : '';
  const params: (string | number | null)[] = [];
  async function flush() {
    if (!params.length) return;
    const marks = Array(params.length / cols.length).fill(placeholders).join(',');
    await handle.runAsync(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${marks}
      ON CONFLICT(id) DO UPDATE SET ${update} WHERE ${table}.data IS NOT excluded.data${changed}`, params);
    params.length = 0;
  }
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const retained = songs && before.get(it.id) === ranks[i] && !needsBackfill.has(it.id) && reused?.get(it.id) === it;
    before.delete(it.id);
    if (retained) continue;
    params.push(it.id, ...spec.of(it as never), JSON.stringify(it));
    if (songs) params.push(ranks[i]);
    if (params.length >= cols.length * PER_INSERT) await flush();
  }
  await flush();
  await removeMissing(handle, table, 'id', [...before.keys()]);
}

/**
 * Publish only the rows changed by a completed scan.
 *
 * In one transaction: a scan that is interrupted half way through leaves the
 * previous catalog rather than half of two.
 */
export async function saveCatalog<A extends { id: string }, R extends { id: string }>(
  dir: string,
  name: string,
  catalog: StoredCatalog<A, R>,
  current: () => boolean = () => true,
  reused?: ReadonlyMap<string, Song>,
): Promise<void> {
  const handle = await db(dir, name);
  await writeCatalog(handle, () => timed('local catalog write', () =>
    handle.withExclusiveTransactionAsync(async (transaction) => {
      if (!current()) throw new Error('Local music source changed');
      await syncRows(transaction, 'songs', catalog.songs, reused);
      await transaction.runAsync('DELETE FROM local_relinks WHERE EXISTS (SELECT 1 FROM songs WHERE id=old_id) OR NOT EXISTS (SELECT 1 FROM songs WHERE id=target)');
      if (reused) for (const move of planLocalRenames(reused, catalog.songs)) {
        await transaction.runAsync('INSERT OR REPLACE INTO local_relinks(old_id,target,stamp) VALUES(?,?,?)',
          [move.from, move.target, move.stamp]);
      }
      await syncRows(transaction, 'albums', catalog.albums);
      await syncRows(transaction, 'artists', catalog.artists);
      await writeFolderPaths(transaction, catalog.songs.flatMap((song) => song.localUri
        ? [{ path: dirOf(pathOfUri(song.localUri)), albumId: song.albumId }] : []), true);
      await transaction.runAsync('INSERT OR IGNORE INTO local_folder_index(version) VALUES(1)');
      await transaction.runAsync('DELETE FROM local_scan_resume');
      if (!current()) throw new Error('Local music source changed');
    }),
  ));
}

async function writeFolderPaths(handle: SQLite.SQLiteDatabase, locations: readonly { path: string; albumId?: string }[], complete = false) {
  const paths = new Map<string, string | undefined>();
  for (const { path, albumId } of locations) {
    paths.set(path, paths.get(path) ?? albumId);
    for (let folder = path; folder;) {
      folder = dirOf(folder);
      if (paths.has(folder)) break;
      paths.set(folder, undefined);
    }
  }
  if (complete) {
    const oldPaths = await handle.getAllAsync<{ path: string; album_id: string | null }>('SELECT path, album_id FROM local_folders');
    const removed: string[] = [];
    for (const row of oldPaths) {
      if (!paths.has(row.path)) removed.push(row.path);
      else if ((paths.get(row.path) ?? null) === row.album_id) paths.delete(row.path);
    }
    await removeMissing(handle, 'local_folders', 'path', removed);
  }
  const entries = Array.from(paths);
  for (let i = 0; i < entries.length; i += PER_INSERT) {
    const part = entries.slice(i, i + PER_INSERT);
    await handle.runAsync(`INSERT INTO local_folders(path, parent, name, name_key, album_id)
      VALUES ${part.map(() => '(?,?,?,?,?)').join(',')}
      ON CONFLICT(path) DO UPDATE SET album_id = ${complete ? 'excluded.album_id' : 'COALESCE(local_folders.album_id, excluded.album_id)'}`,
    part.flatMap(([path, albumId]) => {
      const name = baseOf(path);
      // Preserve numeric order like "Disc 2" before "Disc 10" across SQL pages.
      const nameKey = (norm(name) ?? '').replace(/\d+/g, (digits) => {
        const significant = digits.replace(/^0+(?=\d)/, '');
        return `0${String(significant.length).padStart(6, '0')}${significant}`;
      });
      return [path, path ? dirOf(path) : null, name, nameKey, albumId ?? null];
    }));
  }
}

const folderMigrations = new WeakMap<SQLite.SQLiteDatabase, Promise<void>>();

/** Upgrade pre-index catalogs using only a bounded page of paths at a time. */
async function withFolderIndex(src: Source): Promise<SQLite.SQLiteDatabase> {
  const handle = await db(src.dir, src.name);
  let migration = folderMigrations.get(handle);
  if (!migration) {
    migration = writeCatalog(handle, async () => {
      if (await handle.getFirstAsync('SELECT version FROM local_folder_index WHERE version = 1')) return;
      await handle.withExclusiveTransactionAsync(async (transaction) => {
        if (await transaction.getFirstAsync('SELECT version FROM local_folder_index WHERE version = 1')) return;
        let last = 0;
        for (;;) {
          const batch = await transaction.getAllAsync<{ rowid: number; uri: string | null; albumId: string | null }>(
            "SELECT rowid, json_extract(data, '$.localUri') AS uri, album_id AS albumId FROM songs WHERE rowid > ? ORDER BY rowid LIMIT 400",
            [last],
          );
          if (!batch.length) break;
          const locations = batch.flatMap((row) => row.uri
            ? [{ rowid: row.rowid, path: dirOf(pathOfUri(row.uri)), albumId: row.albumId ?? undefined }] : []);
          if (locations.length) {
            await transaction.runAsync(`WITH paths(song_row, path) AS
              (VALUES ${locations.map(() => '(?, ?)').join(',')})
              UPDATE songs SET folder_path = paths.path FROM paths WHERE songs.rowid = paths.song_row`,
            locations.flatMap(({ rowid, path }) => [rowid, path]));
            await writeFolderPaths(transaction, locations);
          }
          last = batch[batch.length - 1].rowid;
        }
        await transaction.runAsync('INSERT INTO local_folder_index(version) VALUES(1)');
      });
    });
    folderMigrations.set(handle, migration);
    void migration.catch(() => folderMigrations.delete(handle));
  }
  await migration;
  return handle;
}

export async function folderRoot(src: Source): Promise<string> {
  const handle = await withFolderIndex(src);
  let path = '';
  for (;;) {
    if (await handle.getFirstAsync('SELECT 1 FROM songs WHERE folder_path = ? LIMIT 1', [path])) return path;
    const children = await handle.getAllAsync<{ path: string }>(
      'SELECT path FROM local_folders WHERE parent = ? LIMIT 2', [path]);
    if (children.length !== 1) return path;
    path = children[0].path;
  }
}

const FOLDER_SONG_ORDER = 'COALESCE(disc, 1), track IS NULL, track, title COLLATE NOCASE, id';

export async function folderSongs(src: Source, path: string, limit = -1, offset = 0): Promise<Song[]> {
  const handle = await withFolderIndex(src);
  return parsed<Song>(await handle.getAllAsync<{ data: string }>(
    `SELECT data FROM songs WHERE folder_path = ? ORDER BY ${FOLDER_SONG_ORDER} LIMIT ? OFFSET ?`,
    [path, limit, offset],
  ));
}

export async function folderDescendantSongs(src: Source, path: string, limit: number, offset: number): Promise<Song[]> {
  const handle = await withFolderIndex(src);
  return parsed<Song>(await handle.getAllAsync<{ data: string }>(
    `WITH RECURSIVE descendants(path) AS (
      SELECT ? UNION ALL SELECT folder.path FROM local_folders folder JOIN descendants ON folder.parent = descendants.path
    ) SELECT songs.data FROM descendants JOIN songs ON songs.folder_path = descendants.path
    ORDER BY songs.folder_path, ${FOLDER_SONG_ORDER} LIMIT ? OFFSET ?`, [path, limit, offset],
  ));
}

export async function localFolderPage(src: Source, path: string, offset: number, limit: number) {
  const handle = await withFolderIndex(src);
  const childCount = (await handle.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM local_folders WHERE parent = ?', [path]))?.n ?? 0;
  const children = offset < childCount ? await handle.getAllAsync<{ id: string; name: string; coverArt: string | null }>(
    `SELECT path AS id, name, album_id AS coverArt FROM local_folders
      WHERE parent = ? ORDER BY name_key, path LIMIT ? OFFSET ?`,
    [path, limit, offset],
  ) : [];
  const space = limit + 1 - children.length;
  const extraChild = offset + children.length < childCount;
  const songs = extraChild ? [] : await folderSongs(src, path, space, Math.max(0, offset - childCount));
  return {
    dirs: children.map((child) => ({ ...child, coverArt: child.coverArt ?? undefined })),
    songs: songs.slice(0, limit - children.length),
    nextOffset: extraChild || songs.length === space ? offset + limit : undefined,
  };
}

// ── Asking the database instead of the catalog ──────────────────────────────
// What follows is the local profile's half of what `downloadsDb` does for a
// server's downloads: answering a screen's question with the rows it shows,
// rather than with the library in memory. The two catalogs are kept apart on
// purpose — a folder of files on the phone and a server's downloads are
// different things, and their tables say different things about a song — so
// these queries are their own and touch nothing over there.

function parsed<T>(rows: { data: string }[]): T[] {
  return rows.map((r) => JSON.parse(r.data) as T);
}

/**
 * Every album and artist, as the cover index wants them: the id and the object
 * it can take a `coverUri` out of.
 *
 * The one query that does read a whole table, and on purpose. Which cover a
 * song shows is answered from an index in memory, without a round trip, from
 * wherever a song turns up — a queue restored at start, a playlist, the
 * notification — and there is no query behind those. It is the albums and the
 * artists, though, never the songs: a library of fifteen thousand tracks is a
 * thousand records, and that is the whole difference.
 */
export async function coverRows<T>(src: Source, table: 'albums' | 'artists'): Promise<T[]> {
  const handle = await db(src.dir, src.name);
  const rows = await timed('local cover index', () =>
    handle.getAllAsync<{ data: string }>(`SELECT data FROM ${table}`),
  );
  return parsed<T>(rows);
}

/** Has this source ever been scanned? The one question asked before deciding
 *  whether a scan has to happen at all, so it reads a single row. */
export async function hasSongs(src: Source): Promise<boolean> {
  const handle = await db(src.dir, src.name);
  const row = await handle.getFirstAsync<{ id: string }>('SELECT id FROM songs LIMIT 1');
  return !!row;
}

/** Every song's id and the date its file carried, which is all it takes to
 *  tell whether the files on the phone are still the ones that were scanned. */
export async function songStamps(src: Source, includeUri = false): Promise<Map<string, FileStamp>> {
  const handle = await db(src.dir, src.name);
  const result = new Map<string, FileStamp>();
  let last = 0;
  for (;;) {
    const batch = await handle.getAllAsync<{ id: string; rowid: number; added_at: number | null; file_bytes: number | null; uri?: string }>(
      `SELECT rowid, id, added_at, file_bytes ${includeUri ? ", json_extract(data, '$.localUri') AS uri" : ''}
        FROM songs WHERE rowid > ? ORDER BY rowid LIMIT 1000`, [last]);
    for (const row of batch) result.set(row.id, {
      addedAt: row.added_at ?? 0, localFileBytes: row.file_bytes ?? undefined, localUri: row.uri,
    });
    if (batch.length < 1000) return result;
    last = batch[batch.length - 1].rowid;
  }
}

/** Where every song's file is, without the songs themselves. */
export async function songUris(
  src: Source,
): Promise<{ id: string; uri: string; albumId?: string }[]> {
  const handle = await db(src.dir, src.name);
  const rows = await handle.getAllAsync<{ id: string; uri: string | null; album_id: string | null }>(
    "SELECT id, album_id, json_extract(data, '$.localUri') AS uri FROM songs",
  );
  return rows.flatMap((r) => (r.uri ? [{ id: r.id, uri: r.uri, albumId: r.album_id ?? undefined }] : []));
}

/** Existing catalogs only need a second pass for ambiguous or incomplete tags. */
export async function songsForTagUpgrade(src: Source): Promise<Set<string>> {
  const handle = await db(src.dir, src.name);
  const rows = await handle.getAllAsync<{ id: string }>(
    `SELECT id FROM songs WHERE
      (COALESCE(artist, '') = '' AND json_extract(data, '$.localUri') LIKE '%.mp3')
      OR (disc IS NULL AND album_id IN (
        SELECT album_id FROM songs WHERE track IS NOT NULL GROUP BY album_id, track HAVING COUNT(*) > 1
      ))`,
  );
  return new Set(rows.map((row) => row.id));
}

/** How many songs a catalog holds. */
export async function songCount(src: Source): Promise<number> {
  const handle = await db(src.dir, src.name);
  const row = await handle.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM songs');
  return row?.n ?? 0;
}

const ALBUM_ORDER = {
  name: 'name COLLATE NOCASE ASC',
  artist: 'artist COLLATE NOCASE ASC, name COLLATE NOCASE ASC',
  // The date the file carries, and the year for the ones that have none: a
  // folder of music copied in one go shares a date to the second.
  newest: 'added_at DESC, year DESC',
  // NULLs sort last under DESC in SQLite, which is where an album with no year
  // belongs: last, not leading the list of what just came out.
  year: 'year DESC, name COLLATE NOCASE ASC',
  random: 'RANDOM()',
} as const;

export type AlbumOrder = keyof typeof ALBUM_ORDER;

export async function albumsPage<A>(
  src: Source,
  order: AlbumOrder,
  limit: number,
  offset: number,
): Promise<A[]> {
  const handle = await db(src.dir, src.name);
  const rows = await timed('local albums page', () =>
    handle.getAllAsync<{ data: string }>(
      `SELECT data FROM albums ORDER BY ${ALBUM_ORDER[order]} LIMIT ? OFFSET ?`,
      [limit, offset],
    ),
  );
  return parsed<A>(rows);
}

export async function albumById<A>(src: Source, id: string): Promise<A | null> {
  const handle = await db(src.dir, src.name);
  const row = await handle.getFirstAsync<{ data: string }>(
    'SELECT data FROM albums WHERE id = ?',
    [id],
  );
  return row ? (JSON.parse(row.data) as A) : null;
}

/** One album's songs, in the order they are meant to be played: disc first,
 *  then track, and whatever carries neither by title at the end. */
export async function albumSongs(src: Source, albumId: string): Promise<Song[]> {
  const handle = await db(src.dir, src.name);
  const rows = await timed('local album songs', () =>
    handle.getAllAsync<{ data: string }>(
      `SELECT data FROM songs WHERE album_id = ?
        ORDER BY COALESCE(disc, 1), track IS NULL, track, title COLLATE NOCASE, id`,
      [albumId],
    ),
  );
  return parsed<Song>(rows);
}

export async function allArtists<R>(src: Source): Promise<R[]> {
  const handle = await db(src.dir, src.name);
  const rows = await timed('local artists', () =>
    handle.getAllAsync<{ data: string }>('SELECT data FROM artists ORDER BY name COLLATE NOCASE'),
  );
  return parsed<R>(rows);
}

export async function artistById<R>(src: Source, id: string): Promise<R | null> {
  const handle = await db(src.dir, src.name);
  const row = await handle.getFirstAsync<{ data: string }>(
    'SELECT data FROM artists WHERE id = ?',
    [id],
  );
  return row ? (JSON.parse(row.data) as R) : null;
}

/** The albums filed under an artist, newest first, which is how a discography
 *  is read. */
export async function artistAlbums<A>(src: Source, artistKey: string): Promise<A[]> {
  const handle = await db(src.dir, src.name);
  const rows = await handle.getAllAsync<{ data: string }>(
    `SELECT data FROM albums WHERE artist_key = ? ORDER BY year DESC, name COLLATE NOCASE`,
    [artistKey],
  );
  return parsed<A>(rows);
}

const SONG_ORDER = {
  title: 'title COLLATE NOCASE ASC, COALESCE(scan_order, rowid)',
  newest: 'added_at DESC, COALESCE(scan_order, rowid)',
  random: 'RANDOM()',
  // What the scan wrote, which is the library's own order.
  server: 'COALESCE(scan_order, rowid)',
} as const;

export type SongOrder = keyof typeof SONG_ORDER;

export async function songsPage(
  src: Source,
  order: SongOrder,
  limit: number,
  offset: number,
): Promise<Song[]> {
  const handle = await db(src.dir, src.name);
  const rows = await timed('local songs page', () =>
    handle.getAllAsync<{ data: string }>(
      `SELECT data FROM songs ORDER BY ${SONG_ORDER[order]} LIMIT ? OFFSET ?`,
      [limit, offset],
    ),
  );
  return parsed<Song>(rows);
}

/** An artist's songs, by the name the tag carries rather than by id: this is
 *  what "top songs" is asked with. */
export async function songsByArtist(src: Source, artist: string, limit: number): Promise<Song[]> {
  const handle = await db(src.dir, src.name);
  const rows = await handle.getAllAsync<{ data: string }>(
    'SELECT data FROM songs WHERE artist = ? ORDER BY COALESCE(scan_order, rowid) LIMIT ?',
    [artist, limit],
  );
  return parsed<Song>(rows);
}

/** The albums an artist's songs sit on, for the records they only guest on. */
export async function albumIdsOfArtist(src: Source, artistKey: string): Promise<string[]> {
  const handle = await db(src.dir, src.name);
  const rows = await handle.getAllAsync<{ album_id: string | null }>(
    'SELECT DISTINCT album_id FROM songs WHERE artist_key = ?',
    [artistKey],
  );
  return rows.map((r) => r.album_id).filter((id): id is string => !!id);
}

/** How many parameters go into one `IN (...)`, well under SQLite's own limit. */
const PARAM_CHUNK = 400;

async function byIds<T>(src: Source, table: string, ids: string[]): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  if (ids.length === 0) return out;
  const handle = await db(src.dir, src.name);
  for (let i = 0; i < ids.length; i += PARAM_CHUNK) {
    const part = ids.slice(i, i + PARAM_CHUNK);
    const rows = await handle.getAllAsync<{ id: string; data: string }>(
      `SELECT id, data FROM ${table} WHERE id IN (${part.map(() => '?').join(',')})`,
      part,
    );
    for (const r of rows) out.set(r.id, JSON.parse(r.data) as T);
  }
  return out;
}

/** Rows by id, as a map: the caller has the order it wants them in (a
 *  playlist's, the history's, the favourites') and SQL has none. */
export async function songsByIds(src: Source, ids: string[]): Promise<Map<string, Song>> {
  const out = await byIds<Song>(src, 'songs', ids);
  // An old playlist or favorite may reference the same document under a
  // different tree. Keep its saved ID but never use a URI from a revoked tree.
  const missing = ids.filter(id => !out.has(id) && id.startsWith('local:content://'));
  if (!missing.length) return out;
  const handle = await db(src.dir, src.name);
  for (let i = 0; i < missing.length; i += PARAM_CHUNK) {
    const part = missing.slice(i, i + PARAM_CHUNK);
    const found = await handle.getAllAsync<{ document_key: string; data: string }>(
      `SELECT document_key, data FROM songs WHERE document_key IN (${part.map(() => '?').join(',')})`,
      part.map(localDocumentKey));
    const matches = new Map(found.map(row => [row.document_key, row.data]));
    for (const id of part) {
      const data = matches.get(localDocumentKey(id));
      if (data) out.set(id, { ...JSON.parse(data), id });
    }
  }
  return out;
}

export function albumsByIds<A>(src: Source, ids: string[]): Promise<Map<string, A>> {
  return byIds<A>(src, 'albums', ids);
}

export function artistsByIds<R>(src: Source, ids: string[]): Promise<Map<string, R>> {
  return byIds<R>(src, 'artists', ids);
}

/**
 * The songs whose title or artist contains the text, folded.
 *
 * `LIMIT` is deliberately generous: what comes back is ranked afterwards (a
 * name that starts with the query beats one that merely contains it), and a
 * tight limit here would decide the ranking by whatever the alphabet put first.
 */
export async function searchSongs(src: Source, text: string, limit: number): Promise<Song[]> {
  const handle = await db(src.dir, src.name);
  const like = `%${norm(text)}%`;
  const rows = await timed('local search songs', () =>
    handle.getAllAsync<{ data: string }>(
      `SELECT data FROM songs WHERE title_norm LIKE ? OR artist_norm LIKE ?
        ORDER BY title COLLATE NOCASE LIMIT ?`,
      [like, like, limit],
    ),
  );
  return parsed<Song>(rows);
}

export async function searchAlbums<A>(src: Source, text: string, limit: number): Promise<A[]> {
  const handle = await db(src.dir, src.name);
  const like = `%${norm(text)}%`;
  const rows = await timed('local search albums', () =>
    handle.getAllAsync<{ data: string }>(
      `SELECT data FROM albums WHERE name_norm LIKE ? OR artist_norm LIKE ?
        ORDER BY name COLLATE NOCASE LIMIT ?`,
      [like, like, limit],
    ),
  );
  return parsed<A>(rows);
}

export async function searchArtists<R>(src: Source, text: string, limit: number): Promise<R[]> {
  const handle = await db(src.dir, src.name);
  const like = `%${norm(text)}%`;
  const rows = await handle.getAllAsync<{ data: string }>(
    `SELECT data FROM artists WHERE name_norm LIKE ? ORDER BY name COLLATE NOCASE LIMIT ?`,
    [like, limit],
  );
  return parsed<R>(rows);
}

/** The albums holding a song whose title matches, for the search's last tier. */
export async function albumIdsOfMatchingSongs(
  src: Source,
  text: string,
  limit: number,
): Promise<{ albumIds: string[]; artistKeys: string[] }> {
  const handle = await db(src.dir, src.name);
  const like = `%${norm(text)}%`;
  const rows = await handle.getAllAsync<{ album_id: string | null; artist_key: string | null }>(
    `SELECT DISTINCT album_id, artist_key FROM songs WHERE title_norm LIKE ? LIMIT ?`,
    [like, limit],
  );
  return {
    albumIds: rows.map((r) => r.album_id).filter((id): id is string => !!id),
    artistKeys: rows.map((r) => r.artist_key).filter((k): k is string => !!k),
  };
}


/** Persist the intent with the scan so a crash between catalog and personal
 * writes is recoverable. The old ID must remain absent at replay time. */
export async function pendingLocalRelinks(src: Source) {
  const handle = await db(src.dir, src.name);
  const rows = await handle.getAllAsync<{ old_id: string; target: string; data: string; stamp: string }>(
    'SELECT r.*,s.data FROM local_relinks r JOIN songs s ON s.id=r.target WHERE NOT EXISTS (SELECT 1 FROM songs WHERE id=r.old_id)');
  return rows.flatMap(row => {
    const song: Song = JSON.parse(row.data);
    return song.id === row.target && localRecordingStamp(song) === row.stamp ? [{ from: row.old_id, song, stamp: row.stamp }] : [];
  });
}

export async function finishLocalRelinks(src: Source, moves: Awaited<ReturnType<typeof pendingLocalRelinks>>, current: () => boolean) {
  const handle = await db(src.dir, src.name);
  await writeCatalog(handle, () => handle.withExclusiveTransactionAsync(async tx => {
    for (const move of moves) {
      if (!current()) throw new Error('Local music source changed');
      await tx.runAsync('DELETE FROM local_relinks WHERE old_id=? AND target=? AND stamp=?', [move.from, move.song.id, move.stamp]);
    }
  }));
}
