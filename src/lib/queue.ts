/**
 * Queue rules as pure functions, so `test/queue.test.ts` can check them. The
 * "queued" block is what Play next added: `queuedCount` songs right after the
 * current one.
 */
import type { Song } from '@/api/subsonic';

export type RepeatMode = 'off' | 'all' | 'one';

export interface QueueState {
  queue: Song[];
  index: number;
  queuedCount: number;
}

/** A metadata refresh can replace the array while a drop is settling. */
export function sameQueueOrder(previous: readonly Song[], current: readonly Song[]): boolean {
  return previous === current || (previous.length === current.length && previous.every((song, index) => {
    const next = current[index];
    return song.id === next.id && song.url === next.url
      && song.queued === next.queued && song.fromMix === next.fromMix;
  }));
}

/** A song added by hand: loses the mix mark, gets the queued one. */
export function handAdded(song: Song): Song {
  const { fromMix: _fromMix, ...rest } = song;
  return { ...rest, queued: true };
}

/** Without either mark, for when the blocks they name are gone. */
export function unmarked(song: Song): Song {
  if (!song.fromMix && !song.queued) return song;
  const { fromMix: _fromMix, queued: _queued, ...rest } = song;
  return rest;
}

/** Fisher-Yates on a copy. */
export function dealt<T>(list: T[], random: () => number = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Add to queue: at the very end (#184). */
export function appendEnd(queue: Song[], songs: Song[]): Song[] {
  return queue.concat(songs.map(handAdded));
}

/** Play next: append to the block immediately after the current song. */
export function insertNext(st: QueueState, songs: Song[]): QueueState {
  const at = Math.min(st.index + 1 + st.queuedCount, st.queue.length);
  return {
    queue: st.queue.slice(0, at).concat(songs.map(handAdded), st.queue.slice(at)),
    index: st.index,
    queuedCount: st.queuedCount + songs.length,
  };
}

export interface Removal {
  state: QueueState;
  /** The caller has to load the song now at `state.index`. */
  wasCurrent: boolean;
  inQueuedBlock: boolean;
}

/** Null if `at` is out of range. An empty result means reset the player. */
export function removeFrom(st: QueueState, at: number): Removal | null {
  const { queue, index, queuedCount } = st;
  if (at < 0 || at >= queue.length) return null;
  const next = queue.filter((_, i) => i !== at);
  if (at === index) {
    // The next one plays, which consumes one of the block.
    return {
      state: { queue: next, index: Math.min(index, next.length - 1), queuedCount: Math.max(0, queuedCount - 1) },
      wasCurrent: true,
      inQueuedBlock: false,
    };
  }
  const inQueuedBlock = at > index && at <= index + queuedCount;
  return {
    state: { queue: next, index: at < index ? index - 1 : index, queuedCount: inQueuedBlock ? queuedCount - 1 : queuedCount },
    wasCurrent: false,
    inQueuedBlock,
  };
}

/** Undo for a `removeFrom` that was not the current song. */
export function restoreRemoved(st: QueueState, at: number, song: Song, inQueuedBlock: boolean): QueueState {
  const queue = [...st.queue];
  queue.splice(at, 0, song);
  return {
    queue,
    index: st.index >= at ? st.index + 1 : st.index,
    queuedCount: inQueuedBlock ? st.queuedCount + 1 : st.queuedCount,
  };
}

/**
 * Null for a move that is not one. Within what is coming, dragging into the
 * block joins it and out of it leaves it; touching the current song or what
 * played dissolves it.
 */
export function moveIn(st: QueueState, from: number, to: number): QueueState | null {
  const { queue, index, queuedCount } = st;
  if (from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) return null;
  const next = [...queue];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  let newIndex = index;
  if (from === index) newIndex = to;
  else if (from < index && to >= index) newIndex = index - 1;
  else if (from > index && to <= index) newIndex = index + 1;
  let newQueuedCount = 0;
  if (from > index && to > index) {
    const fromQueued = from - (index + 1) < queuedCount;
    const toQueued = to - (index + 1) < queuedCount;
    newQueuedCount = Math.max(0, queuedCount + (!fromQueued && toQueued ? 1 : 0) - (fromQueued && !toQueued ? 1 : 0));
  }
  return { queue: next, index: newIndex, queuedCount: newQueuedCount };
}

/** At the end there is nothing for a Play command on the native item to resume. */
export function songOver(state: { isPlaying: boolean; isBuffering?: boolean; positionSec: number; durationSec: number }): boolean {
  return !state.isPlaying && !state.isBuffering && state.durationSec > 0
    && state.positionSec >= state.durationSec - 0.3;
}

export function queueUsesSource(
  state: QueueState & { sourceHref: string | null; repeat: RepeatMode; isPlaying: boolean; isBuffering?: boolean; positionSec: number; durationSec: number },
  href: string | undefined,
): boolean {
  if (!href || state.sourceHref !== href || !state.queue[state.index]) return false;
  if (state.index === state.queue.length - 1 && songOver(state)) return false;
  if (state.repeat === 'all') return true;
  for (let i = state.index; i < state.queue.length; i++) {
    if (!state.queue[i].queued && !state.queue[i].fromMix) return true;
  }
  return false;
}

/** Prefer the stopped occurrence, then the next playable one, then wrap once. */
export function resumableAt(queue: readonly Song[], stopped: number, playable: (song: Song) => boolean): number {
  const following = queue.findIndex((song, i) => i >= stopped && playable(song));
  return following >= 0 ? following : queue.findIndex(playable);
}

/** Advancing by one consumes one of the block; any other jump dissolves it. */
export function queuedAfterMove(st: Pick<QueueState, 'index' | 'queuedCount'>, next: number): number {
  if (next === st.index || st.queuedCount === 0) return st.queuedCount;
  return next === st.index + 1 ? st.queuedCount - 1 : 0;
}

/** Null at the end. Repeat all wraps to the current one too, so a lone
 *  playable song repeats. */
export function nextPlayable(
  queue: Song[],
  index: number,
  repeat: RepeatMode,
  ok: (i: number) => boolean = () => true,
): number | null {
  for (let i = index + 1; i < queue.length; i++) if (ok(i)) return i;
  if (repeat === 'all') for (let i = 0; i <= index; i++) if (ok(i)) return i;
  return null;
}

/** Previous stays in the current list and never wraps. */
export function previousPlayable(index: number, ok: (index: number) => boolean): number | null {
  for (let i = index - 1; i >= 0; i--) if (ok(i)) return i;
  return null;
}

/** The current song goes first, or with `keepHead` (UPnP, whose indices must
 *  not move) only what is coming is dealt. */
export function shuffleOn(
  queue: Song[],
  index: number,
  keepHead: boolean,
  deal: (l: Song[]) => Song[] = dealt,
): { queue: Song[]; index: number } {
  const current = queue[index];
  if (keepHead && current) {
    return { queue: [...queue.slice(0, index + 1), ...deal(queue.slice(index + 1))].map(unmarked), index };
  }
  const rest = deal(queue.filter((_, i) => i !== index));
  return { queue: (current ? [current, ...rest] : rest).map(unmarked), index: 0 };
}

export function indexInOriginal(original: Song[], current: Song): number {
  return Math.max(0, original.findIndex((s) => s.id === current.id));
}
