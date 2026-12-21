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

export const MAX_UNTAGGED_RADIO_TRACKS = 2;

/** A radio with known styles can use an untagged song only as a fallback. */
export function radioTrackAffinity(
  genres: readonly string[], seeds: readonly Song[], related: readonly ArtistIdentity[] = [],
): (song: Song) => 'primary' | 'untagged' | null {
  const styles = new Set(genres.map(normalize));
  if (!styles.size) return () => 'primary';

  const ids = new Set<string>(), names = new Set<string>(), namesWithoutId = new Set<string>();
  for (const { id, name } of [...seeds.flatMap(artistsOf), ...related]) {
    if (id) ids.add(id);
    if (!name) continue;
    const key = normalize(name);
    if (!key) continue;
    names.add(key);
    if (!id) namesWithoutId.add(key);
  }
  return (song) => {
    const tags = musicGenreTags([song]);
    if (tags.length) return tags.some((tag) => styles.has(normalize(tag))) ? 'primary' : null;

    // Prefer IDs when both sides have them so unrelated namesakes stay out.
    const belongs = artistsOf(song).some(({ id, name }) => {
      if (id && ids.has(id)) return true;
      return !!name && (id ? namesWithoutId : names).has(normalize(name));
    });
    return belongs ? 'untagged' : null;
  };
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
