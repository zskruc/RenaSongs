import type { SQLiteDatabase } from 'expo-sqlite';
import type { Playlist, Song } from '@/api/subsonic';
import { utf8Bytes } from '../backupBytes';

// Keep the original snapshot readable by older builds. Index byte ranges of
// whole song records, not just song IDs: a repeated track may have different
// metadata at different positions, and other playlists can update songs.
export const PLAYLIST_INDEX_SQL = `
CREATE TABLE IF NOT EXISTS playlist_windows (
  id TEXT PRIMARY KEY NOT NULL, header TEXT NOT NULL, bounds TEXT NOT NULL, tracks INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS playlist_unreadable (id TEXT PRIMARY KEY NOT NULL);
CREATE TRIGGER IF NOT EXISTS playlist_window_remove AFTER DELETE ON entries WHEN old.kind='playlist'
BEGIN DELETE FROM playlist_windows WHERE id=old.id; DELETE FROM playlist_unreadable WHERE id=old.id; END;
CREATE TRIGGER IF NOT EXISTS playlist_window_update AFTER UPDATE OF data ON entries WHEN old.kind='playlist'
BEGIN DELETE FROM playlist_windows WHERE id=old.id; DELETE FROM playlist_unreadable WHERE id=old.id; END;
CREATE INDEX IF NOT EXISTS missing_playlist_ids ON entries(id) WHERE kind='playlist' AND song_ids IS NULL;
CREATE TABLE IF NOT EXISTS playlist_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS playlist_log_add AFTER INSERT ON entries WHEN new.kind='playlist'
BEGIN INSERT INTO playlist_changes(id) VALUES(new.id); END;
CREATE TRIGGER IF NOT EXISTS playlist_log_edit AFTER UPDATE OF song_ids,data ON entries WHEN new.kind='playlist'
BEGIN INSERT INTO playlist_changes(id) VALUES(new.id); END;
CREATE TRIGGER IF NOT EXISTS playlist_log_remove AFTER DELETE ON entries WHEN old.kind='playlist'
BEGIN INSERT INTO playlist_changes(id) VALUES(old.id); END;
CREATE TRIGGER IF NOT EXISTS playlist_log_limit AFTER INSERT ON playlist_changes
BEGIN DELETE FROM playlist_changes WHERE seq <= new.seq-512; END;
`;

/** A change and its invalidation commit (or roll back) together. The log
 * never holds tracklists. A lost cursor or long absence needs a full read. */
export type PlaylistIds = { map: Map<string, string[]>; sequence: number };
export async function collectPlaylistIds(db: SQLiteDatabase, previous?: PlaylistIds): Promise<PlaylistIds> {
  const head = await db.getFirstAsync<{ first: number | null; last: number | null }>(
    'SELECT min(seq) AS first, max(seq) AS last FROM playlist_changes');
  const sequence = head?.last ?? 0;
  const resume = previous && head?.first && previous.sequence >= head.first - 1
    && previous.sequence <= sequence ? previous : undefined;
  const out = new Map(resume?.map);
  let filter = '';
  const changed: string[] = [];
  if (resume) {
    const rows = await db.getAllAsync<{ id: string }>(
      'SELECT DISTINCT id FROM playlist_changes WHERE seq>? AND seq<=?', [resume.sequence, sequence]);
    if (!rows.length) return { map: out, sequence };
    for (const { id } of rows) { changed.push(id); out.delete(id); }
    filter = ' AND id IN (' + changed.map(() => '?').join(',') + ')';
  }
  const rows = await db.getAllAsync<{ id: string; ids: string | null }>(
    `SELECT id, COALESCE(song_ids,
      CASE WHEN json_valid(data) THEN CASE WHEN json_type(data,'$.songs')='array'
        AND json_extract(data,'$.playlist.id')=id THEN
        (SELECT json_group_array(CASE WHEN type='object' THEN json_extract(value, '$.id') END)
          FROM json_each(entries.data, '$.songs'))
      END
      END) AS ids FROM entries WHERE kind='playlist'` + filter, changed);
  for (const { id, ids } of rows) {
    let ordered = orderedIds(ids);
    if (!ordered) {
      const raw = await db.getFirstAsync<{ data: string }>(
        "SELECT data FROM entries WHERE kind='playlist' AND id=?", [id]);
      try {
        const detail = raw && JSON.parse(raw.data);
        if (detail?.playlist?.id === id && Array.isArray(detail.songs)) {
          ordered = orderedIds(JSON.stringify(detail.songs.map((song: Song) => song?.id)));
        }
      } catch { /* Corrupt detail stays unknown, not an empty playlist. */ }
    }
    if (ordered) out.set(id, ordered);
  }
  return { map: out, sequence };
}

type Window = [byteOffset: number, byteLength: number, start: number, end: number, count: number];
type Header = { header: string; bounds: string; tracks: number };
const GROUP_SIZE = 256;

/** Separate slices are assembled into the exact ordinary JSON object. The index
 * is small even for very long lists. No audio or second tracklist is stored. */
export function encodePlaylist(value: { playlist: Playlist; songs: Song[] }) {
  const { playlist, songs } = value;
  const header = JSON.stringify(playlist);
  const chunks = ['{"playlist":' + header + ',"songs":['];
  let offset = utf8Bytes(chunks[0]), start = chunks[0].length;
  const windows: Window[] = [];
  for (let i = 0; i < songs.length; i += GROUP_SIZE) {
    const group = songs.slice(i, i + GROUP_SIZE);
    const text = JSON.stringify(group).slice(1, -1), bytes = utf8Bytes(text);
    windows.push([offset + 1, bytes, start, start + text.length, group.length]);
    if (i) chunks.push(',');
    chunks.push(text);
    offset += bytes + 1;
    start += text.length + 1;
  }
  chunks.push(']}');
  return { data: chunks.join(''), header, bounds: JSON.stringify(windows), tracks: songs.length };
}

export async function writeWindows(db: SQLiteDatabase, id: string, record: Header) {
  await db.runAsync('INSERT OR REPLACE INTO playlist_windows(id,header,bounds,tracks) VALUES (?,?,?,?)',
    [id, record.header, record.bounds, record.tracks]);
}

export function orderedIds(json: string | null): string[] | undefined {
  if (!json) return;
  try {
    const ids: unknown = JSON.parse(json);
    if (Array.isArray(ids) && ids.every(id => typeof id === 'string' && id.length > 0)) return ids;
  } catch { /* Treat corrupt summaries as unknown, never as empty. */ }
}

export const hasPages = (songs: Song[]) => songs.length > GROUP_SIZE;

/** Complete snapshots only. No partial array can reach playback, sorting,
 * automatic downloads or the playlist recovery journal. Read small groups
 * across the bridge, yielding between pages. Very large snapshots switch to
 * a single transfer + bounded decoding to avoid repeated native blob scans. */
export async function readPlaylistPages(db: SQLiteDatabase, id: string, current: () => boolean) {
  const row = await db.getFirstAsync<Header>('SELECT header,bounds,tracks FROM playlist_windows WHERE id=?', [id]);
  if (!row || !current()) return;
  const playlist = JSON.parse(row.header) as Playlist;
  const windows = JSON.parse(row.bounds) as Window[];
  if (playlist.id !== id || !Array.isArray(windows) || !Number.isSafeInteger(row.tracks)
    || row.tracks <= GROUP_SIZE || windows.length !== Math.ceil(row.tracks / GROUP_SIZE)) return;
  const prefix = '{"playlist":' + row.header + ',"songs":[';
  let nextByte = utf8Bytes(prefix) + 1, nextChar = prefix.length;
  const songs: Song[] = [];
  const large = windows.length > 12;
  const full = large ? await db.getFirstAsync<{ data: string }>(
    "SELECT data FROM entries WHERE kind='playlist' AND id=?", [id]) : undefined;
  if (large && !full) return;
  for (const [offset, bytes, start, end, count] of windows) {
    if (!current()) return;
    if (offset !== nextByte || start !== nextChar || !Number.isSafeInteger(bytes) || bytes <= 0
      || !Number.isSafeInteger(end) || end <= start || count !== Math.min(GROUP_SIZE, row.tracks - songs.length)) return;
    const text = full ? full.data.slice(start, end) : (await db.getFirstAsync<{ part: string }>(
      "SELECT CAST(substr(CAST(data AS BLOB), ?, ?) AS TEXT) AS part FROM entries WHERE kind='playlist' AND id=?",
      [offset, bytes, id]))?.part;
    if (!text || text.length !== end - start || !current()) return;
    nextByte += bytes + 1;
    nextChar = end + 1;
    const group = JSON.parse('[' + text + ']') as Song[];
    if (group.length !== count || !group.every(song => typeof song?.id === 'string' && song.id)) return;
    songs.push(...group);
    if (full && songs.length < row.tracks) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (current() && songs.length === row.tracks) return { playlist, songs };
}
