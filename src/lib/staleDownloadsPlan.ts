import type { Album, Song } from '@/api/subsonic';

const normalize = (value?: string) => (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export interface DownloadedAlbumMove {
  from: string;
  to: string;
  songs: { from: string; to: string; localUri: string }[];
}

function sameAlbum(old: Album, fresh: Album): boolean {
  const artist = old.artistId && fresh.artistId
    ? old.artistId === fresh.artistId
    : !!normalize(old.artist) && normalize(old.artist) === normalize(fresh.artist);
  return !!old.name && normalize(old.name) === normalize(fresh.name) && artist
    && normalize(old.version) === normalize(fresh.version)
    && (!old.year || !fresh.year || old.year === fresh.year);
}

export function findStaleAlbum(old: Album, results: Album[], searchLimit: number): Album | undefined {
  // A truncated search may hide a second pressing of the record.
  if (results.length >= searchLimit) return;
  const matches = results.filter((album) => sameAlbum(old, album));
  if (matches.length === 1 && matches[0].id !== old.id) return matches[0];
}

export function planStaleAlbum(
  old: Album, before: Song[], fresh: Album, after: Song[], downloaded: Readonly<Record<string, string>>,
): DownloadedAlbumMove | 'duplicate' | undefined {
  if (!fresh.id || fresh.id === old.id || !sameAlbum(old, fresh) || !before.length) return;
  const trackKey = (song: Song) => `${song.discNumber ?? 1}|${song.track}|${normalize(song.title)}`;
  const tracks = new Map<string, Song | null>();
  for (const song of after) {
    const key = trackKey(song);
    tracks.set(key, tracks.has(key) ? null : song);
  }
  const used = new Set<string>();
  const songs: DownloadedAlbumMove['songs'] = [];
  let duplicate = false;
  for (const song of before) {
    const match = tracks.get(trackKey(song));
    const uri = downloaded[song.id];
    if (song.albumId !== old.id || !song.track || !song.title || !uri || !match?.id
      || match.id === song.id || match.albumId && match.albumId !== fresh.id || used.has(match.id)
      || !song.duration || !match.duration || Math.abs(song.duration - match.duration) > 2
      || song.musicBrainzId && match.musicBrainzId && song.musicBrainzId !== match.musicBrainzId) return;
    duplicate ||= !!downloaded[match.id];
    used.add(match.id);
    songs.push({ from: song.id, to: match.id, localUri: uri });
  }
  return duplicate ? 'duplicate' : { from: old.id, to: fresh.id, songs };
}
