/**
 * Session state with support for multiple saved profiles.
 *
 * - `auth`: active session.
 * - `profiles`: saved accounts (server or offline) to choose from.
 *
 * Signing out only deactivates the active session; profiles are kept
 * so they can be resumed with a single tap.
 */
import { create } from 'zustand';

import {
  changeServerPassword,
  makeAuth,
  ping,
  reachable,
  SubsonicRequestError,
  type SubsonicAuth,
} from '@/api/backend';
import { tg } from '@/i18n';
import { primaryUrl } from '@/lib/serverUrls';
import { bump, timed } from '@/lib/perfLog';
import { clearLocalCatalog, folderSetKey } from '@/lib/localLibrary';
import { deleteProfileData } from '@/lib/profileData';
import { setOfflineMode } from '@/api/netGate';
import { resolveServerUrl } from '@/api/serverAddress';
import { clearProfileCache, queryClient } from '@/lib/query';
import { deleteItem, deleteItemStrict, getItem, setItem, setItemStrict } from '@/lib/storage';
import { settleUndo } from './toast';

const ACTIVE_KEY = 'resonus.auth';
const PROFILES_KEY = 'resonus.profiles';
const OFFLINE_KEY = 'resonus.offline';
const OFFLINE_AUTO_KEY = 'resonus.offlineAuto';
const OFFLINE_SOURCE_KEY = 'resonus.offlineSource';

let rehydrating: Promise<void> | undefined;
let writingSession: Promise<unknown> = Promise.resolve();
let sessionIntent = 0;
let passwordOperation = false;
const removingProfiles = new WeakSet<Profile>();

function writeSession<T>(work: () => Promise<T>): Promise<T> {
  const write = writingSession.catch(() => {}).then(work);
  writingSession = write;
  return write;
}

/** Where offline mode gets its music from. Several folders, since one profile
 *  can have its music spread over more than one (#158). */
export type OfflineSource =
  | { mode: 'device' }
  | { mode: 'folder'; uris: string[] };

/**
 * A source as it may have been written to disk: before #158 there was one
 * folder, under `uri`. Both `resonus.offlineSource` and the `source` of every
 * saved profile carry the old shape.
 *
 * Null for a folder source with nothing in it, which is not a source: it would
 * put the app into a local profile with no music instead of onto the screen
 * that asks where the music is.
 */
function migrateSource(raw: unknown): OfflineSource | null {
  const src = raw as { mode?: string; uri?: string; uris?: unknown };
  if (src?.mode === 'device') return { mode: 'device' };
  if (src?.mode !== 'folder') return null;
  const uris = Array.isArray(src.uris)
    ? src.uris.filter((u): u is string => typeof u === 'string')
    : src.uri
      ? [src.uri]
      : [];
  return uris.length > 0 ? { mode: 'folder', uris } : null;
}

export type ServerProfile = SubsonicAuth & { _type: 'server' };
export type OfflineProfile = { _type: 'offline'; name: string; source: OfflineSource };
export type Profile = ServerProfile | OfflineProfile;

/** Ensures a server profile has `urls` (migration from old ones). */
function withUrls(a: SubsonicAuth): SubsonicAuth {
  if (a.urls && a.urls.length > 0) return a;
  return { ...a, urls: [a.serverUrl] };
}

/** Is this the account currently signed in? Compared the same way profiles
 *  are, so an alternative URL of the same account still counts as itself. */
function sameAccount(auth: SubsonicAuth | null, profile: ServerProfile): boolean {
  if (!auth) return false;
  return same({ ...auth, _type: 'server' }, profile);
}

function credentialsFrom(auth: SubsonicAuth) {
  return {
    token: auth.token,
    salt: auth.salt,
    password: auth.password,
    ndPassword: auth.ndPassword,
    jfToken: auth.jfToken,
    jfUserId: auth.jfUserId,
    jfDeviceId: auth.jfDeviceId,
    credentialVersion: auth.credentialVersion,
  };
}

/** Recovers the active credentials if the app closed after saving the profile. */
function latestCredentials(active: SubsonicAuth, profiles: Profile[]): SubsonicAuth {
  const saved = profiles.find((profile): profile is ServerProfile => profile._type === 'server'
    && sameAccount(active, profile) && active.serverType === profile.serverType
    && active.apiKey === profile.apiKey && active.jfUserId === profile.jfUserId
    && (profile.credentialVersion ?? 0) > (active.credentialVersion ?? 0));
  return saved ? { ...active, ...credentialsFrom(saved) } : active;
}

function same(a: Profile, b: Profile): boolean {
  if (a._type === 'offline' && b._type === 'offline') {
    return a.name === b.name;
  }
  if (a._type === 'server' && b._type === 'server') {
    if (a.username !== b.username) return false;
    if (primaryUrl(a) === primaryUrl(b)) return true;
    // Signing in again through an alternative URL of the same account (the
    // remote one while away from home, say) is the SAME profile. Matching only
    // by primary URL forked a duplicate whose scope id is different, so its
    // settings, pins and covers all looked wiped.
    const au = a.urls ?? [a.serverUrl];
    const bu = b.urls ?? [b.serverUrl];
    return au.some((u) => bu.includes(u));
  }
  return false;
}

function sameSource(a: OfflineSource, b: OfflineSource): boolean {
  if (a.mode === 'folder' && b.mode === 'folder') {
    return folderSetKey(a.uris) === folderSetKey(b.uris);
  }
  return a.mode === b.mode;
}

/** The profile's name: the first folder's, and only the first. Adding folders
 *  to a profile does not rename it, which it must not — profiles are told apart
 *  by name (see `same`). */
function offlineLabel(source: OfflineSource): string {
  if (source.mode === 'folder' && source.uris[0]) {
    const decoded = decodeURIComponent(source.uris[0]);
    return decoded.split(/[:/]/).filter(Boolean).pop() ?? 'Sin conexión';
  }
  return 'Sin conexión';
}

/**
 * Persists a change to the ACTIVE profile: updates `auth`, its entry in
 * `profiles` (via `patch`), and both storage keys. Shared by
 * URL actions, which always operate on the active profile.
 */
async function persistActive(
  get: () => AuthState,
  set: (partial: Partial<AuthState>) => void,
  owner: SubsonicAuth,
  auth: SubsonicAuth,
  patch: (p: ServerProfile) => ServerProfile,
): Promise<boolean> {
  return writeSession(async () => {
    if (get().auth !== owner) return false;
    const profiles = get().profiles.map((p) =>
      p._type === 'server' && sameAccount(owner, p) ? patch(p) : p,
    );
    await setItem(ACTIVE_KEY, JSON.stringify(auth));
    await setItem(PROFILES_KEY, JSON.stringify(profiles));
    set({ auth, profiles });
    return true;
  });
}

/** Uses the original route and verifies new credentials before replacing the saved session. */
async function updatePassword(
  get: () => AuthState,
  set: (partial: Partial<AuthState>) => void,
  next: string,
  currentPassword?: string,
): Promise<void> {
  const owner = get().auth;
  if (!owner || owner.apiKey) throw new Error(tg('Password sign-in is unavailable for this profile.'));
  if (passwordOperation) throw new Error(tg('A password update is already running.'));
  if (!next || currentPassword !== undefined && (!currentPassword || currentPassword === next)) {
    throw new Error(tg('Enter a different new password.'));
  }
  const intent = sessionIntent;
  const checkOwner = () => {
    if (get().auth !== owner || intent !== sessionIntent) throw new Error(tg('The active profile changed.'));
  };
  let changedOnServer = false;
  passwordOperation = true;
  try {
    if (currentPassword !== undefined) {
      if (get().offline) throw new Error(tg('Go online to change your server password.'));
      await changeServerPassword(owner, currentPassword, next, checkOwner);
      changedOnServer = true;
    }
    checkOwner();
    const fresh = await makeAuth(owner.serverUrl, owner.username, next, owner.serverType, owner.plainAuth, false, owner.jfDeviceId);
    if (owner.jfUserId && fresh.jfUserId !== owner.jfUserId) throw new Error(tg('Unexpected server response'));
    await ping(fresh);
    await writeSession(async () => {
      checkOwner();
      const credentialVersion = Math.max(Date.now(), (owner.credentialVersion ?? 0) + 1);
      const credentials = credentialsFrom({ ...fresh, credentialVersion });
      const auth: SubsonicAuth = { ...owner, ...credentials };
      const previous = get().profiles;
      const profiles = previous.some((profile) => profile._type === 'server' && sameAccount(owner, profile))
        ? previous.map((profile): Profile => profile._type === 'server' && sameAccount(owner, profile)
          ? { ...profile, ...credentials } : profile)
        : [{ ...auth, _type: 'server' } as ServerProfile, ...previous];

      // The saved profile is the recovery record for a process exit between
      // writes. Hydration picks its newer verified credentials by version.
      await setItemStrict(PROFILES_KEY, JSON.stringify(profiles));
      try {
        await setItemStrict(ACTIVE_KEY, JSON.stringify(auth));
      } finally {
        set({ auth, profiles });
      }
    });
  } catch (error) {
    if (changedOnServer) throw new Error(tg('The server password changed. Save the new password on this device to finish.'));
    throw error;
  } finally {
    passwordOperation = false;
  }
}

interface AuthState {
  auth: SubsonicAuth | null;
  profiles: Profile[];
  /** Offline session: plays local files without a server. */
  offline: boolean;
  /**
   * Offline mode was activated by the app itself because the server did not
   * respond (not the user). Only with a server account: when the server becomes
   * reachable again it auto-reconnects. A manual offline keeps this false and is
   * not auto-reverted. See store/autoUrl.ts.
   */
  autoOffline: boolean;
  /** Chosen source for local music (null = not yet chosen). */
  offlineSource: OfflineSource | null;
  /** true while the saved session is being rehydrated on startup. */
  hydrating: boolean;
  login: (
    serverUrl: string,
    username: string,
    password: string,
    serverType?: string,
    plainAuth?: boolean,
    withApiKey?: boolean,
  ) => Promise<void>;
  /**
   * Enters a saved profile. With a server profile and no network, instead of
   * failing it falls into that account's offline mode (its downloads). Returns
   * which mode was entered so the UI can notify.
   */
  switchProfile: (profile: Profile) => Promise<'online' | 'offline'>;
  removeProfile: (profile: Profile) => Promise<void>;
  /** Switches the active URL of the profile (one of its `urls`). Reloads the
   *  current track against the new URL; the queue is preserved. */
  setActiveUrl: (url: string) => Promise<void>;
  /** Adds an alternative URL to the active profile. Validates that it responds
   *  with current credentials (same server). Returns the result for the UI. */
  addServerUrl: (url: string) => Promise<'ok' | 'duplicate' | 'unreachable'>;
  /** Changes one of the active profile's URLs, validated like a new one. */
  editServerUrl: (url: string, next: string) => Promise<'ok' | 'duplicate' | 'unreachable'>;
  /** Removes a URL from the active profile (if it was the active one, falls
   *  back to the first remaining). The last one can't be removed. */
  removeServerUrl: (url: string) => Promise<void>;
  /** Enables/disables automatic URL switching on the active profile. */
  setAutoUrl: (value: boolean) => Promise<void>;
  /**
   * Saves Navidrome's native API password to the active profile
   * (for profiles created before login stored it).
   */
  saveNativePassword: (password: string) => Promise<void>;
  savePassword: (password: string) => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  enterOffline: () => Promise<void>;
  /**
   * Puts the server account into offline mode (show/play downloads)
   * while keeping the session. `auto` = the app decided because server is down.
   */
  goOffline: (auto: boolean) => Promise<void>;
  /** Goes back online on the same account (instant, no re-login). */
  goOnline: (url?: string) => Promise<void>;
  setOfflineSource: (source: OfflineSource | null) => Promise<void>;
  /** Changes which folders the local profile reads, keeping everything else it
   *  has. Not `setOfflineSource`: that one is for choosing a source from
   *  scratch and throws the favourites and the local playlists away with it. */
  setOfflineFolders: (uris: string[]) => Promise<void>;
  logout: () => Promise<void>;
  hydrate: () => Promise<void>;
}

/**
 * Stable id for the active profile to partition storage per profile
 * (settings, local playlists, local favorites…). Server account:
 * `url|user` (also in its offline mode, which keeps `auth`); local
 * profile: `local`; no session: `default`. When used as a SecureStore
 * key it must be hashed (the URL contains `:`, `/`, `|`, not allowed).
 */
export function profileScopeId(): string {
  const { auth, offline } = useAuthStore.getState();
  if (auth) return `${primaryUrl(auth)}|${auth.username}`;
  return offline ? 'local' : 'default';
}

export const useAuthStore = create<AuthState>((set, get) => ({
  auth: null,
  profiles: [],
  offline: false,
  autoOffline: false,
  offlineSource: null,
  hydrating: true,

  hydrate: () => {
    if (!get().hydrating) return Promise.resolve();
    if (rehydrating) return rehydrating;
    rehydrating = writeSession(async () => {
      try {
        const [rawAuth, rawProfiles, rawOffline, rawAuto, rawSource] = await timed('boot session', () => Promise.all([
          getItem(ACTIVE_KEY), getItem(PROFILES_KEY), getItem(OFFLINE_KEY), getItem(OFFLINE_AUTO_KEY), getItem(OFFLINE_SOURCE_KEY),
        ]));
        const profiles: Profile[] = rawProfiles
          ? (JSON.parse(rawProfiles) as Profile[]).map((profile) => profile._type === 'offline'
              ? { ...profile, source: migrateSource(profile.source) ?? { mode: 'device' } }
              : { ...withUrls(profile), _type: 'server' })
          : [];
        const offlineSource = rawSource ? migrateSource(JSON.parse(rawSource)) : null;
        const mostRecent = profiles[0];
        // Older builds wrote a complete local selection but left the previous
        // server session in ACTIVE_KEY. Server-offline keeps its server profile
        // at the head instead, even when a local source is saved on the device.
        const staleServerSession = !!rawAuth && rawOffline === '1' && rawAuto !== '1'
          && !!offlineSource && mostRecent?._type === 'offline' && sameSource(mostRecent.source, offlineSource);
        const activeAuth = rawAuth && !staleServerSession ? (JSON.parse(rawAuth) as SubsonicAuth) : null;
        if (staleServerSession) await deleteItem(ACTIVE_KEY);
        set({
          auth: activeAuth ? withUrls(latestCredentials(activeAuth, profiles)) : null,
          profiles,
          offline: rawOffline === '1',
          autoOffline: activeAuth !== null && rawOffline === '1' && rawAuto === '1',
          offlineSource: activeAuth ? null : offlineSource,
        });
      } catch {
        // If something fails, login will be required again.
      } finally {
        // The request gate starts closed, including when the read restores the
        // default online state and the subscription has no change to observe.
        setOfflineMode(get().offline, get().autoOffline);
        set({ hydrating: false });
      }
    });
    return rehydrating;
  },

  login: async (serverUrl, username, password, serverType, plainAuth, withApiKey) => {
    const intent = ++sessionIntent;
    const address = await resolveServerUrl(serverUrl);
    if (intent !== sessionIntent) return;
    const base = await makeAuth(address, username, password, serverType, plainAuth, withApiKey);
    const auth: ServerProfile = {
      ...base,
      // Born with its URL as the only candidate; more are added from Settings › Network.
      urls: [base.serverUrl],
      _type: 'server',
    };
    // If it's an already known profile (re-login due to password change, etc.),
    // we keep the alternative URLs and switching preference.
    const existing = get().profiles.find(
      (p): p is ServerProfile => p._type === 'server' && same(p, auth),
    );
    if (existing?.urls?.length) {
      auth.urls = existing.urls;
      auth.autoUrl = existing.autoUrl;
      // And the name it is filed under, or signing in again through an address
      // that was edited would look at an empty profile.
      auth.scopeUrl = existing.scopeUrl;
    }
    await ping(auth);
    if (intent !== sessionIntent) return;
    await settleUndo();
    // The just-used profile goes first (last-used ordering).
    const signedIn = await writeSession(async () => {
      if (intent !== sessionIntent) return false;
      const profiles = [auth, ...get().profiles.filter((p) => !same(p, auth))];
      await setItemStrict(ACTIVE_KEY, JSON.stringify(auth));
      await setItemStrict(PROFILES_KEY, JSON.stringify(profiles));
      await deleteItem(OFFLINE_KEY);
      await deleteItem(OFFLINE_AUTO_KEY);
      await deleteItem(OFFLINE_SOURCE_KEY);
      // Clear answers from the old profile in the same turn as publishing the new one.
      clearProfileCache();
      set({ auth, profiles, offline: false, autoOffline: false, offlineSource: null });
      return true;
    });
    if (!signedIn || get().auth !== auth) return;
    // Uploads to the server whatever was pending in this profile's outbox
    // (e.g. changes made offline before signing out). Best-effort.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      await require('@/api/data').flushOfflineQueue(auth);
    } catch {
      // Does not block the login.
    }
  },

  switchProfile: async (profile) => {
    if (removingProfiles.has(profile)) throw new Error(tg('The active profile changed.'));
    const intent = ++sessionIntent;
    await settleUndo();
    if (intent !== sessionIntent) return get().offline ? 'offline' : 'online';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    await require('./player').usePlayerStore.getState().reset(true);
    // The recents are not wiped on the way out any more: they are the leaving
    // profile's and they are filed under its own key, so it finds them again
    // when it comes back (see `store/lastPlayed`).
    const reordered = () => {
      if (removingProfiles.has(profile)) throw new Error(tg('The active profile changed.'));
      return [profile, ...get().profiles.filter((p) => !same(p, profile))];
    };
    if (profile._type === 'offline') {
      await writeSession(async () => {
        if (intent !== sessionIntent) return;
        const profiles = reordered();
        await setItemStrict(OFFLINE_SOURCE_KEY, JSON.stringify(profile.source));
        await deleteItem(OFFLINE_AUTO_KEY);
        await setItemStrict(OFFLINE_KEY, '1');
        await setItemStrict(PROFILES_KEY, JSON.stringify(profiles));
        // The saved server profiles stay in PROFILES_KEY so switching back
        // reopens their own downloads, credentials and playback preferences.
        await deleteItem(ACTIVE_KEY);
        clearLocalCatalog();
        clearProfileCache();
        set({ auth: null, offline: true, autoOffline: false, offlineSource: profile.source, profiles });
      });
      return 'offline';
    }
    let automatic = false;
    try {
      await ping(profile);
    } catch (e) {
      if (intent !== sessionIntent) return get().offline ? 'offline' : 'online';
      // No network (not an account rejection): instead of leaving them locked
      // out, enter that account's offline mode —keeping `auth`— to play
      // downloads. `autoOffline` makes it auto-reconnect when the network returns.
      if (!(e instanceof SubsonicRequestError && e.network)) throw e;
      automatic = true;
    }
    const switched = await writeSession(async () => {
      if (intent !== sessionIntent) return false;
      const profiles = reordered();
      await setItemStrict(ACTIVE_KEY, JSON.stringify(profile));
      await setItemStrict(PROFILES_KEY, JSON.stringify(profiles));
      await deleteItem(OFFLINE_SOURCE_KEY);
      if (automatic) {
        await setItemStrict(OFFLINE_KEY, '1');
        await setItemStrict(OFFLINE_AUTO_KEY, '1');
      } else {
        await deleteItem(OFFLINE_KEY);
        await deleteItem(OFFLINE_AUTO_KEY);
      }
      clearProfileCache();
      set({ auth: profile, profiles, offline: automatic, autoOffline: automatic, offlineSource: null });
      return true;
    });
    if (!switched || get().auth !== profile) return get().offline ? 'offline' : 'online';
    if (automatic) return 'offline';
    // Uploads to the server whatever was pending in this profile's outbox.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      await require('@/api/data').flushOfflineQueue(profile);
    } catch {
      // Does not block the profile switch.
    }
    return 'online';
  },

  removeProfile: async (profile) => {
    if (!get().profiles.includes(profile) || removingProfiles.has(profile)) throw new Error(tg('The active profile changed.'));
    removingProfiles.add(profile);
    try {
      const active = () => {
        const { auth, offline, offlineSource } = get();
        return profile._type === 'server' ? sameAccount(auth, profile)
          : !auth && offline && offlineSource && sameSource(profile.source, offlineSource);
      };
      if (active()) await get().logout();
      // Serialise with sign-in and switching. A failed cleanup leaves an entry
      // to retry, and a stale dialog cannot delete newly replaced credentials.
      await writeSession(async () => {
        if (!get().profiles.includes(profile) || active()) throw new Error(tg('The active profile changed.'));
        if (profile._type === 'server') {
          // Ordinary sign-out is best effort. Never delete files while a
          // failed key-store write can still restore this account on restart.
          const persisted = await getItem(ACTIVE_KEY);
          if (persisted && sameAccount(JSON.parse(persisted), profile)) await deleteItemStrict(ACTIVE_KEY);
          await deleteProfileData(profile);
        }
        const profiles = get().profiles.filter((p) => p !== profile);
        await setItemStrict(PROFILES_KEY, JSON.stringify(profiles));
        set({ profiles });
      });
    } catch (error) {
      removingProfiles.delete(profile);
      throw error;
    }
  },

  setActiveUrl: async (url) => {
    const current = get().auth;
    if (!current || current.serverUrl === url) return;
    const urls = current.urls ?? [current.serverUrl];
    if (!urls.includes(url)) return; // not a candidate URL for this profile
    const auth: SubsonicAuth = { ...current, serverUrl: url };
    if (!await persistActive(get, set, current, auth, (p) => ({ ...p, serverUrl: url }))) return;
    // Refreshes the library against the new URL. It's the same account, so we
    // don't clear the cache like when switching profiles (that would flicker); we
    // just mark everything stale so visible data is re-fetched from the active
    // server. Without this, what was cached (or failed) against the old URL would
    // stay on screen until manually refreshed. Covers both manual and automatic
    // network-triggered switches, as both go through here.
    void queryClient.invalidateQueries();
    // The current track pointed to the old URL (now unresponsive): reload it
    // against the new URL. The queue is preserved.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./player').usePlayerStore.getState().reloadCurrent();
  },

  addServerUrl: async (url) => {
    const current = get().auth;
    if (!current) return 'unreachable';
    const norm = await resolveServerUrl(url);
    if (get().auth !== current) return 'unreachable';
    const urls = current.urls ?? [current.serverUrl];
    if (urls.includes(norm)) return 'duplicate';
    // Must respond with current credentials: this confirms it's the same
    // server/account and not a random URL.
    if (!(await reachable(current, norm))) return 'unreachable';
    const next = [...urls, norm]; // insertion order; nothing about it is special
    // We do NOT touch `autoUrl`: automatic switching is turned on manually by
    // the user if they want it (adding a URL should not activate anything).
    const auth: SubsonicAuth = { ...current, urls: next };
    const saved = await persistActive(get, set, current, auth, (p) => ({ ...p, urls: next }));
    return saved ? 'ok' : 'unreachable';
  },

  editServerUrl: async (url, next) => {
    const current = get().auth;
    if (!current) return 'unreachable';
    const norm = await resolveServerUrl(next);
    if (get().auth !== current) return 'unreachable';
    const urls = current.urls ?? [current.serverUrl];
    if (!urls.includes(url)) return 'unreachable';
    if (norm === url) return 'ok';
    if (urls.includes(norm)) return 'duplicate';
    // Same check the address had to pass when it was added: it must answer with
    // this account, or a typo would leave the profile pointing nowhere.
    if (!(await reachable(current, norm))) return 'unreachable';
    const nextUrls = urls.map((u) => (u === url ? norm : u));
    const wasActive = current.serverUrl === url;
    const serverUrl = wasActive ? norm : current.serverUrl;
    // The name this profile is filed under is written down before the address
    // it was taken from can change, so its settings, downloads and queue are
    // still its own afterwards. Idempotent: it only ever takes the value it
    // already had.
    const scopeUrl = primaryUrl(current);
    const auth: SubsonicAuth = { ...current, urls: nextUrls, serverUrl, scopeUrl };
    if (!await persistActive(get, set, current, auth, (p) => ({ ...p, urls: nextUrls, serverUrl, scopeUrl }))) return 'unreachable';
    if (wasActive) {
      void queryClient.invalidateQueries();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./player').usePlayerStore.getState().reloadCurrent();
    }
    return 'ok';
  },

  removeServerUrl: async (url) => {
    const current = get().auth;
    if (!current) return;
    const urls = (current.urls ?? [current.serverUrl]).filter((u) => u !== url);
    // A profile with no address left has nowhere to go.
    if (urls.length === 0) return;
    const wasActive = current.serverUrl === url;
    const serverUrl = wasActive ? urls[0] : current.serverUrl;
    // Same as when editing: the profile keeps the name it already had, whether
    // or not the address it came from is still in the list.
    const scopeUrl = primaryUrl(current);
    const auth: SubsonicAuth = { ...current, urls, serverUrl, scopeUrl };
    if (!await persistActive(get, set, current, auth, (p) => ({ ...p, urls, serverUrl, scopeUrl }))) return;
    if (wasActive) {
      void queryClient.invalidateQueries();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./player').usePlayerStore.getState().reloadCurrent();
    }
  },

  setAutoUrl: async (value) => {
    const current = get().auth;
    if (!current) return;
    const auth: SubsonicAuth = { ...current, autoUrl: value };
    await persistActive(get, set, current, auth, (p) => ({ ...p, autoUrl: value }));
  },

  saveNativePassword: async (password) => {
    const current = get().auth;
    if (!current) return;
    const auth: ServerProfile = { ...current, ndPassword: password, _type: 'server' };
    await persistActive(get, set, current, auth, () => auth);
  },

  savePassword: (password) => updatePassword(get, set, password),

  changePassword: (current, next) => updatePassword(get, set, next, current),

  enterOffline: async () => {
    const intent = ++sessionIntent;
    await writeSession(async () => {
      if (get().auth || intent !== sessionIntent) return;
      await setItemStrict(OFFLINE_KEY, '1');
      await deleteItem(OFFLINE_AUTO_KEY);
      await deleteItem(ACTIVE_KEY);
      clearProfileCache();
      set({ offline: true, autoOffline: false });
    });
  },

  goOffline: async (auto) => {
    // Counted, and by how it happened. Each switch snapshots the caches into
    // the mirror and then marks everything stale, so everything visible is
    // fetched again: on a large library that is not free, and a connection
    // that comes and goes would be doing it over and over without anybody
    // pressing anything. If a report shows a dozen automatic ones in three
    // minutes, that is the lag, and it has nothing to do with the screens.
    bump(auto ? 'offline · fell into' : 'offline · asked for');
    // Preserves `auth`: it's the same account, but showing/playing downloads.
    // Sends to server (scrobble, now-playing) are gated by `offline` in the
    // player. Clearing the cache makes views recalculate against the local
    // catalog.
    const owner = get().auth;
    if (!owner || get().offline) return;
    if (!auto) await settleUndo();
    if (get().auth !== owner || get().offline) return;
    // Before clearing cache: the two lists as last seen, and everything still
    // queued, written down. Waited for, unlike before: what browsing writes is
    // queued now, and going offline is exactly the moment none of it may still
    // be waiting.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      await require('@/api/data').snapshotCachesToMirror();
    } catch {
      // Does not block the offline transition.
    }
    const changed = await writeSession(async () => {
      if (get().auth !== owner || get().offline) return false;
      await setItemStrict(OFFLINE_KEY, '1');
      if (auto) await setItemStrict(OFFLINE_AUTO_KEY, '1');
      else await deleteItem(OFFLINE_AUTO_KEY);
      set({ offline: true, autoOffline: auto });
      return true;
    });
    // Flip first so the refetch already reads offline mode, then invalidate
    // (not `clear()`): views recalculate against the mirror, but inactive
    // cache is preserved so navigating back to a screen is instant. Clearing
    // all cache forced a massive simultaneous refetch on every transition.
    if (changed) void queryClient.invalidateQueries();
  },

  goOnline: async (url) => {
    bump('offline · came back');
    // Keep the profile, and route the outbox through the address that answered.
    const current = get().auth;
    if (!get().offline || !current) return;
    const automatic = get().autoOffline;
    const moved = !!url && url !== current.serverUrl && !!current.urls?.includes(url);
    const active = moved ? { ...current, serverUrl: url } : current;
    await settleUndo();
    // See goOffline: selective invalidation instead of `clear()`, to avoid
    // discarding all cache and refetching everything at once on reconnect.
    // The mode changes BEFORE the outbox is flushed: offline mode now refuses
    // requests under the API layer (see `api/netGate`), and what the flush is
    // for is precisely to make them. Coming back online is already decided by
    // the time we are here, so nothing is lost by saying so first.
    const changed = await writeSession(async () => {
      if (get().auth !== current || !get().offline || get().autoOffline !== automatic) return false;
      if (url && !automatic) return false;
      const profiles = moved ? get().profiles.map((p) =>
        p._type === 'server' && sameAccount(current, p) ? { ...p, serverUrl: url } : p) : get().profiles;
      if (moved) {
        await setItemStrict(ACTIVE_KEY, JSON.stringify(active));
        await setItemStrict(PROFILES_KEY, JSON.stringify(profiles));
      }
      await deleteItem(OFFLINE_KEY);
      await deleteItem(OFFLINE_AUTO_KEY);
      set({ auth: active, profiles, offline: false, autoOffline: false });
      return true;
    });
    if (!changed || get().auth !== active || get().offline) return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    if (moved) require('./player').usePlayerStore.getState().reloadCurrent();
    // Best-effort; failed items are kept for the next reconnection.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      await require('@/api/data').flushOfflineQueue(active);
    } catch {
      // Does not block the online transition.
    }
    if (get().auth === active && !get().offline) void queryClient.invalidateQueries();
  },

  setOfflineSource: (source) => writeSession(async () => {
    if (get().auth) return;
    if (source) {
      await setItem(OFFLINE_SOURCE_KEY, JSON.stringify(source));
      const name = offlineLabel(source);
      const prof: OfflineProfile = { _type: 'offline', name, source };
      // If we were already on a local profile and only changed the source, we
      // need to update that profile instead of keeping the old one and
      // creating a new one.
      const prevSource = get().offlineSource;
      const profiles = [
        prof,
        ...get().profiles.filter((p) => {
          if (same(p, prof)) return false;
          if (
            p._type === 'offline' &&
            prevSource &&
            sameSource(p.source, prevSource)
          ) {
            return false;
          }
          return true;
        }),
      ];
      await setItem(PROFILES_KEY, JSON.stringify(profiles));
      clearLocalCatalog();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@/lib/localQueries').clearLocalFavs();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@/lib/localQueries').clearLocalPlaylists();
      queryClient.removeQueries({ queryKey: ['localSongs'] });
      queryClient.removeQueries({ queryKey: ['playlists'] });
      queryClient.removeQueries({ queryKey: ['starred'] });
      set({ offlineSource: source, profiles });
    } else {
      await deleteItem(OFFLINE_SOURCE_KEY);
      clearLocalCatalog();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@/lib/localQueries').clearLocalFavs();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@/lib/localQueries').clearLocalPlaylists();
      queryClient.removeQueries({ queryKey: ['localSongs'] });
      queryClient.removeQueries({ queryKey: ['playlists'] });
      queryClient.removeQueries({ queryKey: ['starred'] });
      set({ offlineSource: source });
    }
  }),

  setOfflineFolders: (uris) => writeSession(async () => {
    if (uris.length === 0 || get().auth) return;
    const prev = get().offlineSource;
    const source: OfflineSource = { mode: 'folder', uris };
    await setItem(OFFLINE_SOURCE_KEY, JSON.stringify(source));
    const prof: OfflineProfile = { _type: 'offline', name: offlineLabel(source), source };
    // The entry this profile already had is replaced, not left behind: dropping
    // the first folder renames it, and a stale entry would be a second profile
    // pointing at music this one still has.
    const profiles = [
      prof,
      ...get().profiles.filter((p) => {
        if (same(p, prof)) return false;
        return !(p._type === 'offline' && prev && sameSource(p.source, prev));
      }),
    ];
    await setItem(PROFILES_KEY, JSON.stringify(profiles));
    // Only the catalog. The favourites and the local playlists belong to the
    // profile and adding a folder is not leaving it.
    clearLocalCatalog();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/lib/localQueries').resetLocalLoading();
    queryClient.removeQueries({ queryKey: ['localSongs'] });
    set({ offlineSource: source, profiles });
    void queryClient.invalidateQueries();
  }),

  logout: async () => {
    const intent = ++sessionIntent;
    await settleUndo();
    if (intent !== sessionIntent) return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    await require('./player').usePlayerStore.getState().reset(true);
    await writeSession(async () => {
      if (intent !== sessionIntent) return;
      await deleteItem(ACTIVE_KEY);
      await deleteItem(OFFLINE_KEY);
      await deleteItem(OFFLINE_AUTO_KEY);
      await deleteItem(OFFLINE_SOURCE_KEY);
      clearLocalCatalog();
      clearProfileCache();
      set({ auth: null, offline: false, autoOffline: false, offlineSource: null });
    });
  },
}));

/**
 * Offline mode is enforced under the API layer, not at each call site: while it
 * is on, a request fails before it reaches the network (see `api/netGate`).
 * This is the only wire between the two, and it is a subscription rather than a
 * call in each action so no path can set the mode and forget to say so.
 */
useAuthStore.subscribe((s, prev) => {
  if (s.offline !== prev.offline || s.autoOffline !== prev.autoOffline) {
    setOfflineMode(s.offline, s.autoOffline);
  }
});
