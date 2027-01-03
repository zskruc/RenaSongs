/** Explicit, profile-owned lyric timing changes, persisted without changing lyric files. */
import { create } from 'zustand';

import { relinkSongValues } from '@/lib/relinkSongValues';
import { hashKey } from '@/lib/localLibrary';
import { normalizeLyricOffset, savedLyricOffsets } from '@/lib/lyricTiming';
import { getItem, setItemStrict } from '@/lib/storage';
import { profileScopeId } from './auth';

const keyFor = (profile: string) => `resonus.lyricOffsets.${hashKey(profile)}`;
const writes = new Map<string, Promise<unknown>>();
let generation = 0;
let pending: { profile: string; task: Promise<void> } | undefined;

interface LyricOffsetsState {
  profile: string | null;
  hydrated: boolean;
  loading: boolean;
  error: boolean;
  offsets: Record<string, number>;
  hydrate: (profile?: string) => Promise<void>;
  setOffset: (songId: string, offsetMs: number, expectedProfile: string) => Promise<boolean>;
}

export const useLyricOffsets = create<LyricOffsetsState>((set, get) => ({
  profile: null, hydrated: false, loading: false, error: false, offsets: {},
  hydrate: (profile = profileScopeId()) => {
    if (profile !== profileScopeId()) return Promise.resolve();
    if (get().profile === profile && get().hydrated) return Promise.resolve();
    if (pending?.profile === profile) return pending.task;
    const token = ++generation;
    set({ profile, hydrated: false, loading: true, error: false, offsets: {} });
    const task = (async () => {
      const key = keyFor(profile);
      // A write accepted before leaving this account must finish before a
      // quick return reads it, or the old value could win the hydration race.
      await writes.get(key)?.catch(() => {});
      try {
        const raw = await getItem(key);
        const offsets = savedLyricOffsets(raw ? JSON.parse(raw) : {});
        if (token === generation && profileScopeId() === profile) set({ offsets, hydrated: true, loading: false });
      } catch {
        // A failed read is not an empty record worth saving over real values.
        if (token === generation && profileScopeId() === profile) set({ hydrated: false, loading: false, error: true });
      }
    })();
    pending = { profile, task };
    void task.finally(() => { if (pending?.task === task) pending = undefined; });
    return task;
  },
  setOffset: async (songId, value, expectedProfile) => {
    if (!songId || songId.length > 1024 || typeof value !== 'number' || !Number.isFinite(value) || expectedProfile !== profileScopeId()
      || get().profile !== expectedProfile || !get().hydrated) return false;
    const offset = normalizeLyricOffset(value);
    const key = keyFor(expectedProfile);
    const previous = writes.get(key) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      if (expectedProfile !== profileScopeId()) return false;
      try {
        const raw = await getItem(key);
        const next = savedLyricOffsets(raw ? JSON.parse(raw) : {});
        if (expectedProfile !== profileScopeId()) return false;
        if (offset) Object.defineProperty(next, songId, { value: offset, enumerable: true, configurable: true, writable: true });
        else delete next[songId];
        await setItemStrict(key, JSON.stringify(next));
        if (expectedProfile !== profileScopeId() || get().profile !== expectedProfile) return false;
        set({ offsets: next });
        return true;
      } catch { return false; }
    });
    writes.set(key, task);
    try { return await task; }
    finally { if (writes.get(key) === task) writes.delete(key); }
  },
}));

/** One profile-scoped, serialized write for any number of timing corrections. */
export async function importLyricOffsets(raw: unknown, profile: string, current: () => boolean, replace = false) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid lyric timing');
  const incoming = savedLyricOffsets(raw);
  const check = () => {
    if (!current() || profileScopeId() !== profile) throw new Error('Library changed');
  };
  check();
  await useLyricOffsets.getState().hydrate(profile);
  check();
  const key = keyFor(profile);
  const task = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    check();
    const previous = replace ? null : await getItem(key);
    check();
    const offsets = previous ? { ...savedLyricOffsets(JSON.parse(previous)), ...incoming } : incoming;
    await setItemStrict(key, JSON.stringify(offsets));
    check();
    if (useLyricOffsets.getState().profile === profile)
      useLyricOffsets.setState({ offsets, hydrated: true, loading: false, error: false });
  });
  writes.set(key, task);
  try { await task; }
  finally { if (writes.get(key) === task) writes.delete(key); }
}

/** Read inside the editor's queue so an offset the user just saved always
 * wins. A failed read or write leaves the catalog's move journal retryable. */
export async function relinkLyricOffsets(profile: string, moves: ReadonlyMap<string, string>, current: () => boolean) {
  const check = () => {
    if (!current() || profile === 'default' || profileScopeId() !== profile) throw new Error('Lyric offset profile changed');
  };
  check();
  await useLyricOffsets.getState().hydrate(profile);
  check();
  const key = keyFor(profile);
  const task = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    check();
    const raw = await getItem(key);
    check();
    if (raw === null) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid lyric timing');
    const offsets = relinkSongValues(savedLyricOffsets(saved), moves);
    if (!offsets) return;
    await setItemStrict(key, JSON.stringify(offsets));
    // A committed write must also reach the still-active store if the
    // caller was cancelled during persistence, never a different account.
    if (profileScopeId() === profile && useLyricOffsets.getState().profile === profile)
      useLyricOffsets.setState({ offsets, hydrated: true, loading: false, error: false });
    check();
  });
  writes.set(key, task);
  try { await task; }
  finally { if (writes.get(key) === task) writes.delete(key); }
}
