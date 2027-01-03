/** App-only retention plans. Matches the keep-at-least-one rule in
 * Primuse's DuplicateCleanupSelectionPolicy, with separate download scope. */
import type { Song } from '@/api/subsonic';
import { duplicateSongBytes, rankDuplicateSongs, type DuplicateSongGroup, type DuplicateStrategy } from './duplicateSongs';
import { hashKey } from './hashKey';

export type DuplicatePlan = DuplicateSongGroup & {
  preferred: string;
  locked: ReadonlySet<string>;
  kept: ReadonlySet<string>;
  remove: Song[];
  bytes: number;
};
export type DuplicateStrategySelection = ReadonlyMap<string, ReadonlySet<string>>;

export function planCopies(group: DuplicateSongGroup, strategy: DuplicateStrategy,
  protectedIds: ReadonlySet<string>, choices?: ReadonlySet<string>): DuplicatePlan {
  const songs = strategy === 'quality' ? group.songs : rankDuplicateSongs(group.songs, strategy);
  const writable = songs.filter(s => !protectedIds.has(s.id));
  const preferred = (writable[0] ?? songs[0]).id;
  const keep = new Set(writable.filter(s => choices?.has(s.id)).map(s => s.id));
  if (!keep.size) keep.add(preferred);
  for (const song of songs) if (protectedIds.has(song.id)) keep.add(song.id);
  const remove = songs.filter(s => !keep.has(s.id));
  return { ...group, songs, preferred, locked: protectedIds, kept: keep, remove,
    bytes: remove.reduce((n, s) => n + duplicateSongBytes(s), 0) };
}

export function toggleCopy(plan: DuplicatePlan, id: string): Set<string> | null {
  if (plan.locked.has(id) || !plan.songs.some(s => s.id === id)) return null;
  const keep = new Set(plan.kept);
  if (!keep.delete(id)) keep.add(id);
  return plan.songs.some(s => keep.has(s.id) && !plan.locked.has(s.id)) ? keep : null;
}

/** Use a song identity in addition to its id: a library may reuse a row id
 * after a rescan. Only the Songs browser filters these rows. */
export interface HiddenCopy { id: string; title: string; artist: string; album: string; seconds: number }
export function hiddenCopy(song: Song): HiddenCopy {
  return { id: song.id, title: song.title, artist: song.artist ?? '', album: song.album ?? '', seconds: Math.floor(song.duration ?? 0) };
}
export function isHiddenSong(song: Song, entries: ReadonlyMap<string, HiddenCopy>) {
  const item = entries.get(song.id);
  return !!item && item.title === song.title && item.artist === (song.artist ?? '') && item.album === (song.album ?? '')
    && item.seconds === Math.floor(song.duration ?? 0);
}

export function ownedAudio(dir: string, song: Song) {
  const prefix = dir + 'files/' + hashKey(song.id);
  return !!dir && !!song.localUri && song.localUri.startsWith(prefix) &&
    /^(?:-\d{1,32})?\.[a-z0-9]{1,10}$/i.test(song.localUri.slice(prefix.length)) && !song.cueSourceId && song.cueStartSec == null;
}

/** Entries with the same audio handle must never become deletion targets.
 * Check ownership against the full catalogue, not only the duplicate groups. */
export function downloadLocks(songs: readonly Song[], files: Record<string, string>, dir: string, busy: Iterable<string>) {
  const seen = new Set<string>(), shared = new Set<string>();
  for (const uri of Object.values(files)) {
    if (seen.has(uri)) shared.add(uri);
    seen.add(uri);
  }
  const locked = new Set(busy);
  for (const song of songs) {
    if (!ownedAudio(dir, song) || files[song.id] !== song.localUri || shared.has(song.localUri!)) locked.add(song.id);
  }
  return locked;
}
