import type { Song } from '@/api/subsonic';

/** Resolve an occurrence in the base list before mapping to displayed rows. */
export function currentTrackIndex(
  songs: readonly Song[],
  current: Song | undefined,
  sourceQueue: readonly Song[] | undefined,
  queueIndex: number,
): number {
  if (!current) return -1;
  // As long as this list is the queue, the cursor identifies duplicate entries
  // even when both entries reference the same Song object.
  if (songs === sourceQueue && songs[queueIndex] === current) return queueIndex;
  const exact = songs.indexOf(current);
  return exact >= 0 ? exact : songs.findIndex((song) => song.id === current.id);
}
