/**
 * Last time each source was played (album/playlist/artist), key = its
 * `sourceHref` ('/album/x', '/playlist/y'…). Feeds the "Recents" sort order in
 * the Library, Spotify style: what you last listened to, at the top, and the
 * tiles Home's grid puts up for what neither list mentions.
 *
 * PER PROFILE, like the pins and the play history. It used to be one map for
 * the whole app, and an href is only meaningful to the profile that wrote it:
 * a local `/album/<id>` means nothing on Navidrome and the other way round. So
 * the local profile's records turned up in a server account's grid, drawn from
 * the name written down here with a cover that could not resolve. Only
 * `switchProfile` wiped the names, and going out through the login screen —
 * signing out, or leaving the local profile — does not pass through it, so
 * they survived, and so did a restart.
 *
 * Nothing is wiped now: each profile reads and writes its own key and finds
 * its own recents where it left them.
 */
import { create } from 'zustand';

import { hashKey } from '@/lib/localLibrary';
import { profileScopeGuard } from '@/lib/profileScope';
import { deleteItem, getItem, setItem } from '@/lib/storage';
import { profileScopeId } from '@/store/auth';

const KEY = 'resonus.lastPlayed';
/**
 * The shared keys of before. Whichever profile opens first after updating
 * inherits what is in them and they are deleted: the records were made by
 * somebody, most likely by the account being used, and handing them to nobody
 * would empty a grid that has been filling up for months.
 *
 * They were two keys because the names arrived later than the times and
 * splitting them let an update keep its recents while the names filled in as
 * things played. Going forward one key holds both: the migration writes them
 * together, so there is nothing left to keep apart.
 */
const LEGACY_TIMES_KEY = KEY;
const LEGACY_NAMES_KEY = `${KEY}.names`;
const MAX = 300;

/** Where this profile's recents live. */
function storageKey(): string {
  return `${KEY}.${hashKey(profileScopeId())}`;
}

interface Saved {
  times: Record<string, number>;
  names: Record<string, string>;
}

interface LastPlayedState {
  /** sourceHref → timestamp (ms) of the last play. */
  times: Record<string, number>;
  /**
   * sourceHref → what it is called. Enough to draw something that was played
   * without waiting for a list from the server to mention it (see the Home
   * grid): the cover comes from the id inside the href.
   */
  names: Record<string, string>;
  touch: (href: string, name?: string) => void;
  /**
   * Drops the records of one kind of source whose id is not in `ids`.
   *
   * For the callers that hold a COMPLETE list and nothing less: the server's
   * playlists are all of the playlists, so one recorded here and missing from
   * that list has been deleted. A partial list (the server's "recent albums",
   * anything read while offline) says nothing about what it left out and must
   * not be handed to this.
   */
  forgetMissing: (kind: string, ids: Iterable<string>) => void;
  forget: (href: string) => Promise<void>;
  hydrate: () => Promise<void>;
}

const scope = profileScopeGuard();

/** Playback can begin while the profile's prior recents are still being read. */
const earlyByProfile = new Map<string, Saved>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let unsaved: { key: string; saved: Saved } | null = null;
let saving = Promise.resolve();

function flushSave(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const pending = unsaved;
  unsaved = null;
  if (pending) {
    saving = saving.then(() => setItem(pending.key, JSON.stringify(pending.saved))).catch(() => {});
  }
  return saving;
}

function scheduleSave(times: Record<string, number>, names: Record<string, string>) {
  // The key is resolved NOW and not when the timer fires: a profile switch
  // within the second of debounce would otherwise write these recents under the
  // new profile's key, which is the mixing this is here to stop. And if what is
  // in memory is not this key's, nothing is written (see `profileScopeGuard`).
  const key = storageKey();
  if (!scope.owns(key)) return;
  if (unsaved && unsaved.key !== key) void flushSave();
  if (saveTimer) clearTimeout(saveTimer);
  unsaved = { key, saved: { times, names } };
  saveTimer = setTimeout(() => void flushSave(), 1000);
}

function recentSnapshot(times: Record<string, number>, names: Record<string, string>): Saved {
  const entries = Object.entries(times);
  if (entries.length <= MAX) return { times, names };
  const kept = Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX));
  return { times: kept, names: Object.fromEntries(Object.entries(names).filter(([key]) => key in kept)) };
}

export const useLastPlayed = create<LastPlayedState>((set, get) => ({
  times: {},
  names: {},

  touch: (href, name) => {
    const key = storageKey();
    const ownsRecents = scope.owns(key);
    const prior = ownsRecents ? get() : earlyByProfile.get(key);
    const snapshot = recentSnapshot(
      { ...prior?.times, [href]: Date.now() },
      { ...prior?.names, ...(name ? { [href]: name } : {}) },
    );
    if (!ownsRecents) {
      earlyByProfile.set(key, snapshot);
      return;
    }
    set(snapshot);
    scheduleSave(snapshot.times, snapshot.names);
  },

  forget: async (href) => {
    const key = storageKey();
    if (!scope.owns(key)) await get().hydrate();
    if (key !== storageKey() || !scope.owns(key) || !Object.hasOwn(get().times, href)) return;
    const times = { ...get().times }, names = { ...get().names };
    delete times[href];
    delete names[href];
    set({ times, names });
    scheduleSave(times, names);
    await flushSave();
  },

  forgetMissing: (kind, ids) => {
    if (!scope.owns(storageKey())) return;
    const alive = new Set(ids);
    const prefix = `/${kind}/`;
    const dead = Object.keys(get().times).filter(
      (href) => href.startsWith(prefix) && !alive.has(href.slice(prefix.length)),
    );
    if (dead.length === 0) return;
    const times = { ...get().times };
    const names = { ...get().names };
    for (const href of dead) {
      delete times[href];
      delete names[href];
    }
    set({ times, names });
    scheduleSave(times, names);
  },

  hydrate: async () => {
    // Re-runs on a profile switch, and has to RESET when the new profile has no
    // recents: what is in memory belongs to the one being left.
    const key = storageKey();
    if (scope.owns(key)) {
      scope.start();
      return;
    }
    const token = scope.start();
    try {
      await flushSave();
      const raw = await getItem(key);
      const saved: Saved = raw
        ? (JSON.parse(raw) as Saved)
        : { times: await legacyTimes(), names: await legacyNames() };
      // Overtaken by a newer hydration: that one owns the recents now.
      if (key !== storageKey() || !scope.accept(token, key)) return;
      const early = earlyByProfile.get(key);
      earlyByProfile.delete(key);
      const snapshot = recentSnapshot({ ...saved.times, ...early?.times }, { ...saved.names, ...early?.names });
      set(snapshot);
      if (!raw) {
        // Written under this profile's key before the shared ones go, so a
        // crash in between loses nothing.
        if (Object.keys(snapshot.times).length > 0) await setItem(key, JSON.stringify(snapshot));
        await deleteItem(LEGACY_TIMES_KEY);
        await deleteItem(LEGACY_NAMES_KEY);
      } else if (early) scheduleSave(snapshot.times, snapshot.names);
    } catch {
      if (key === storageKey() && scope.current(token)) {
        set(earlyByProfile.get(key) ?? { times: {}, names: {} });
      }
    }
  },
}));

async function legacyTimes(): Promise<Record<string, number>> {
  try {
    const raw = await getItem(LEGACY_TIMES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

async function legacyNames(): Promise<Record<string, string>> {
  try {
    const raw = await getItem(LEGACY_NAMES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}
