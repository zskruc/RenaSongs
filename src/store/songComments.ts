import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import { clearCommentCache, commentCount, fetchComments } from '@/api/comments';
import type { Song } from '@/api/subsonic';
import { songContentKind } from '@/lib/contentKind';
import { hashKey } from '@/lib/hashKey';
import { validateCommentServer, type CommentQuery, type CommentServer } from '@/lib/songComments';
import { profileScopeId, useAuthStore } from '@/store/auth';

type Preferences = { servers: CommentServer[]; blocked: string[]; hidden: string[] };
type State = Preferences & { hydrated: boolean; error: boolean; scope: string; revision: number };
const defaults = (): Preferences => ({ servers: [], blocked: [], hidden: [] });
const storageKey = (scope: string) => 'music-comments.v1.' + hashKey(scope);
export const useSongComments = create<State>(() => ({
  ...defaults(), scope: '', hydrated: false, error: false, revision: 0,
}));

export function canShowComments(song: Song | null | undefined): boolean {
  return !!song?.title?.trim() && !song.url && songContentKind(song) === 'music';
}

export function commentQuery(song: Song): CommentQuery {
  return { title: song.title.trim(), artist: song.artist?.trim(), album: song.album?.trim(),
    duration: song.duration && song.duration > 0 ? song.duration : undefined };
}

// Do not put titles, configured endpoints, or headers into a navigation URL.
let serial = 0;
type Target = { serial: number; scope: string; song: Song; follow: boolean };
const target = create<{ value?: Target }>(() => ({}));
export const useCommentTarget = () => target(s => s.value);
export function openComments(song: Song, follow = false) {
  observeProfile();
  target.setState({ value: { serial: ++serial, scope: profileScopeId(), song, follow } });
  return String(serial);
}
export function closeComments(session: string) {
  if (String(target.getState().value?.serial) === session) target.setState({ value: undefined });
}

let observing = false, generation = 0;
const probes = new Set<AbortController>();
function invalidate() {
  generation++;
  for (const controller of probes) controller.abort();
  clearCommentCache();
}
function observeProfile() {
  if (observing) return;
  observing = true;
  let previous = profileScopeId();
  useAuthStore.subscribe((next, old) => {
    const scope = profileScopeId();
    if (scope !== previous || next.offlineSource !== old.offlineSource) {
      previous = scope;
      invalidate();
      target.setState({ value: undefined });
      useSongComments.setState({ ...defaults(), hydrated: false, error: false, scope: '', revision: generation });
    } else if (next.offline && !next.autoOffline) {
      for (const controller of probes) controller.abort();
    }
  });
}

let pending = Promise.resolve();
function serialize(work: () => Promise<void>) {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

function validServers(servers: CommentServer[]) {
  return Array.isArray(servers) && servers.every(validateCommentServer) &&
    new Set(servers.map(server => server.id)).size === servers.length;
}

/** Endpoints may contain access keys in the path. Store the entire account
 * configuration encrypted, outside exports, backups and the search index. */
export async function hydrateComments() {
  observeProfile();
  const scope = profileScopeId(), owner = generation;
  await serialize(async () => {
    const active = () => generation === owner && profileScopeId() === scope;
    const state = useSongComments.getState();
    if (!active() || (state.scope === scope && state.hydrated && !state.error)) return;
    try {
      const raw = await SecureStore.getItemAsync(storageKey(scope));
      const saved = raw ? JSON.parse(raw) : { ...defaults(), scope };
      if (saved.scope !== scope || !validServers(saved.servers) || !Array.isArray(saved.hidden) ||
        !Array.isArray(saved.blocked)) throw new Error('Invalid configuration');
      if (active()) useSongComments.setState({ scope, hydrated: true, error: false,
        servers: saved.servers, blocked: saved.blocked.filter((k: unknown) => typeof k === 'string').slice(-200),
        hidden: saved.hidden.filter((k: unknown) => typeof k === 'string').slice(-500) });
    } catch {
      if (active()) useSongComments.setState({ ...defaults(), scope, hydrated: true, error: true });
    }
  });
}

function update(edit: (s: Preferences) => Preferences, reset = false) {
  const scope = profileScopeId(), owner = generation;
  return serialize(async () => {
    const state = useSongComments.getState();
    if (scope !== profileScopeId() || state.scope !== scope || !state.hydrated || state.error || owner !== generation)
      throw new Error('Comments account changed');
    const changed = edit({ servers: state.servers, hidden: state.hidden, blocked: state.blocked });
    if (!validServers(changed.servers)) throw new Error('Invalid comment service');
    try {
      await SecureStore.setItemAsync(storageKey(scope), JSON.stringify({ scope, ...changed }));
    } catch { throw new Error('Could not save comments preferences'); }
    if (scope !== profileScopeId() || owner !== generation) return;
    if (reset) invalidate();
    useSongComments.setState({ ...changed, revision: generation });
  });
}
export function saveCommentServers(servers: CommentServer[]) {
  return update(s => ({ ...s, servers }), true);
}
export function clearCommentModeration() {
  return update(s => ({ ...s, blocked: [], hidden: [] }));
}
export function moderateComment(kind: 'blocked' | 'hidden', key: string) {
  return update(s => ({ ...s, [kind]: [...s[kind].filter(k => k !== key), key].slice(kind === 'blocked' ? -200 : -500) }));
}
export function clearCommentProfile(scope: string) {
  return serialize(async () => {
    const key = storageKey(scope);
    const raw = await SecureStore.getItemAsync(key);
    if (raw) {
      let owner: unknown;
      try { owner = JSON.parse(raw)?.scope; } catch { /* Corrupted entry for this key. */ }
      if (!owner || owner === scope) await SecureStore.deleteItemAsync(key);
    }
    if (target.getState().value?.scope === scope) target.setState({ value: undefined });
    if (scope === useSongComments.getState().scope) {
      invalidate();
      useSongComments.setState({ ...defaults(), scope: '', hydrated: false, error: false, revision: generation });
    }
  });
}

export async function probeComments(server: CommentServer, song: Song): Promise<number> {
  observeProfile();
  if (!canShowComments(song)) throw new Error('Not a song');
  const controller = new AbortController();
  probes.add(controller);
  try {
    const page = await fetchComments(server, commentQuery(song), 'hot', 1, undefined, controller.signal);
    if (controller.signal.aborted) throw new Error('Comments account changed');
    return page.total ?? commentCount(page);
  } finally { probes.delete(controller); }
}
