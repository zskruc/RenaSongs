import type { Song } from '@/api/subsonic';
import type { ShuffleLink } from './listeningTools';

export interface TrackTransition {
  outgoingSec: number;
  incomingSec: number;
  fadeSec: number;
}

export const trackTransitionKey = (from: string, to: string): string => JSON.stringify([from, to]);

export function validTrackTransition(value: TrackTransition, outgoingDuration: number, incomingDuration: number): boolean {
  return Number.isFinite(value.fadeSec) && value.fadeSec >= 1 && value.fadeSec <= 12
    && Number.isFinite(value.outgoingSec) && value.outgoingSec >= 1 && value.outgoingSec + value.fadeSec <= outgoingDuration
    && Number.isFinite(value.incomingSec) && value.incomingSec >= 0 && value.incomingSec + value.fadeSec + 1 <= incomingDuration;
}

/** Only link songs already in the shuffle pool and still playable with a saved fade. */
export function savedShuffleTransitions(songs: readonly Song[], transitions: ReadonlyMap<string, TrackTransition>,
  eligible: (song: Song) => boolean): ShuffleLink[] {
  if (!transitions.size) return [];
  const tracks = new Map<string, Song>();
  for (const song of songs) if (!tracks.has(song.id)) tracks.set(song.id, song);
  const links: ShuffleLink[] = [];
  for (const [key, value] of transitions) {
    let pair: unknown;
    try { pair = JSON.parse(key); } catch { continue; }
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1]) continue;
    const from = tracks.get(pair[0]), to = tracks.get(pair[1]);
    if (value && from && to && validTrackTransition(value, from.duration ?? 0, to.duration ?? 0)
      && eligible(from) && eligible(to)) links.push({ from, to, direction: 'next' });
  }
  return links;
}

/** Keep the manual block in playback order; the last manual song can still lead a saved fade. */
export function shuffleAfterManualTracks(queue: Song[], index: number, queuedCount: number,
  deal: (songs: Song[], lead?: Song, leadIndex?: number) => Song[]): { queue: Song[]; index: number; queuedCount: number } {
  const current = queue[index];
  const pinned = queue.slice(index + 1, index + 1 + queuedCount);
  const anchor = pinned.at(-1);
  if (!current || !anchor) return { queue: deal(queue, current, index), index: 0, queuedCount: 0 };
  const candidates = [anchor, ...queue.slice(0, index), ...queue.slice(index + 1 + pinned.length)];
  return {
    queue: [current, ...pinned.slice(0, -1), ...deal(candidates, anchor, 0)],
    index: 0,
    queuedCount: pinned.length,
  };
}
