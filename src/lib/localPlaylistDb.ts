/** Per-profile user data, kept with the other non-rebuildable local edits.
 * Catalog rescans, media-cache eviction and reauthorizing a folder do not
 * clear these tables. Only explicit account removal retires the database. */
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { mediaCacheDatabase } from './mediaCacheDb';

export const nativePlaylists = Platform.OS !== 'web';
export interface LocalPlaylistRec {
  id: string;
  name: string;
  comment?: string;
  songIds: string[];
  createdAt: number;
  coverUri?: string;
}
export interface ImportMark {
  uri: string;
  id: string;
  stamp: string;
  managed: boolean;
  /** Only incomplete imports need a second copy, including missing positions. */
  slots?: (string | null)[];
}
type Current = () => boolean;
const schema = `
CREATE TABLE IF NOT EXISTS personal_playlists (
  id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, comment TEXT, created_at INTEGER NOT NULL,
  cover_uri TEXT, track_count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS personal_tracks (
  playlist_id TEXT NOT NULL, pos INTEGER NOT NULL, song_id TEXT NOT NULL, PRIMARY KEY(playlist_id,pos)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS personal_song ON personal_tracks(song_id);
CREATE TABLE IF NOT EXISTS personal_m3u (
  uri TEXT PRIMARY KEY NOT NULL, list_id TEXT NOT NULL, stamp TEXT NOT NULL, managed INTEGER NOT NULL, slots TEXT);
CREATE TABLE IF NOT EXISTS personal_playlist_version (version INTEGER PRIMARY KEY);
`;
const ready = new WeakMap<object, Promise<void>>();
const check = (current: Current) => { if (!current()) throw new Error('Playlist profile changed'); };

async function put(db: SQLiteDatabase, item: LocalPlaylistRec, current: Current, old?: LocalPlaylistRec) {
  const { id, songIds } = item;
  check(current);
  await db.runAsync(`INSERT INTO personal_playlists(id,name,comment,created_at,cover_uri,track_count) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, comment=excluded.comment, created_at=excluded.created_at,
      cover_uri=excluded.cover_uri, track_count=excluded.track_count`,
    [id, item.name, item.comment ?? null, item.createdAt, item.coverUri ?? null, songIds.length]);
  if (old?.songIds === songIds) return;
  if (old && old.songIds.length > songIds.length) {
    await db.runAsync('DELETE FROM personal_tracks WHERE playlist_id=? AND pos>=?', [id, songIds.length]);
  }
  // Ordinal is part of the key. Two occurrences of the same recording are independent.
  let values: (string | number)[] = [];
  const flush = async () => {
    if (!values.length) return;
    check(current);
    await db.runAsync('INSERT INTO personal_tracks(playlist_id,pos,song_id) VALUES '
      + Array(values.length / 3).fill('(?,?,?)').join(',')
      + ' ON CONFLICT(playlist_id,pos) DO UPDATE SET song_id=excluded.song_id', values);
    values = [];
  };
  for (let i = 0; i < songIds.length; i++) {
    if (old?.songIds[i] === songIds[i]) continue;
    values.push(id, i, songIds[i]);
    if (values.length >= 750) await flush();
  }
  await flush();
}

/** Legacy values stay intact. The durable marker commits after a complete
 * round trip only. A failed read or open never falls back to another store. */
export async function playlistDatabase(profile: string, legacy: () => Promise<LocalPlaylistRec[]>, current: Current) {
  check(current);
  const db = await mediaCacheDatabase(profile);
  let init = ready.get(db);
  if (!init) {
    init = (async () => {
      await db.execAsync(schema);
      if (await db.getFirstAsync('SELECT 1 FROM personal_playlist_version WHERE version=1')) return;
      const lists = await legacy();
      check(current);
      if (new Set(lists.map(p => p.id)).size !== lists.length) throw new Error('Duplicate playlist ID');
      await db.withExclusiveTransactionAsync(async tx => {
        if (await tx.getFirstAsync('SELECT 1 FROM personal_playlist_version WHERE version=1')) return;
        if (await tx.getFirstAsync('SELECT 1 FROM personal_playlists UNION ALL SELECT 1 FROM personal_tracks LIMIT 1')) {
          throw new Error('Unverified previous playlist migration');
        }
        for (const list of lists) {
          if (!list.id || typeof list.name !== 'string' || !Number.isFinite(list.createdAt)) throw new Error('Invalid playlist index');
          await put(tx, list, current);
          const [copy] = await readLists(tx, list.id);
          if (!copy || copy.name !== list.name || copy.createdAt !== list.createdAt || copy.comment !== (list.comment ?? undefined)
            || copy.coverUri !== (list.coverUri ?? undefined) || copy.songIds.some((id, i) => id !== list.songIds[i])
            || copy.songIds.length !== list.songIds.length) throw new Error('Playlist migration verification failed');
        }
        check(current);
        await tx.runAsync('INSERT INTO personal_playlist_version(version) VALUES(1)');
        check(current);
      });
    })();
    ready.set(db, init);
    void init.catch(() => { if (ready.get(db) === init) ready.delete(db); });
  }
  await init; check(current);
  return db;
}

async function readLists(db: SQLiteDatabase, id?: string): Promise<LocalPlaylistRec[]> {
  const headers = await db.getAllAsync<{ id: string; name: string; comment: string | null; created_at: number;
    cover_uri: string | null; track_count: number }>('SELECT * FROM personal_playlists'
    + (id === undefined ? '' : ' WHERE id=?') + ' ORDER BY created_at DESC,rowid DESC', id === undefined ? [] : [id]);
  const lists = headers.map(row => ({ id: row.id, name: row.name, createdAt: row.created_at, songIds: [] as string[],
    ...(row.comment != null ? { comment: row.comment } : {}), ...(row.cover_uri != null ? { coverUri: row.cover_uri } : {}) }));
  if (!headers.length) return [];
  const lookup = new Map(lists.map(p => [p.id, p.songIds]));
  let last: [string, number] | undefined;
  for (;;) {
    const rows: { playlist_id: string; pos: number; song_id: string }[] = await db.getAllAsync(
      'SELECT playlist_id,pos,song_id FROM personal_tracks WHERE '
      + (id !== undefined ? 'playlist_id=? AND pos>?' : '(playlist_id,pos)>(?,?)')
      + ' ORDER BY playlist_id,pos LIMIT 500', last ?? [id ?? '', -1]);
    for (const row of rows) {
      const songs = lookup.get(row.playlist_id);
      if (!songs || songs.length !== row.pos) throw new Error('Incomplete playlist index');
      songs.push(row.song_id);
      last = [row.playlist_id, row.pos];
    }
    if (rows.length < 500) break;
  }
  if (headers.some((row, i) => lists[i].songIds.length !== row.track_count)) throw new Error('Incomplete playlist index');
  return lists;
}

export async function playlistRecords(db: SQLiteDatabase, current: Current, id?: string) {
  let records: LocalPlaylistRec[] = [];
  await db.withExclusiveTransactionAsync(async tx => { check(current); records = await readLists(tx, id); check(current); });
  return records;
}

export async function readImportMark(db: SQLiteDatabase, uri: string): Promise<ImportMark | undefined> {
  const row = await db.getFirstAsync<{ list_id: string; stamp: string; managed: number; slots: string | null }>(
    'SELECT * FROM personal_m3u WHERE uri=?', [uri]);
  if (!row) return;
  const slots = row.slots == null ? undefined : JSON.parse(row.slots);
  if (slots !== undefined && (!Array.isArray(slots) || slots.some(id => id !== null && typeof id !== 'string'))) throw new Error('Invalid M3U history');
  return { uri, id: row.list_id, stamp: row.stamp, managed: row.managed === 1, slots };
}

/** Before/after can be one playlist or a full snapshot for a bulk operation.
 * Manual membership edits and deletions detach an imported file permanently. */
export async function commitPlaylists(db: SQLiteDatabase, before: LocalPlaylistRec[], after: LocalPlaylistRec[],
  current: Current, mark?: ImportMark) {
  const prior = new Map(before.map(p => [p.id, p]));
  await db.withExclusiveTransactionAsync(async tx => {
    check(current);
    for (const item of after) {
      const old = prior.get(item.id);
      prior.delete(item.id);
      if (old === item) continue;
      await put(tx, item, current, old);
      if (!mark && old) await tx.runAsync(
        'UPDATE personal_m3u SET managed=0, slots=NULL WHERE list_id=?', [item.id]);
    }
    for (const id of prior.keys()) {
      check(current);
      await tx.runAsync('DELETE FROM personal_tracks WHERE playlist_id=?', [id]);
      await tx.runAsync('DELETE FROM personal_playlists WHERE id=?', [id]);
      await tx.runAsync('UPDATE personal_m3u SET managed=0,slots=NULL WHERE list_id=?', [id]);
    }
    if (mark) await tx.runAsync('INSERT OR REPLACE INTO personal_m3u(uri,list_id,stamp,managed,slots) VALUES(?,?,?,?,?)',
      [mark.uri, mark.id, mark.stamp, mark.managed ? 1 : 0, mark.slots ? JSON.stringify(mark.slots) : null]);
    check(current);
  });
}

/** Change only the affected rows. M3U holes and user-defined order survive. */
export async function relinkPlaylists(db: SQLiteDatabase, ids: ReadonlyMap<string, string>, current: Current) {
  await db.withExclusiveTransactionAsync(async tx => {
    for (const [from, to] of ids) {
      check(current);
      await tx.runAsync('UPDATE personal_tracks SET song_id=? WHERE song_id=?', [to, from]);
    }
    const marks = await tx.getAllAsync<{ uri: string }>('SELECT uri FROM personal_m3u WHERE managed=1 AND slots IS NOT NULL');
    for (const mark of marks) {
      const row = await readImportMark(tx, mark.uri);
      if (!row?.slots?.some(id => id && ids.has(id))) continue;
      const slots = row.slots.map(id => id ? (ids.get(id) ?? id) : null);
      await tx.runAsync('UPDATE personal_m3u SET slots=? WHERE uri=?', [JSON.stringify(slots), mark.uri]);
    }
    check(current);
  });
}

/** Adding a track to a very large playlist must not read its entire body. */
export async function appendPlaylistTrack(db: SQLiteDatabase, id: string, song: string, current: Current) {
  await db.withExclusiveTransactionAsync(async tx => {
    check(current);
    const list = await tx.getFirstAsync<{ track_count: number }>('SELECT track_count FROM personal_playlists WHERE id=?', [id]);
    if (!list) return;
    await tx.runAsync('INSERT INTO personal_tracks(playlist_id,pos,song_id) VALUES(?,?,?)', [id, list.track_count, song]);
    await tx.runAsync('UPDATE personal_playlists SET track_count=track_count+1 WHERE id=?', [id]);
    await tx.runAsync('UPDATE personal_m3u SET managed=0, slots=NULL WHERE list_id=?', [id]);
    check(current);
  });
}
