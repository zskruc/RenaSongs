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
