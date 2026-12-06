/**
 * Resolves which artist(s) a song or album can navigate to. A single
 * option navigates directly; multiple (collaborations) opens the picker.
 */
import type { Album, Song } from '@/api/subsonic';

export interface ArtistTarget {
  id: string;
  name: string;
}

/** Display the guest credits on a page that already names an artist. */
export function guestArtistCredit(
  song: Pick<Song, 'artist' | 'artistId' | 'artists'>,
  page: ArtistTarget,
): string | undefined {
  const normalize = (name: string) => name.trim().toLowerCase();
  const pageName = normalize(page.name);
  if (song.artists?.length) {
    let matched = false;
    const guests = song.artists.filter((artist) => {
      const isPageArtist = artist.id ? artist.id === page.id : normalize(artist.name) === pageName;
      matched ||= isPageArtist;
      return !isPageArtist;
    });
    return matched ? guests.map((artist) => artist.name).filter(Boolean).join(', ') || undefined : song.artist;
  }
  const line = song.artist;
  if (!line || (song.artistId && song.artistId !== page.id)) return line;
  if (normalize(line) === pageName) return undefined;
  // Older sources only supply a display string. Drop a complete matching
  // token and otherwise preserve the original name, including its punctuation.
  const names = line.split(/\s+•\s+|,\s+/);
  const guests = names.filter((name) => normalize(name) !== pageName);
  return guests.length === names.length ? line : guests.join(', ') || undefined;
}

/** Navigable artist list, no duplicates or empty ids, remixers last (#215). */
export function artistTargets(
  item: Pick<Song | Album, 'artist' | 'artistId' | 'artists'> & Pick<Song, 'contributors'>,
): ArtistTarget[] {
  let list = (item.artists ?? []).filter((a) => a.id);
  if (list.length === 0 && item.artistId) list = [{ id: item.artistId, name: item.artist ?? '' }];
  const remixers = (item.contributors ?? []).filter((c) => c.role === 'remixer' && c.artist.id);
  const seen = new Set<string>();
  return [...list, ...remixers.map((c) => c.artist)].filter((a) =>
    seen.has(a.id) ? false : (seen.add(a.id), true),
  );
}
