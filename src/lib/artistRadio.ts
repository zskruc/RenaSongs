import type { Song } from '@/api/subsonic';
import { songContentKind } from './contentKind';
import { recommendationSong } from './dailyRecommendations';

export const ARTIST_RADIO_LIMIT = 9;
export const ARTIST_RADIO_AGE = 24 * 60 * 60 * 1000;
const TRACK_LIMIT = 36;

export interface ArtistRadioSeed {
  key: string;
  name: string;
  artistId?: string;
  song: Song;
}

export function artistRadioKey(name: string, artistId?: string): string {
  return artistId ? `id:${artistId}` : `name:${name.trim().normalize('NFKC').toLowerCase()}`;
}

/** Keep the seed artist up front, then alternate familiar and similar tracks. */
export function artistRadioTracks(own: readonly Song[], similar: readonly Song[]): Song[] {
  const tracks: Song[] = [];
  const seen = new Set<string>();
  const append = (raw?: Song) => {
    if (!raw || songContentKind(raw) !== 'music') return;
    const song = recommendationSong(raw);
    if (!song || seen.has(song.id)) return;
    seen.add(song.id);
    tracks.push(song);
  };
  for (let index = 0; index < Math.max(own.length, similar.length) && tracks.length < TRACK_LIMIT; index++) {
    append(own[index]);
    if (tracks.length < TRACK_LIMIT) append(similar[index]);
  }
  return tracks;
}
