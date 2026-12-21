import type { Song } from '@/api/subsonic';

const VERSION_TAGS = ['ALBUMVERSION', 'MUSICBRAINZ_ALBUMCOMMENT', 'MUSICBRAINZ ALBUM COMMENT'];

export type AlbumEditionDisplay = 'inline' | 'below' | 'hidden';

export function normalizeAlbumEditionDisplay(value: unknown): AlbumEditionDisplay {
  return value === 'inline' || value === 'hidden' ? value : 'below';
}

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

/** Move only a bracketed suffix that matches the album's explicit version. */
export function albumEditionPresentation(title: string, value: unknown, display: AlbumEditionDisplay) {
  const edition = normalizeAlbumEdition(value);
  if (!edition) return { title };
  const extra = visibleAlbumEdition(title, edition);
  if (display === 'inline') return { title: extra ? `${title} (${extra})` : title };

  const trailing = /^(.*?)(?:\(([^()]*)\)|（([^（）]*)）|\[([^\[\]]*)\]|【([^【】]*)】)\s*$/u.exec(title);
  const base = trailing?.[1].trimEnd();
  const suffix = trailing?.slice(2).find((part) => part !== undefined)?.trim();
  if (base && suffix?.normalize('NFKC').toLowerCase() === edition.normalize('NFKC').toLowerCase()) {
    return { title: base, edition: display === 'below' ? edition : undefined };
  }
  return { title, edition: display === 'below' ? extra : undefined };
}
