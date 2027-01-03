import type { Song } from '@/api/subsonic';
import type { ListeningContentKind } from './contentKind';

export const MUSIC_PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const SPOKEN_PLAYBACK_SPEEDS = [...MUSIC_PLAYBACK_SPEEDS, 2.25, 2.5, 3] as const;

/** One record per subscription or album. Untagged spoken files keep their own settings. */
export function spokenPlaybackKey(song: Song | null | undefined, kind: ListeningContentKind): string | undefined {
  if (!song || kind === 'music' || (song.url && !song.vod && !song.cueSourceId)) return undefined;
  if (song.podcastChannelId) return song.podcastChannelId;
  const owner = song.albumId || (song.album ? JSON.stringify([song.album, song.albumArtist ?? song.artist]) : song.id);
  return JSON.stringify([kind, song.albumId ? 'album' : song.album ? 'tag' : 'track', owner]);
}

// Delay and rewind in seconds. Log interpolation makes short breaks matter
// without turning a long break into an unbounded seek.
const REWIND_STEPS = [[5, 0], [15, 2], [60, 5], [600, 15], [3600, 30], [28800, 120], [259200, 300]] as const;

export function spokenResumePosition(position: number, awaySec: number, limitSec: number, floor: number, slept: boolean) {
  if (!Number.isFinite(position) || position <= 0 || !Number.isFinite(limitSec) || limitSec <= 0
    || !Number.isFinite(awaySec) || awaySec < 0) return position;
  let amount = 0;
  for (let i = 1; i < REWIND_STEPS.length; ++i) {
    const [start, from] = REWIND_STEPS[i - 1];
    const [end, to] = REWIND_STEPS[i];
    if (awaySec <= start) break;
    amount = awaySec >= end ? to : from + (to - from) * Math.log(awaySec / start) / Math.log(end / start);
    if (awaySec <= end) break;
  }
  const back = Math.min(limitSec, Math.max(slept ? 30 : 0, Math.round(amount)));
  const first = Number.isFinite(floor) ? Math.max(0, floor) : 0;
  return Math.min(position, Math.max(first, position - back));
}
