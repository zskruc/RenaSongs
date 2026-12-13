import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import {
  createOpenListClient, normalizeOpenListAddress, normalizeOpenListPath, OpenListError, type OpenListEntry,
} from '@/api/openList';
import type { Song } from '@/api/subsonic';
import { deleteItem, getItem, setItemStrict } from './storage';

export type { OpenListEntry } from '@/api/openList';

export interface OpenListSource {
  id: string;
  name: string;
  baseUrl: string;
  root: string;
  username?: string;
}

export type OpenListSourceDraft = Omit<OpenListSource, 'id'> & { password?: string };

const DATABASE = 'resonus-openlist.db';
const MAX_TRACKS = 250_000;
const MAX_DIRECTORIES = 50_000;
const MAX_ITEMS = 1_000_000;
const AUDIO_SUFFIXES = new Set(['aac', 'ac3', 'aif', 'aiff', 'alac', 'amr', 'ape', 'dff', 'dsf', 'flac', 'm4a', 'm4b',
  'mka', 'mp2', 'mp3', 'oga', 'ogg', 'opus', 'wav', 'wave', 'wma', 'wv']);

let database: Promise<SQLite.SQLiteDatabase> | undefined;
let pendingWrite: Promise<unknown> = Promise.resolve();
const clients = new Map<string, ReturnType<typeof createOpenListClient>>();
const scans = new Map<string, { controller: AbortController; work: Promise<number> }>();
const profileEpoch = new Map<string, number>();

function db() {
  if (!database) {
    database = (async () => {
      const handle = await SQLite.openDatabaseAsync(DATABASE);
      await handle.execAsync(`PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS openlist_sources (
          owner TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,baseUrl TEXT NOT NULL,root TEXT NOT NULL,username TEXT,generation TEXT,
          PRIMARY KEY(owner,id)
        );
        CREATE TABLE IF NOT EXISTS openlist_tracks (
          owner TEXT NOT NULL,source TEXT NOT NULL,generation TEXT NOT NULL,path TEXT NOT NULL,name TEXT NOT NULL,folded TEXT NOT NULL,
          PRIMARY KEY(owner,source,generation,path)
        );`);
      return handle;
    })();
    void database.catch(() => { database = undefined; });
  }
  return database;
}

function write<T>(operation: () => Promise<T>): Promise<T> {
  const next = pendingWrite.catch(() => {}).then(operation);
  pendingWrite = next;
  return next;
}

const ownerKey = (scope: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, scope);
const sourceKey = (owner: string, id: string) => `${owner}.${id}`;
const credentialKey = (owner: string, id: string) => `resonus.openlist.${sourceKey(owner, id)}`;
const SOURCE_COLUMNS = 'id,name,baseUrl,root,username';

function publicSource(source: OpenListSource): OpenListSource {
  const { id, name, baseUrl, root, username } = source;
  return { id, name, baseUrl, root, username: username ?? undefined };
}

async function findSource(owner: string, id: string): Promise<OpenListSource> {
  const row = await (await db()).getFirstAsync<OpenListSource>(
    `SELECT ${SOURCE_COLUMNS} FROM openlist_sources WHERE owner=? AND id=?`, [owner, id],
  );
  if (!row) throw new OpenListError('OpenList source is unavailable');
  return publicSource(row);
}

async function sourceClient(owner: string, source: OpenListSource) {
  const key = sourceKey(owner, source.id);
  const existing = clients.get(key);
  if (existing) return existing;
  const password = source.username === undefined ? undefined : await getItem(credentialKey(owner, source.id));
  if (password === null) throw new OpenListError('OpenList credentials are unavailable');
  await findSource(owner, source.id);
  const installed = clients.get(key);
  if (installed) return installed;
  const client = createOpenListClient(source.baseUrl, source.username, password);
  // Keep tokens in memory only. If many sources were visited, let the oldest
  // client sign in again the next time it is requested.
  if (clients.size >= 16) clients.delete(clients.keys().next().value!);
  clients.set(key, client);
  return client;
}

export async function listOpenListSources(scope: string): Promise<OpenListSource[]> {
  const owner = await ownerKey(scope);
  const rows = await (await db()).getAllAsync<OpenListSource>(
    `SELECT ${SOURCE_COLUMNS} FROM openlist_sources WHERE owner=? ORDER BY name COLLATE NOCASE,id`, owner,
  );
  return rows.map(publicSource);
}

export async function saveOpenListSource(scope: string, draft: OpenListSourceDraft, signal?: AbortSignal): Promise<OpenListSource> {
  const owner = await ownerKey(scope), epoch = profileEpoch.get(owner) ?? 0;
  const name = draft.name.trim(), username = draft.username?.trim() || undefined;
  if (!name || name.length > 160) throw new OpenListError('Invalid OpenList source name');
  if (username && !draft.password) throw new OpenListError('Enter the OpenList password');
  if (!username && draft.password) throw new OpenListError('Enter the OpenList username');
  const source: OpenListSource = { id: randomUUID(), name, baseUrl: normalizeOpenListAddress(draft.baseUrl),
    root: normalizeOpenListPath(draft.root.trim() || '/'), username };
  const client = createOpenListClient(source.baseUrl, username, draft.password);
  const check = () => {
    if (signal?.aborted || (profileEpoch.get(owner) ?? 0) !== epoch) throw new OpenListError('OpenList request cancelled');
  };
  await client.list(source.root, 1, signal);
  return write(async () => {
    check();
    const handle = await db(), secret = credentialKey(owner, source.id);
    try {
      if (username) await setItemStrict(secret, draft.password!);
      check();
      await handle.runAsync(`INSERT INTO openlist_sources (owner,id,name,baseUrl,root,username) VALUES (?,?,?,?,?,?)`,
        [owner, source.id, name, source.baseUrl, source.root, username ?? null]);
    } catch (error) {
      if (username) await deleteItem(secret);
      throw error;
    }
    return source;
  });
}

async function removeSources(owner: string, ids: string[]) {
  const handle = await db();
  const secrets: { key: string; value: string }[] = [];
  try {
    for (const id of ids) {
      const key = credentialKey(owner, id), value = await getItem(key);
      if (value === null) continue;
      secrets.push({ key, value });
      await deleteItem(key);
      if (await getItem(key) !== null) throw new OpenListError('Could not remove OpenList credentials');
    }
    await handle.withExclusiveTransactionAsync(async (tx) => {
      const selected = JSON.stringify(ids);
      await tx.runAsync('DELETE FROM openlist_tracks WHERE owner=? AND source IN (SELECT value FROM json_each(?))', [owner, selected]);
      await tx.runAsync('DELETE FROM openlist_sources WHERE owner=? AND id IN (SELECT value FROM json_each(?))', [owner, selected]);
    });
  } catch (error) {
    await Promise.allSettled(secrets.map(({ key, value }) => setItemStrict(key, value)));
    throw error;
  }
  for (const id of ids) clients.delete(sourceKey(owner, id));
}

export async function removeOpenListSource(scope: string, id: string): Promise<void> {
  const owner = await ownerKey(scope);
  scans.get(sourceKey(owner, id))?.controller.abort();
  await write(async () => { await findSource(owner, id); await removeSources(owner, [id]); });
}

export async function clearOpenListProfile(scope: string): Promise<void> {
  const owner = await ownerKey(scope);
  profileEpoch.set(owner, (profileEpoch.get(owner) ?? 0) + 1);
  for (const [key, scan] of scans) if (key.startsWith(`${owner}.`)) scan.controller.abort();
  await write(async () => {
    const rows = await (await db()).getAllAsync<{ id: string }>('SELECT id FROM openlist_sources WHERE owner=?', owner);
    if (rows.length) await removeSources(owner, rows.map((row) => row.id));
  });
}

function insideRoot(root: string, path: string): string {
  const normalized = normalizeOpenListPath(path);
  if (root !== '/' && normalized !== root && !normalized.startsWith(`${root}/`)) throw new OpenListError('OpenList path is outside the selected folder');
  return normalized;
}

export async function listOpenListFolder(scope: string, id: string, path?: string, page = 1, signal?: AbortSignal) {
  const owner = await ownerKey(scope), source = await findSource(owner, id);
  const client = await sourceClient(owner, source);
  const result = await client.list(insideRoot(source.root, path ?? source.root), page, signal);
  await findSource(owner, id);
  return result;
}

const fileSuffix = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
export const isOpenListAudio = (entry: OpenListEntry): boolean => !entry.isDirectory && AUDIO_SUFFIXES.has(fileSuffix(entry.name));

export function openListSong(source: OpenListSource, entry: OpenListEntry): Song {
  const path = insideRoot(source.root, entry.path), url = `openlist:${source.id}:${encodeURIComponent(path)}`;
  return { id: url, url, title: entry.name.replace(/\.[^.]+$/, '') || entry.name, suffix: fileSuffix(entry.name), vod: true };
}

const OPENLIST_URL = /^openlist:([0-9a-f-]{36}):(.+)$/i;
export const isOpenListUrl = (url: unknown): url is string => typeof url === 'string' && url.startsWith('openlist:');

export async function resolveOpenListStream(scope: string, url: string, signal?: AbortSignal): Promise<string> {
  const parts = OPENLIST_URL.exec(url);
  if (!parts) throw new OpenListError('Invalid OpenList track');
  let path: string;
  try { path = decodeURIComponent(parts[2]); }
  catch { throw new OpenListError('Invalid OpenList track'); }
  const owner = await ownerKey(scope), source = await findSource(owner, parts[1]);
  if (!AUDIO_SUFFIXES.has(fileSuffix(path.split('/').at(-1) ?? ''))) throw new OpenListError('Invalid OpenList audio file');
  const client = await sourceClient(owner, source);
  const stream = await client.stream(insideRoot(source.root, path), signal);
  await findSource(owner, source.id);
  return stream;
}

const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
const like = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

export async function searchOpenListTracks(scope: string, query: string, limit = 100, sourceId?: string): Promise<Song[]> {
  const text = fold(query);
  if (!text || text.length > 256 || !Number.isSafeInteger(limit) || limit < 1) return [];
  const owner = await ownerKey(scope), handle = await db();
  const rows = await handle.getAllAsync<OpenListSource & { path: string; fileName: string }>(`
    SELECT s.id,s.name,s.baseUrl,s.root,t.path,t.name AS fileName FROM openlist_sources AS s
    JOIN openlist_tracks AS t ON t.owner=s.owner AND t.source=s.id AND t.generation=s.generation
    WHERE s.owner=? AND (? IS NULL OR s.id=?) AND t.folded LIKE ? ESCAPE '\\'
    ORDER BY t.name COLLATE NOCASE,t.path,t.source LIMIT ?`, [owner, sourceId ?? null, sourceId ?? null, like(text), Math.min(limit, 300)]);
  return rows.map((row) => openListSong(row, { path: row.path, name: row.fileName, isDirectory: false }));
}

export async function scanOpenListSource(scope: string, id: string, signal?: AbortSignal, progress?: (count: number) => void): Promise<number> {
  const owner = await ownerKey(scope), key = sourceKey(owner, id);
  const previous = scans.get(key), controller = new AbortController(), generation = randomUUID();
  const abort = () => controller.abort();
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  previous?.controller.abort();
  const current = () => {
    if (controller.signal.aborted || scans.get(key)?.controller !== controller) throw new OpenListError('OpenList scan cancelled');
  };
  const work = (async () => {
    await previous?.work.catch(() => {});
    current();
    const source = await findSource(owner, id), client = await sourceClient(owner, source), handle = await db();
    try {
      await write(async () => {
        current();
        await handle.runAsync(`DELETE FROM openlist_tracks WHERE owner=? AND source=? AND generation<>COALESCE(
          (SELECT generation FROM openlist_sources WHERE owner=? AND id=?),'')`, [owner, id, owner, id]);
      });
      let count = 0, total = 0, directories = 0;
      const next = [source.root];
      while (next.length) {
        const path = next.pop()!;
        if (++directories > MAX_DIRECTORIES) throw new OpenListError('OpenList directory is too large');
        const seen = new Set<string>();
        let expected: number | undefined;
        for (let page = 1; ; page++) {
          current();
          const contents = await client.list(path, page, controller.signal);
          current();
          if (expected !== undefined && expected !== contents.total) throw new OpenListError('OpenList directory changed during indexing');
          expected = contents.total;
          const tracks: { path: string; name: string; folded: string }[] = [];
          for (const entry of contents.items) {
            if (seen.has(entry.path)) throw new OpenListError('OpenList repeated a directory entry');
            seen.add(entry.path);
            if (++total > MAX_ITEMS) throw new OpenListError('OpenList directory is too large');
            if (entry.isDirectory) next.push(entry.path);
            else if (isOpenListAudio(entry)) tracks.push({ path: entry.path, name: entry.name, folded: fold(entry.path) });
          }
          count += tracks.length;
          if (count > MAX_TRACKS || next.length > MAX_DIRECTORIES) throw new OpenListError('OpenList directory is too large');
          for (let start = 0; start < tracks.length; start += 100) {
            await write(async () => {
              current();
              await handle.runAsync(`INSERT INTO openlist_tracks (owner,source,generation,path,name,folded)
                SELECT ?,?,?,json_extract(value,'$.path'),json_extract(value,'$.name'),json_extract(value,'$.folded') FROM json_each(?)`,
              [owner, id, generation, JSON.stringify(tracks.slice(start, start + 100))]);
            });
            progress?.(Math.max(0, count - tracks.length + Math.min(start + 100, tracks.length)));
          }
          if (!contents.hasMore) {
            if (seen.size !== expected) throw new OpenListError('Incomplete OpenList directory listing');
            break;
          }
        }
      }
      await write(async () => {
        current();
        await handle.withExclusiveTransactionAsync(async (tx) => {
          current();
          const updated = await tx.runAsync('UPDATE openlist_sources SET generation=? WHERE owner=? AND id=?', [generation, owner, id]);
          if (updated.changes !== 1) throw new OpenListError('OpenList source is unavailable');
          await tx.runAsync('DELETE FROM openlist_tracks WHERE owner=? AND source=? AND generation<>?', [owner, id, generation]);
          current();
        });
      });
      return count;
    } catch (error) {
      await write(() => handle.runAsync(`DELETE FROM openlist_tracks WHERE owner=? AND source=? AND generation=?
        AND generation<>COALESCE((SELECT generation FROM openlist_sources WHERE owner=? AND id=?),'')`, [owner, id, generation, owner, id])).catch(() => {});
      throw error;
    }
  })();
  scans.set(key, { controller, work });
  try { return await work; }
  finally {
    signal?.removeEventListener('abort', abort);
    if (scans.get(key)?.controller === controller) scans.delete(key);
  }
}
