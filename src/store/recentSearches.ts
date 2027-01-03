/** Recent searches, kept per profile, for the Search screen. */
import { create } from 'zustand';

import type { SubsonicAuth } from '@/api/subsonic';
import { primaryUrl } from '@/lib/serverUrls';
import { deleteItem, getItem, setItem } from '@/lib/storage';
import { useAuthStore } from './auth';
import { useSettings } from './settings';

const MAX = 12;

export type RecentKind = 'artist' | 'album' | 'song';

/** A result that was tapped, kept with its cover so it can be shown again. */
export interface RecentItem {
  kind: RecentKind;
  id: string;
  title: string;
  /** The artist, for albums and songs; absent on an artist. */
  artist?: string;
  /** Cover id, for `coverArtUrl`. */
  coverArt?: string;
  /** Where tapping it goes. */
  href: string;
}

/**
 * Identity of an entry, for de-duplicating.
 *
 * By NAME, not by id: the same artist has one id on the server and another in
 * the local catalog, so searching them online and offline used to leave two
 * rows for the same person — one of which failed to open, because its id only
 * means something in the other mode (issue #51). The newest one wins, so
 * whichever mode you last used is the one that opens.
 */
function itemKey(i: RecentItem): string {
  // Keep different artists even when their releases share a title.
  const normalize = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const artist = i.kind === 'artist' ? '' : normalize(i.artist ?? '').replace(/\s*[;,，；、]\s*/g, ',');
  return JSON.stringify([i.kind, normalize(i.title), artist]);
}

// SecureStore only accepts keys with [A-Za-z0-9._-]; sanitize serverUrl/username
// (the URL contains ':' and '/') to avoid passing an invalid key.
function safe(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, '_');
}

function accountKey(auth: SubsonicAuth): string {
  return `resonus.recentSearches.server.${safe(primaryUrl(auth))}.${safe(auth.username)}`;
}

/**
 * One history per PROFILE, not per mode. A server account that goes offline is
 * the same account with the same history; keying it by mode meant the list in
 * memory (loaded for one mode) got written under the other one's key on the
 * next search, which is how entries from offline ended up in the online list.
 * The bare 'offline' key is for the local-files profile, which has no account.
 */
function storageKey(): string {
  const { auth, offline } = useAuthStore.getState();
  if (auth) return accountKey(auth);
  if (offline) return 'resonus.recentSearches.offline';
  return 'resonus.recentSearches';
}

interface RecentSearchesState {
  items: RecentItem[];
  owner: string | null;
  add: (item: RecentItem) => void;
  remove: (item: RecentItem) => void;
  forgetHref: (href: string) => void;
  clear: () => void;
  hydrate: () => Promise<void>;
}

let readGeneration = 0;
let pendingWrite = Promise.resolve();

export function ownsRecentSearches(owner: string | null): boolean {
  return owner === storageKey();
}

function persist(owner: string, items: RecentItem[]) {
  pendingWrite = pendingWrite.then(() => setItem(owner, JSON.stringify(items))).catch(() => {});
}

export async function clearRecentSearchesProfile(auth: SubsonicAuth): Promise<void> {
  const key = accountKey(auth);
  if (useRecentSearches.getState().owner === key) {
    readGeneration++;
    useRecentSearches.setState({ items: [], owner: null });
  }
  // Remove it after any native SecureStore write already queued for this key.
  pendingWrite = pendingWrite.then(() => deleteItem(key));
  await pendingWrite;
}

function isRecentItem(x: unknown): x is RecentItem {
  return (
    !!x &&
    typeof x === 'object' &&
    typeof (x as RecentItem).kind === 'string' &&
    typeof (x as RecentItem).id === 'string' &&
    typeof (x as RecentItem).title === 'string' &&
    typeof (x as RecentItem).href === 'string'
  );
}

export const useRecentSearches = create<RecentSearchesState>((set, get) => ({
  items: [],
  owner: null,

  add: (item) => {
    const { owner, items } = get();
    const preferences = useSettings.getState();
    if (!owner || !ownsRecentSearches(owner) || !preferences.hydrated || !preferences.saveSearchHistory) return;
    const next = [item, ...items.filter((entry) => itemKey(entry) !== itemKey(item))].slice(0, MAX);
    set({ items: next });
    persist(owner, next);
  },

  remove: (item) => {
    const { owner, items } = get();
    if (!owner || !ownsRecentSearches(owner)) return;
    const next = items.filter((entry) => itemKey(entry) !== itemKey(item));
    set({ items: next });
    persist(owner, next);
  },

  forgetHref: (href) => {
    const { owner, items } = get();
    if (!owner || !ownsRecentSearches(owner)) return;
    const next = items.filter(item => item.href !== href);
    if (next.length === items.length) return;
    set({ items: next });
    persist(owner, next);
  },

  clear: () => {
    const { owner } = get();
    if (!owner || !ownsRecentSearches(owner)) return;
    set({ items: [] });
    persist(owner, []);
  },

  hydrate: async () => {
    const key = storageKey();
    if (get().owner === key) {
      readGeneration++;
      return;
    }
    const generation = ++readGeneration;
    let items: RecentItem[] = [];
    try {
      await pendingWrite;
      const raw = await getItem(key);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) items = parsed.filter(isRecentItem).slice(0, MAX);
    } catch {
      // No history on failure.
    }
    if (generation === readGeneration && key === storageKey()) set({ items, owner: key });
  },
}));
