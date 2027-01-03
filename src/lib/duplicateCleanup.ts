import { captureCustomizationOwner, type CustomizationScope } from './localCustomizations';
import { activeServerDir, fileSize, useDownloads } from '@/store/downloads';
import { usePlayerStore } from '@/store/player';
import { useLibraries } from '@/store/libraries';
import { songsByIds } from './downloadsDb';
import { downloadLocks, hiddenCopy, ownedAudio, type DuplicatePlan, type HiddenCopy } from './duplicateSelection';
import { updateHiddenCopies } from './hiddenDuplicates';
import { queryClient } from './query';
import { hashKey } from './hashKey';

export type DuplicateAction =
  | { mode: 'restore'; copies: HiddenCopy[] }
  | { mode: 'hide' | 'remove'; plans: DuplicatePlan[] };
export interface CleanupState {
  scope: CustomizationScope;
  mode: DuplicateAction['mode'];
  total: number;
  done: number;
  succeeded: number;
  status: 'running' | 'cancelled' | 'finished' | 'failed';
}
let snapshot: CleanupState | undefined;
let pending: AbortController | undefined;
const listeners = new Set<() => void>();
export const cleanupSnapshot = () => snapshot;
export function subscribeCleanup(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
function publish(next?: CleanupState) {
  snapshot = next;
  for (const notify of listeners) notify();
}
export function dismissCleanup() { if (!pending) publish(); }
export function cancelCleanup() { pending?.abort(); }

export function inUseCopyIds() {
  const state = useDownloads.getState();
  const ids = new Set(usePlayerStore.getState().queue.map(s => s.id));
  for (const entry of state.queue) {
    if (['queued', 'downloading', 'paused'].includes(entry.status)) ids.add(entry.song.id);
  }
  return ids;
}

/** Confirm ownership, immutable membership, and a playable, retained downloaded
 * copy just before removal. Never hand loose file paths to the filesystem. */
async function removeBatch(groups: DuplicatePlan[], dir: string, current: () => boolean): Promise<number> {
  const songs = groups.flatMap(g => g.songs);
  const live = await songsByIds(dir, songs.map(s => s.id));
  if (!current() || activeServerDir() !== dir) return 0;
  const checked = new Set<string>();
  const candidates: DuplicatePlan[] = [];
  for (const group of groups) {
    if (!current()) return 0;
    const intact = group.songs.every(song => {
      const row = live.get(song.id);
      return row && row.localUri === song.localUri && row.dlBytes === song.dlBytes && row.dlBitRate === song.dlBitRate &&
        row.title === song.title && row.artist === song.artist && row.album === song.album && row.duration === song.duration &&
        (group.locked.has(song.id) || ownedAudio(dir, row));
    });
    if (!intact) continue;
    const keeper = group.songs.find(s => group.kept.has(s.id) && !group.locked.has(s.id));
    if (!keeper?.localUri) continue;
    const bytes = await fileSize(keeper.localUri);
    if (!bytes || (keeper.dlBytes && keeper.dlBytes !== bytes)) continue;
    checked.add(keeper.id);
    candidates.push(group);
  }
  if (!current() || activeServerDir() !== dir) return 0;
  const state = useDownloads.getState();
  if (!state.hydrated || state.libraryTask) return 0;
  const locked = downloadLocks(songs, state.files, dir, inUseCopyIds());
  const ids: string[] = [];
  for (const group of candidates) {
    if (!group.songs.some(s => checked.has(s.id) && !locked.has(s.id) && group.kept.has(s.id))) continue;
    for (const song of group.remove) {
      if (!group.kept.has(song.id) && !locked.has(song.id) && group.songs.includes(song)) ids.push(song.id);
    }
  }
  if (!ids.length) return 0;
  return state.deleteSongs(ids);
}

/** A confirmed job belongs to the library and survives closing the settings page.
 * Only one runs at once. Cancel interrupts between download batches, or rolls
 * back the whole visibility transaction. */
export async function startCleanup(scope: CustomizationScope, action: DuplicateAction) {
  if (pending) return;
  const folders = useLibraries.getState().disabled;
  const controller = new AbortController();
  const current = captureCustomizationOwner(scope, () => !controller.signal.aborted && useLibraries.getState().disabled === folders);
  const total = action.mode === 'restore' ? action.copies.length : action.plans.reduce((n, p) => n + p.remove.length, 0);
  if (!current() || !total) return;
  pending = controller;
  let done = 0, succeeded = 0;
  const update = (status: CleanupState['status']) => publish({ scope, mode: action.mode, total, done, succeeded, status });
  update('running');
  let failed = false;
  try {
    if (action.mode === 'remove') {
      const dir = activeServerDir();
      if (!dir) throw new Error('No active downloads');
      for (let i = 0; i < action.plans.length && current(); i += 32) {
        const batch = action.plans.slice(i, i + 32);
        succeeded += await removeBatch(batch, dir, current);
        done += batch.reduce((n, p) => n + p.remove.length, 0);
        update('running');
      }
    } else {
      const copies = action.mode === 'restore' ? action.copies : action.plans.flatMap(p => p.remove.map(hiddenCopy));
      await updateHiddenCopies(scope, copies, action.mode === 'restore', current, n => { done = n; update('running'); });
      succeeded = total;
      await queryClient.invalidateQueries({ queryKey: ['hiddenCopies', hashKey(scope.profile), scope.source] });
    }
  } catch { failed = true; }
  finally {
    pending = undefined;
    update(succeeded === total ? 'finished' : !current() ? 'cancelled' : failed ? 'failed' : 'finished');
  }
}
