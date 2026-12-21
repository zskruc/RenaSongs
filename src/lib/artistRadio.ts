import type { Song } from '@/api/subsonic';
import { songContentKind } from './contentKind';
import { recommendationSong } from './dailyRecommendations';
import { MAX_UNTAGGED_RADIO_TRACKS, musicGenreTags, radioTrackAffinity } from './musicAffinity';

export const ARTIST_RADIO_LIMIT = 9;
export const ARTIST_RADIO_AGE = 24 * 60 * 60 * 1000;
const TRACK_LIMIT = 36;
const MIN_RADIO_TRACKS = 12;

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
export function artistRadioTracks(own: readonly Song[], similar: readonly Song[], options: {
  related?: readonly { id?: string; name?: string }[];
  eligible?: (song: Song) => boolean;
} = {}): Song[] {
  const eligible = options.eligible ?? ((song) => songContentKind(song) === 'music');
  const seeds = own.filter(eligible);
  const affinity = radioTrackAffinity(musicGenreTags(seeds), seeds, options.related);
  const tracks: Song[] = [];
  const untagged: Song[] = [];
  const seen = new Set<string>();
  const append = (raw?: Song) => {
    if (!raw || !eligible(raw)) return;
    const song = recommendationSong(raw);
    if (!song || seen.has(song.id)) return;
    seen.add(song.id);
    tracks.push(song);
  };
  for (let index = 0; index < Math.max(own.length, similar.length) && tracks.length < TRACK_LIMIT; index++) {
    append(own[index]);
    const related = similar[index];
    if (tracks.length >= TRACK_LIMIT || !related) continue;
    const tier = affinity(related);
    if (tier === 'primary') append(related);
    if (tier === 'untagged') untagged.push(related);
  }
  const fallbackLimit = Math.min(MIN_RADIO_TRACKS, tracks.length + MAX_UNTAGGED_RADIO_TRACKS);
  for (const song of untagged) {
    if (tracks.length >= fallbackLimit) break;
    append(song);
  }
  return tracks;
}
