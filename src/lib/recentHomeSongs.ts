import type { Song } from '@/api/subsonic';
import type { HistoryEntry } from '@/store/playHistory';
import { songContentKind } from './contentKind';
import { homeShelfItemLimit } from './homeShelfLimits';

/** The existing on-device ledger is already newest first. Keep original Song
 * objects so a playback tick or artwork update cannot turn into a new query. */
export function recentHomeSongs(entries: readonly HistoryEntry[], limit?: number): Song[] {
  const seen = new Set<string>(), songs: Song[] = [];
  const count = homeShelfItemLimit('recentSongs', limit);
  for (const entry of entries) {
    const song = entry.song;
    if (!song.id || seen.has(song.id) || songContentKind(song) !== 'music' || song.url && !song.vod) continue;
    seen.add(song.id); songs.push(song);
    if (songs.length >= count) break;
  }
  return songs;
}
