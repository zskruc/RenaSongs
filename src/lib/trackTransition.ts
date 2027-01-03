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

/**
 * Wall-clock overlap in seconds. Smart mode uses existing BPM tags rather
 * than decoding audio on the playback thread. Use full four-beat bars when
 * they fit, otherwise keep the bounded duration. Missing BPM is common.
 */
export function smartOverlapSeconds(maximum: number, outgoingSec: number, incomingSec: number | undefined,
  bpm: number | undefined, rate: number): number {
  if (!(maximum > 0 && outgoingSec > 0 && rate > 0) || ![maximum, outgoingSec, rate].every(Number.isFinite)) return 0;
  const shorter = incomingSec && incomingSec > 0 ? Math.min(outgoingSec, incomingSec) : outgoingSec;
  const limit = Math.min(maximum, shorter / (4 * rate));
  if (limit < 0.5) return 0;
  if (!bpm || bpm < 40 || bpm > 240 || !Number.isFinite(bpm)) return limit;
  const bar = 240 / (bpm * rate);
  const overlap = Math.floor(limit / bar + 1e-9) * bar;
  return overlap >= Math.max(0.5, limit * 0.6) ? Math.min(limit, overlap) : limit;
}
