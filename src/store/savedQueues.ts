import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import { create } from 'zustand';
import { LISTENING_SPACES, savedListeningSong, validateListeningTools, type ListeningSession } from '@/lib/listeningTools';
import { readSavedQueueContext, SAVED_QUEUE_LIMIT, type SavedQueueEntry, type SavedQueueSession, type SavedQueueSnapshot } from '@/lib/savedQueue';
import { profileScopeId, useAuthStore } from './auth';

export function savedQueueScope(): string | null {
  const { auth, offline, offlineSource } = useAuthStore.getState();
  if (!auth && !offline) return null;
  const source = auth ? undefined : offlineSource;
  return JSON.stringify([profileScopeId(), source?.mode, source?.mode === 'folder' ? [...source.uris].sort() : null]);
}

interface Row {
  id: string; title: string | null; saved_at: number; song_count: number; current_song: string; position: number;
}

let sequence = 0;
let db: Promise<SQLite.SQLiteDatabase> | undefined;
let writes: Promise<unknown> = Promise.resolve();
const scopeDigests = new Map<string, Promise<string>>();
function storageScope(scope: string): Promise<string> {
  let digest = scopeDigests.get(scope);
  if (!digest) {
    digest = Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope);
    if (scopeDigests.size >= 8) scopeDigests.delete(scopeDigests.keys().next().value!);
    scopeDigests.set(scope, digest);
    void digest.catch(() => { if (scopeDigests.get(scope) === digest) scopeDigests.delete(scope); });
  }
  return digest;
}
function database() {
  return db ??= (async () => {
    const value = await SQLite.openDatabaseAsync('saved-queues.db');
    await value.execAsync(`CREATE TABLE IF NOT EXISTS saved_queues (
      scope TEXT NOT NULL, id TEXT NOT NULL, group_key TEXT NOT NULL, title TEXT,
      saved_at INTEGER NOT NULL, song_count INTEGER NOT NULL, current_song TEXT NOT NULL,
      position REAL NOT NULL, session TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, id)
    );`);
    return value;
  })().catch((error) => { db = undefined; throw error; });
}
function owner() {
  const scope = savedQueueScope(), epoch = sequence;
  return { scope, current: () => !!scope && savedQueueScope() === scope && epoch === sequence };
}
function serialize<T>(work: () => Promise<T>): Promise<T> {
  const task = writes.then(work);
  writes = task.catch(() => {});
  return task;
}
async function entriesFor(value: SQLite.SQLiteDatabase, scope: string): Promise<SavedQueueEntry[]> {
  const rows = await value.getAllAsync<Row>(`SELECT id,title,saved_at,song_count,current_song,position FROM saved_queues
    WHERE scope=? AND hidden=0 ORDER BY saved_at DESC,id DESC LIMIT ?`, scope, SAVED_QUEUE_LIMIT);
  return rows.flatMap((row) => {
    try {
      const currentSong = savedListeningSong(JSON.parse(row.current_song));
      return currentSong ? [{ id: row.id, name: row.title, savedAt: row.saved_at, songCount: row.song_count,
        positionSec: row.position, currentSong }] : [];
    } catch { return []; }
  });
}

interface SavedQueuesState {
  scope: string | null;
  entries: SavedQueueEntry[];
  load(): Promise<void>;
  remove(id: string): (() => void) | undefined;
}

export const useSavedQueues = create<SavedQueuesState>((set, get) => ({
  scope: null,
  entries: [],
  load: () => {
    const ticket = owner();
    return serialize(async () => {
      if (!ticket.scope || !ticket.current()) return;
      const [value, key] = await Promise.all([database(), storageScope(ticket.scope)]);
      if (!ticket.current()) return;
      const entries = await entriesFor(value, key);
      if (ticket.current()) set({ scope: ticket.scope, entries });
    });
  },
  remove: (id) => {
    const ticket = owner();
    if (!ticket.scope || ticket.scope !== get().scope || !get().entries.some((entry) => entry.id === id)) return;
    const update = (hidden: boolean) => serialize(async () => {
      if (!ticket.scope || !ticket.current()) return;
      const [value, key] = await Promise.all([database(), storageScope(ticket.scope)]);
      if (!ticket.current()) return;
      await value.runAsync('UPDATE saved_queues SET hidden=? WHERE scope=? AND id=?', hidden ? 1 : 0, key, id);
      const entries = await entriesFor(value, key);
      if (ticket.current()) set({ entries });
    }).catch(() => {});
    void update(true);
    return () => { void update(false); };
  },
}));

useAuthStore.subscribe(() => {
  const scope = savedQueueScope();
  if (scope === useSavedQueues.getState().scope) return;
  sequence++;
  useSavedQueues.setState({ scope, entries: [] });
});

export function writeSavedQueue(scope: string, id: string, group: string, snapshot: SavedQueueSnapshot, revive = false): Promise<boolean> {
  const ticket = owner();
  return serialize(async () => {
    if (ticket.scope !== scope || !ticket.current()) return false;
    const [value, key] = await Promise.all([database(), storageScope(scope)]);
    if (!ticket.current()) return false;
    const { session, songCount, currentSong } = snapshot;
    let saved = false;
    await value.withTransactionAsync(async () => {
      const result = await value.runAsync(`INSERT INTO saved_queues(scope,id,group_key,title,saved_at,song_count,current_song,position,session)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(scope,id) DO UPDATE SET title=excluded.title,saved_at=excluded.saved_at,
        song_count=excluded.song_count,current_song=excluded.current_song,position=excluded.position,session=excluded.session,hidden=0
        WHERE saved_queues.hidden=0 OR ?`, key, id, group, session.source ?? null, session.savedAt, songCount,
      JSON.stringify(currentSong), session.position, JSON.stringify(session), revive ? 1 : 0);
      saved = result.changes > 0;
      if (!saved) return;
      await value.runAsync('DELETE FROM saved_queues WHERE scope=? AND group_key=? AND id<>? AND hidden=0', key, group, id);
      await value.runAsync(`DELETE FROM saved_queues WHERE scope=? AND hidden=0 AND id NOT IN (
        SELECT id FROM saved_queues WHERE scope=? AND hidden=0 ORDER BY saved_at DESC,id DESC LIMIT ?)`, key, key, SAVED_QUEUE_LIMIT);
      // Keep recent deleted identities independently of the visible history.
      await value.runAsync(`DELETE FROM saved_queues WHERE scope=? AND hidden=1 AND id NOT IN (
        SELECT id FROM saved_queues WHERE scope=? AND hidden=1 ORDER BY saved_at DESC,id DESC LIMIT 20)`, key, key);
    });
    if (saved && ticket.current()) {
      const entries = await entriesFor(value, key);
      if (ticket.current()) useSavedQueues.setState({ scope, entries });
    }
    return saved && ticket.current();
  });
}

export function writeSavedQueuePosition(scope: string, id: string, positionSec: number): Promise<void> {
  const ticket = owner();
  return serialize(async () => {
    if (ticket.scope !== scope || !ticket.current()) return;
    const [value, key] = await Promise.all([database(), storageScope(scope)]);
    if (!ticket.current()) return;
    const saved = await value.runAsync('UPDATE saved_queues SET position=? WHERE scope=? AND id=? AND hidden=0', positionSec, key, id);
    if (saved.changes && ticket.current()) useSavedQueues.setState((state) => ({
      entries: state.entries.map((entry) => entry.id === id ? { ...entry, positionSec } : entry),
    }));
  });
}

export function readSavedQueue(id: string): Promise<SavedQueueSession | undefined> {
  const ticket = owner();
  return serialize(async () => {
    if (!ticket.scope || !ticket.current()) return;
    const [value, key] = await Promise.all([database(), storageScope(ticket.scope)]);
    if (!ticket.current()) return;
    const row = await value.getFirstAsync<{ session: string; position: number }>(
      'SELECT session,position FROM saved_queues WHERE scope=? AND id=? AND hidden=0', key, id);
    if (!row || !ticket.current() || row.session.length > 1_500_000) return;
    const raw = JSON.parse(row.session) as ListeningSession & Record<string, unknown>;
    if (!raw || !LISTENING_SPACES.includes(raw.space)) return;
    const session = validateListeningTools({ version: 1, sources: { queue: {
      sessions: { [raw.space]: { ...raw, position: row.position } }, links: [], chapters: {},
    } } }).sources.queue.sessions[raw.space];
    return session ? readSavedQueueContext(raw, session) : undefined;
  });
}

/** Removing a server profile also removes its private queue history. */
export function clearSavedQueuesProfile(profile: string): Promise<void> {
  const scope = JSON.stringify([profile, null, null]);
  if (savedQueueScope() === scope) {
    sequence++;
    useSavedQueues.setState({ entries: [] });
  }
  return serialize(async () => {
    const [value, key] = await Promise.all([database(), storageScope(scope)]);
    await value.runAsync('DELETE FROM saved_queues WHERE scope=?', key);
  });
}
