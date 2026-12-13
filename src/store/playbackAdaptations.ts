import { create } from 'zustand';
import type { Song } from '@/api/backend';
import { isSpokenContent } from '@/lib/currentContentKind';
import { captureCustomizationOwner, customizationScope, type CustomizationScope } from '@/lib/localCustomizations';
import { hashKey } from '@/lib/localLibrary';
import { mediaCacheDatabase } from '@/lib/mediaCacheDb';
import { trackTransitionKey, validTrackTransition, type TrackTransition } from '@/lib/trackTransition';
import { useAuthStore } from './auth';

const scopeKey = ({ profile, source }: CustomizationScope) => JSON.stringify([profile, source]);
const currentKey = () => scopeKey(customizationScope());
const table = 'playback_adaptations';
const initialized = new WeakMap<object, Promise<void>>();
const clearing = new Set<string>();
const skipTimes = new Map<string, number>();
const emptyDislikes: ReadonlyMap<string, DislikedSong> = new Map();
const emptyTransitions: ReadonlyMap<string, TrackTransition> = new Map();
let pending: Promise<unknown> = Promise.resolve();
let hydrated: { key: string; task: Promise<void> } | undefined;
let observed = '';

interface DislikedSong { id: string; title: string; artist?: string }
const DEFAULT_OPTIONS = { autoCover: false, lyricTimingPrompt: false, followTransitionsOnShuffle: false };
type Option = keyof typeof DEFAULT_OPTIONS;
type RecordType = 'disliked' | 'transition' | 'option';
interface PlaybackAdaptations {
  key: string;
  ready: boolean;
  disliked: ReadonlyMap<string, DislikedSong>;
  transitions: ReadonlyMap<string, TrackTransition>;
  autoCover: boolean;
  lyricTimingPrompt: boolean;
  followTransitionsOnShuffle: boolean;
  hydrate(): Promise<void>;
  setDisliked(song: DislikedSong, on: boolean): Promise<void>;
  setTransition(from: Song, to: Song, value?: TrackTransition): Promise<void>;
  setOption(option: Option, value: boolean): Promise<void>;
}

async function database(profile: string) {
  const db = await mediaCacheDatabase(hashKey(profile));
  let ready = initialized.get(db);
  if (!ready) {
    ready = db.execAsync(`CREATE TABLE IF NOT EXISTS ${table} (source TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(source, kind, id))`)
      .catch((error) => { initialized.delete(db); throw error; });
    initialized.set(db, ready);
  }
  await ready;
  return db;
}

export const usePlaybackAdaptations = create<PlaybackAdaptations>((set, get) => ({
  key: '', ready: false, disliked: emptyDislikes, transitions: emptyTransitions, ...DEFAULT_OPTIONS,
  hydrate() {
    const scope = customizationScope(), key = scopeKey(scope), owns = captureCustomizationOwner(scope);
    if (get().key === key && get().ready || !owns() || clearing.has(scope.profile)) return Promise.resolve();
    if (hydrated?.key === key) return hydrated.task;
    const item = { key, task: Promise.resolve() };
    hydrated = item;
    item.task = pending.catch(() => {}).then(async () => {
      const db = await database(scope.profile);
      const rows = await db.getAllAsync<{ kind: RecordType; id: string; value: string }>(`SELECT kind,id,value FROM ${table} WHERE source=?`, scope.source);
      if (!owns() || hydrated !== item) return;
      const disliked = new Map<string, DislikedSong>(), transitions = new Map<string, TrackTransition>();
      const options = { ...DEFAULT_OPTIONS };
      for (const { id, kind, value } of rows) {
        if (kind === 'disliked') disliked.set(id, JSON.parse(value));
        else if (kind === 'transition') transitions.set(id, JSON.parse(value));
        else if (Object.hasOwn(DEFAULT_OPTIONS, id)) options[id as Option] = value === 'true';
      }
      set({ key, ready: true, disliked, transitions, ...options });
    }).finally(() => { if (hydrated === item) hydrated = undefined; });
    return item.task;
  },
  setDisliked(song, on) {
    const value = { id: song.id, title: song.title.slice(0, 512), artist: song.artist?.slice(0, 512) };
    return write('disliked', song.id, on ? value : undefined, () => {
      const disliked = new Map(get().disliked);
      if (on) disliked.set(song.id, value); else disliked.delete(song.id);
      set({ disliked });
    });
  },
  setTransition(from, to, value) {
    const id = trackTransitionKey(from.id, to.id);
    if (value && (from.id === to.id || !validTrackTransition(value, from.duration ?? 0, to.duration ?? 0))) return Promise.reject(new Error('Invalid track transition'));
    return write('transition', id, value, () => {
      const transitions = new Map(get().transitions);
      if (value) transitions.set(id, value); else transitions.delete(id);
      set({ transitions });
    });
  },
  setOption(option, value) { return write('option', option, value, () => set({ [option]: value })); },
}));

function write(kind: RecordType, id: string, value: unknown, publish: () => void): Promise<void> {
  const scope = customizationScope(), owns = captureCustomizationOwner(scope), key = scopeKey(scope);
  if (!id || id.length > 4096 || !owns() || clearing.has(scope.profile)) return Promise.reject(new Error('Playback preferences are unavailable'));
  const ready = usePlaybackAdaptations.getState().hydrate();
  const job = pending.catch(() => {}).then(async () => {
    await ready;
    if (!owns() || clearing.has(scope.profile) || usePlaybackAdaptations.getState().key !== key) throw new Error('Playback profile changed');
    const db = await database(scope.profile);
    if (!owns()) throw new Error('Playback profile changed');
    if (value === undefined) await db.runAsync(`DELETE FROM ${table} WHERE source=? AND kind=? AND id=?`, scope.source, kind, id);
    else await db.runAsync(`INSERT OR REPLACE INTO ${table}(source,kind,id,value) VALUES(?,?,?,?)`, scope.source, kind, id, JSON.stringify(value));
    if (owns() && !clearing.has(scope.profile) && usePlaybackAdaptations.getState().key === key) publish();
  });
  pending = job;
  return job;
}

let initializedOwner = false;
export function initializePlaybackAdaptations(): void {
  if (initializedOwner) return;
  initializedOwner = true;
  const observe = () => {
    const key = currentKey();
    if (key !== observed) {
      observed = key;
      skipTimes.clear();
      hydrated = undefined;
      usePlaybackAdaptations.setState({ key: '', ready: false, disliked: emptyDislikes, transitions: emptyTransitions, ...DEFAULT_OPTIONS });
    }
    void usePlaybackAdaptations.getState().hydrate().catch(() => {});
  };
  useAuthStore.subscribe(() => queueMicrotask(observe));
  observe();
}

export function scopedPlaybackAdaptations(): PlaybackAdaptations | undefined {
  const state = usePlaybackAdaptations.getState();
  return state.ready && state.key === currentKey() ? state : undefined;
}

export function isDislikedSong(song: Pick<Song, 'id'>): boolean {
  return scopedPlaybackAdaptations()?.disliked.has(song.id) ?? false;
}

export function canDislikeSong(song: Song): boolean { return !isSpokenContent(song) && (!song.url || !!song.cueSourceId); }

export function markEarlySkip(song: Song | null, position: number): void {
  if (!song || !canDislikeSong(song) || position < 0.75 || position > Math.min(20, (song.duration || 200) * 0.25)) return;
  skipTimes.delete(song.id);
  skipTimes.set(song.id, Date.now());
  if (skipTimes.size > 256) skipTimes.delete(skipTimes.keys().next().value!);
}

export function recentSkips(): ReadonlyMap<string, number> { return observed === currentKey() ? skipTimes : new Map(); }

export async function clearPlaybackAdaptationsProfile(profile: string): Promise<void> {
  clearing.add(profile);
  if (customizationScope().profile === profile) {
    hydrated = undefined;
    skipTimes.clear();
    usePlaybackAdaptations.setState({ key: '', ready: false, disliked: emptyDislikes, transitions: emptyTransitions, ...DEFAULT_OPTIONS });
  }
  const job = pending.catch(() => {}).then(async () => { const db = await database(profile); await db.runAsync(`DELETE FROM ${table}`); });
  pending = job;
  try { await job; } finally { clearing.delete(profile); }
}
