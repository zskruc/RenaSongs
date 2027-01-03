import { hashKey } from '@/lib/localLibrary';
import { getItem, setItem } from '@/lib/storage';
import { profileKeyOf, readAlbumCache, writeAlbumCache } from '@/store/libraries';
import * as Subsonic from './backend';

// ── Multi-library merging (subset mode) ──
//
// The Subsonic API only filters by one library per request, so when multiple
// are active, each is queried and the results are merged here.

/** Shuffles a copy (Fisher-Yates). */
export function shuffled<T>(items: T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Deduplicates by id, keeping the first seen. */
export function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
}

/**
 * How deep into each library a page is served from, rounded up so the pages of
 * an infinite scroll share one fetch instead of triggering one each.
 */
const MERGE_DEPTH = 100;

/**
 * How deep "New releases" reads before deciding which records are the newest.
 *
 * It has to cover a whole year of the library, because that is the granularity
 * the server sorts at: anything short of it is still a slice of the alphabet.
 * One request either way (the endpoint caps a page at 500), so what this really
 * buys is fewer albums to parse on the JS thread, which is the part that was
 * costing on Home (#50).
 */
export const BYYEAR_WINDOW = 250;

// ── Library sizes (for the random pool) ──
//
// The API has no count of its own, but `getArtists` carries `albumCount` per
// artist and takes a library, so one request per library adds up to how many
// albums it holds. Cached well beyond the album lists: this only moves when the
// server scans, not between one shelf and the next.

const LIBRARY_SIZE_TTL_MS = 24 * 60 * 60 * 1000;
/** Each async request retains its own map if the active account changes. */
type SizeLookup = Map<string, LibrarySize>;
let sizes: { key: string; pending: Promise<SizeLookup> } | undefined;

interface LibrarySize {
  at: number;
  count: number;
}

function sizesKey(a: Subsonic.SubsonicAuth): string {
  // Hashed: SecureStore only takes [A-Za-z0-9._-] and a profile key is a URL.
  // Without one (Jellyfin) there is no subset mode either, so the name is only
  // there to keep the map honest.
  return `resonus.librarySizes.${hashKey(profileKeyOf(a) ?? 'none')}`;
}

/** Brings the profile's saved sizes into memory, once. */
function loadLibrarySizes(key: string) {
  if (sizes?.key === key) return sizes;
  const pending = (async () => {
    const values: SizeLookup = new Map();
    try {
      const raw = await getItem(key);
      const saved = raw ? JSON.parse(raw) as Record<string, LibrarySize> : {};
      for (const [id, e] of Object.entries(saved)) {
        if (typeof e?.count === 'number' && typeof e?.at === 'number') values.set(id, e);
      }
    } catch { /* Optional estimate, fetched on demand. */ }
    return values;
  })();
  sizes = { key, pending };
  return sizes;
}

/**
 * Albums in one library, 0 if the server doesn't say.
 *
 * An approximation: a server may report an artist's albums across the whole
 * collection rather than within the asked library, so an artist present in two
 * gets counted twice. It's a weight, not a figure anyone is shown.
 *
 * Kept for a day AND across restarts. `getArtists` returns every artist of the
 * library, which on a big one is not a small answer, and the count only moves
 * when the server scans. In memory alone it was asked again on every cold
 * start, once per library, which is the moment it is least welcome.
 */
async function libraryAlbumCount(a: Subsonic.SubsonicAuth, folderId: string, librarySizes: SizeLookup): Promise<number> {
  const hit = librarySizes.get(folderId);
  if (hit && Date.now() - hit.at < LIBRARY_SIZE_TTL_MS) return hit.count;
  try {
    const artists = await Subsonic.getArtists(a, folderId);
    const count = artists.reduce((n, ar) => n + (ar.albumCount ?? 0), 0);
    librarySizes.set(folderId, { at: Date.now(), count });
    return count;
  } catch {
    return 0;
  }
}

/**
 * How much of the random pool each library contributes.
 *
 * Asking every library for the same amount and shuffling the result is still
 * one turn each, only disguised: the pool itself is what's biased, so no
 * shuffle over it can fix the proportions (issue #39). A library holding a
 * twentieth of the music has to bring a twentieth of the pool.
 *
 * Their share of the total, then, with a floor of one so a small library still
 * turns up now and then, and an equal split as the fallback for a server that
 * doesn't report album counts.
 */
export async function randomDepths(
  a: Subsonic.SubsonicAuth,
  ids: string[],
  pool: number,
): Promise<number[]> {
  const lookup = loadLibrarySizes(sizesKey(a));
  const values = await lookup.pending;
  const counts = await Promise.all(ids.map((id) => libraryAlbumCount(a, id, values)));
  // One write for the whole round, not one per library.
  if (sizes === lookup) void setItem(lookup.key, JSON.stringify(Object.fromEntries(values)));
  const total = counts.reduce((n, c) => n + c, 0);
  if (total <= 0) return ids.map(() => Math.ceil(pool / ids.length));
  return counts.map((c) => Math.max(1, Math.round(pool * (c / total))));
}

/** First `depth` albums of one library, in chunks the endpoint accepts. */
export async function fetchTopAlbums(
  depth: number,
  fetchPage: (size: number, offset: number) => Promise<Subsonic.Album[]>,
): Promise<Subsonic.Album[]> {
  const PAGE = 500; // the endpoint's own cap
  const out: Subsonic.Album[] = [];
  for (let offset = 0; offset < depth; offset += PAGE) {
    const chunk = await fetchPage(Math.min(PAGE, depth - offset), offset);
    out.push(...chunk);
    if (chunk.length < PAGE) break;
  }
  return out;
}

/** Album field each list type is really ordered by, when the server sends it. */
const ALBUM_SORT_FIELD: Partial<
  Record<Subsonic.AlbumListType, 'created' | 'played' | 'playCount' | 'year'>
> = {
  newest: 'created',
  recent: 'played',
  frequent: 'playCount',
};

/**
 * The release date as one comparable number (YYYYMMDD), or -Infinity when the
 * record does not say.
 *
 * A record released this March and one released this November are the same
 * `year`, which is the only thing `getAlbumList2` sorts by: the server breaks
 * that tie with the album name, so "New releases" came out as a slice of the
 * alphabet. The day is in the answer already (OpenSubsonic), and this is what
 * reads it.
 */
function releaseValue(album: Subsonic.Album): number {
  const d = album.originalReleaseDate ?? album.releaseDate;
  if (d?.year) return d.year * 10000 + (d.month ?? 0) * 100 + (d.day ?? 0);
  return album.year != null ? album.year * 10000 : -Infinity;
}

/**
 * Newest release first, and the most recently added of those that came out the
 * same day.
 *
 * Plenty of libraries carry no more than a year per record, and every one of
 * them ties: leaving that tie to the server is what put the alphabet on a shelf
 * that promises new music. Of the two things left to go on, when it was added
 * is the one that tracks what someone would call new; it only ever decides
 * between records of the same date, so the year still comes first.
 */
export function byRelease(a: Subsonic.Album, b: Subsonic.Album): number {
  const diff = releaseValue(b) - releaseValue(a);
  if (diff) return Number.isNaN(diff) ? 0 : diff;
  return albumSortValue(b, 'created') - albumSortValue(a, 'created') || 0;
}

/** The field as a number (dates become timestamps) to sort descending by.
 *  Missing sinks to the bottom instead of jumping to the top. */
function albumSortValue(
  album: Subsonic.Album,
  field: 'created' | 'played' | 'playCount' | 'year',
): number {
  const v = album[field];
  if (v == null) return -Infinity;
  return typeof v === 'number' ? v : (Date.parse(v) || -Infinity);
}

/**
 * Merges per-library lists (each already sorted by the server according to
 * `type`) into ONE list ordered as if the libraries didn't exist.
 *
 * This used to interleave round-robin whenever the album carried no sort key,
 * which is what "recently added" and friends fell into. With libraries of very
 * different sizes that is badly wrong: a tiny library that hasn't changed in a
 * year still takes every other slot, so it crowds out a big one and the same
 * old albums come back forever (issue #39). Albums do carry `created`, and
 * `played`/`playCount` on OpenSubsonic servers, so the merge sorts by those.
 *
 * Round-robin stays as the fallback for a server that sends none of it: with
 * nothing to order by, alternating is still fairer than piling one library
 * ahead of the rest.
 */
function mergeAlbums(perFolder: Subsonic.Album[][], type: Subsonic.AlbumListType): Subsonic.Album[] {
  if (type === 'alphabeticalByName') {
    return dedupeById(perFolder.flat()).sort((a, b) => a.name.localeCompare(b.name));
  }
  if (type === 'alphabeticalByArtist') {
    return dedupeById(perFolder.flat()).sort(
      (a, b) => (a.artist ?? '').localeCompare(b.artist ?? '') || a.name.localeCompare(b.name),
    );
  }
  if (type === 'starred') {
    return dedupeById(perFolder.flat()).sort((a, b) => (b.starred ?? '').localeCompare(a.starred ?? ''));
  }
  const all = dedupeById(perFolder.flat());
  // Random has no order to respect: one shuffle over everything. Interleaving
  // per-library shuffles would still hand out one turn each — and so would
  // shuffling a pool built with the same amount from each, which is why the
  // pool comes weighted by library size (see `randomDepths`).
  if (type === 'random') return shuffled(all);
  if (type === 'byYear') return all.sort(byRelease);
  const field = ALBUM_SORT_FIELD[type];
  if (field && all.some((al) => al[field] != null)) {
    return all.sort((a, b) => {
      const diff = albumSortValue(b, field) - albumSortValue(a, field);
      // Two albums with nothing to compare: -Infinity minus itself is NaN,
      // which would leave the sort undefined.
      return Number.isNaN(diff) ? 0 : diff;
    });
  }
  // Round-robin interleaving, preserving each library's internal order.
  const interleaved: Subsonic.Album[] = [];
  const max = Math.max(0, ...perFolder.map((f) => f.length));
  for (let i = 0; i < max; i++) {
    for (const folder of perFolder) {
      if (folder[i]) interleaved.push(folder[i]);
    }
  }
  return dedupeById(interleaved);
}

/** Uses the same release dates and metadata ordering for a complete favorite list. */
export function orderAlbums(albums: Subsonic.Album[], type: Subsonic.AlbumListType): Subsonic.Album[] {
  return mergeAlbums([albums], type);
}

/**
 * Serves a page of the merged list from multiple libraries. The full list
 * is cached for a while to avoid redoing the work on each page of the
 * infinite scroll.
 */
export async function mergedAlbumPage(
  a: Subsonic.SubsonicAuth,
  cacheBase: string,
  type: Subsonic.AlbumListType,
  ids: string[],
  size: number,
  offset: number,
  fetchOne: (id: string, size: number, offset: number) => Promise<Subsonic.Album[]>,
): Promise<Subsonic.Album[]> {
  // Only as deep as the page needs. Every library comes back sorted the same
  // way, so the first N of each is guaranteed to contain the first N of the
  // merge — there is no need to walk them whole, which is what this did: to
  // show twenty albums on Home it paginated every library to its end, one
  // request per 500 albums, per library, on every shelf (#50).
  //
  // The first page asks for exactly what it shows. Rounding it up to a hundred
  // is what makes the pages of an infinite scroll share one fetch, and that is
  // worth it once someone is scrolling — but everyone pays the first page, on
  // every shelf, on every cold start. On Home that was six requests of a
  // hundred albums each, per shelf, to put twenty on screen, and all of it
  // parsed on the JS thread.
  const depth = Math.max(
    offset === 0 ? size : Math.ceil((offset + size) / MERGE_DEPTH) * MERGE_DEPTH,
    // "New releases" is sorted here, not by the server, so each library has to
    // hand over enough of its newest year for that sort to mean anything.
    type === 'byYear' ? BYYEAR_WINDOW : 0,
  );
  const cacheKey = `${cacheBase}|${profileKeyOf(a)}|${ids.join(',')}|${depth}`;
  let all = readAlbumCache<Subsonic.Album>(cacheKey);
  if (!all) {
    // Same total as the flat depth, split by size instead of equally: for the
    // sorted lists the field decides and taking the first N of each is enough,
    // but a shuffle can only be as fair as the pool it shuffles.
    const depths =
      type === 'random'
        ? await randomDepths(a, ids, depth * ids.length)
        : ids.map(() => depth);
    const perFolder = await Promise.all(
      ids.map((id, i) => fetchTopAlbums(depths[i], (s, o) => fetchOne(id, s, o))),
    );
    all = mergeAlbums(perFolder, type);
    writeAlbumCache(cacheKey, all);
  }
  return all.slice(offset, offset + size);
}
