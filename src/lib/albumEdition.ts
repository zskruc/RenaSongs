import type { Song } from '@/api/subsonic';

const VERSION_TAGS = ['ALBUMVERSION', 'MUSICBRAINZ_ALBUMCOMMENT', 'MUSICBRAINZ ALBUM COMMENT'];

export function normalizeAlbumEdition(value: unknown): string | undefined {
  return typeof value === 'string' ? value.replace(/\0/g, '').trim() || undefined : undefined;
}

/** Reads explicit album tags in priority order. A track's VERSION is unrelated. */
export function albumEditionFromTags(values: ReadonlyMap<string, string>): string | undefined {
  for (const key of VERSION_TAGS) {
    const value = normalizeAlbumEdition(values.get(key));
    if (value) return value;
  }
  return undefined;
}

export function isAlbumEditionTag(key: string): boolean {
  return VERSION_TAGS.includes(key);
}

export function trackAlbumEdition(song: Pick<Song, 'albumVersion' | 'version'>): string | undefined {
  return normalizeAlbumEdition(song.albumVersion) ?? normalizeAlbumEdition(song.version);
}

/** Existing local album IDs may contain tracks from several editions. */
export function sharedAlbumEdition(songs: readonly Pick<Song, 'albumVersion' | 'version'>[]): string | undefined {
  let edition: string | undefined;
  for (const song of songs) {
    const value = trackAlbumEdition(song);
    if (!value) continue;
    if (edition && edition.toLowerCase() !== value.toLowerCase()) return undefined;
    edition ??= value;
  }
  return edition;
}

export function visibleAlbumEdition(title: string, value: unknown): string | undefined {
  const edition = normalizeAlbumEdition(value);
  if (!edition) return undefined;
  const name = title.normalize('NFKC').toLowerCase().replace(/[\s\])】」』》]+$/u, '');
  const suffix = edition.normalize('NFKC').toLowerCase();
  if (name.endsWith(suffix)) {
    const prefix = name.slice(0, -suffix.length);
    if (!prefix || /[\s\[【(「『《:·\-–—]$/u.test(prefix)) return undefined;
  }
  return edition;
}

export function albumEditionSearchText(title: string, value: unknown): string {
  const edition = visibleAlbumEdition(title, value);
  return edition ? `${title} ${edition}` : title;
}
