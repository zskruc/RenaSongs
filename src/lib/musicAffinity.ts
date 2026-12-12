import type { Song } from '@/api/subsonic';

const normalize = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

/** Preserve the server's spelling for queries; compare normalized tags. */
export function musicGenreTags(songs: readonly Song[]): string[] {
  const tags = new Map<string, string>();
  for (const song of songs) {
    for (const name of [song.genre, ...(song.genres ?? []).map((genre) => genre.name)]) {
      if (!name) continue;
      const key = normalize(name);
      if (key && !tags.has(key)) tags.set(key, name.trim());
    }
  }
  return [...tags.values()];
}

type ArtistIdentity = { id?: string; name?: string };

function artistsOf(song: Song): readonly ArtistIdentity[] {
  return [{ id: song.artistId, name: song.artist }, ...(song.artists ?? [])];
}

/** An artist or a genre in common is enough. For catalogs without genre tags,
 * keep the server's similarity results eligible, as upstream does. */
export function musicAffinity(seeds: readonly Song[], related: readonly ArtistIdentity[] = []): (song: Song) => boolean {
  const genres = new Set(musicGenreTags(seeds).map(normalize));
  if (!genres.size) return () => true;
  const ids = new Set<string>(), names = new Set<string>();
  for (const artist of [...seeds.flatMap(artistsOf), ...related]) {
    if (artist.id) ids.add(artist.id);
    const name = artist.name && normalize(artist.name);
    if (name) names.add(name);
  }
  return (song) => artistsOf(song).some(({ id, name }) => !!((id && ids.has(id)) || (name && names.has(normalize(name)))))
    || musicGenreTags([song]).some((genre) => genres.has(normalize(genre)));
}
