/**
 * Offline downloads (server → device).
 *
 * Files go to the app's private storage
 * (`documentDirectory/downloads/<server hash>/`) together with metadata
 * already known from the server (title, artist, album, ids, cover). The server
 * account can use its catalog offline. Local profiles read their selected
 * device or folder source independently.
 *
 * Ids are kept as-is from the server (song and album), which enables the ↓ badge
 * on their own profile and, in the future, deferred scrobbling or re-download at
 * another quality. The artist id is normalized to the local key (`normKey(name)`)
 * so artists merge with those from scanning.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import { create } from 'zustand';
import { AppState, Platform } from 'react-native';

import {
  COVER,
  coverArtUrl,
  downloadUrl,
  getAlbum,
  getSong,
  getLyrics,
  getLyricsBySongId,
  streamUrl,
  type Album,
  type Artist,
  type Song,
  type SongLyrics,
  type SubsonicAuth,
} from '@/api/backend';
import { tg } from '@/i18n';
import { transcodeTarget } from '@/lib/audioQuality';
import {
  forgetCover,
  hashKey,
  normKey,
  registerCover,
  replaceCover,
  UNKNOWN_ARTIST,
} from '@/lib/localLibrary';
import { serializeLrc } from '@/lib/lrc';
import { saveLyricCandidate, indexSongLyrics } from '@/lib/lyricLibraryDb';
import { siblingLrcUri } from '@/lib/localLyrics';
import * as Db from '@/lib/downloadsDb';
import { acceptsRange, audioExtension, audioPart, finalAudioPath, inspectCheckpoint, reconcileMusicFiles, type Checkpoint } from '@/lib/downloadFiles';
import type { DlAlbum } from '@/lib/downloadsDb';
import { netTally, note, timed } from '@/lib/perfLog';
import { createDownloadFailureReporter } from '@/lib/downloadFailure';
import { queryClient } from '@/lib/query';
import { primaryUrl } from '@/lib/serverUrls';
import { useAuthStore } from './auth';
import { useLibraryMirror } from './libraryMirror';
import { useSettings } from './settings';
import { useToast } from './toast';
import { createDownloadQueue, DownloadInterrupted, type DownloadContext, type DownloadQueueActivity } from '@/lib/downloadQueue';
import { acquireBackgroundWork, type BackgroundWorkLease, type BackgroundWorkProgress } from '@/lib/backgroundWork';
import { useNetworkType } from './networkType';
import type { DownloadsCatalog, DownloadsState, GroupProgress } from '@/lib/downloads/types';
import { toLocalSong, toLocalAlbum } from '@/lib/downloads/catalogRows';

export type { DownloadsCatalog } from '@/lib/downloads/types';
export type { DownloadQueueItem } from '@/lib/downloadQueue';

const ROOT_DIR = FileSystem.documentDirectory + 'downloads/';

// ── How much of the server we take at once ──────────────────────────────────
// The limit used to be three per group, and a group is not the unit anybody
// cares about: a discography downloading while an auto-download playlist
// reconciles was two groups, so six songs at a time, and on a server that
// transcodes each one that is six ffmpeg processes (#83). These slots are the
// whole app's budget, whatever is downloading and however it started.

/**
 * A server saying "not now" is not a song that cannot be downloaded, and until
 * now it was counted as one: whatever the server refused was skipped and
 * reported as failed at the end (#83). Three attempts, backing off in between.
 */
const ATTEMPTS = 3;
const RETRY_PAUSE_MS = 1500;

/** Is this worth trying again, or is the answer going to be the same? */
function worthRetrying(status: number | undefined): boolean {
  // No response at all (the network went away mid-transfer), too many requests,
  // or the server having a bad time. A 404 will still be a 404.
  return status === undefined || status === 429 || status >= 500;
}

class TransferError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly transcodeRefused = false,
  ) {
    super(message);
  }
}
export function serverDir(auth: SubsonicAuth): string {
  // PRIMARY URL, not the active one: when switching networks the active one
  // changes, and with it this directory, hiding downloads. The primary
  // identifies the profile.
  return `${ROOT_DIR}${hashKey(`${primaryUrl(auth)}|${auth.username}`)}/`;
}

/**
 * Serializes deletes and clears against each other. The catalog itself no
 * longer needs it: SQLite is the one keeping writes consistent.
 */
let catalogLock: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = catalogLock.then(fn);
  catalogLock = run.catch(() => {});
  return run;
}

const clearing = new Set<string>();

// ── Active account's catalog, cached in memory ───────────────────────────

/** The albums and artists, which every offline screen needs. */
let cachedShelf: Omit<DownloadsCatalog, 'songs'> | null = null;
/**
 * The read in flight, if there is one.
 *
 * Six screens ask for this within the same second of a cold start, and none of
 * them had anything to wait on: each saw an empty cache and read the whole
 * shelf again. On a big library that is six times the same two hundred
 * milliseconds. Now the first one reads and the rest wait for it.
 */
let shelfReading: { dir: string; work: Promise<Omit<DownloadsCatalog, 'songs'>> } | null = null;
/** Same, for the songs, which cost twenty times more. */
let songsReading: { dir: string; work: Promise<Song[]> } | null = null;
let cachedForDir: string | null = null;
/** Every song, which only the screens that resolve ids need. Kept apart from
 *  the shelf because it is twenty times the size and comes at twenty times the
 *  cost (see `getDownloadsCatalog`). */
let cachedSongs: Song[] | null = null;
let cachedSongsDir: string | null = null;
/** The two of them handed out as one object, and always the SAME object: what
 *  reads it keys its own index on that identity (see `catalogSongs`). */
let cachedFull: DownloadsCatalog | null = null;
/** Catalog edits and account changes invalidate answers already in flight. */
let catalogEpoch = 0;

/** Counts hydrations, so a slower earlier one can't overwrite a later one. */
let hydrateRun = 0;

/** Download directory for the active server account (null if none). */
export function activeServerDir(): string | null {
  const auth = useAuthStore.getState().auth;
  return auth ? serverDir(auth) : null;
}

function assertCatalogOwner(dir: string, epoch: number) {
  if (epoch !== catalogEpoch || activeServerDir() !== dir) throw new Error('Download catalog changed while it was being read');
}
useAuthStore.subscribe((state, previous) => {
  const before = previous.auth ? serverDir(previous.auth) : null;
  const after = state.auth ? serverDir(state.auth) : null;
  if (before !== after) resetCatalogCache();
});

function deriveArtists(
  albums: DlAlbum[],
  /** What the catalog knows about them beyond their records: their picture. */
  known: Map<string, Db.DlArtist>,
): (Artist & { coverUri?: string })[] {
  const map = new Map<string, Artist & { coverUri?: string }>();
  for (const al of albums) {
    // The key is the untranslatable one (it is the artist's id, see
    // localLibrary); the name is what gets read, so it is the translated one.
    const key = normKey(al.artist || UNKNOWN_ARTIST);
    const name = al.artist || tg('Unknown artist');
    const existing = map.get(key);
    if (existing) {
      existing.albumCount = (existing.albumCount ?? 0) + 1;
      if (!existing.coverUri) existing.coverUri = al.coverUri;
    } else {
      map.set(key, { id: key, name, coverArt: key, albumCount: 1, coverUri: al.coverUri });
    }
  }
  // Their own picture wins over the album cover that was standing in for it.
  // The stand-in is kept where there is none: a face nobody has is not a
  // reason to show a grey square instead of the record it belongs to.
  for (const [key, artist] of map) {
    const cover = known.get(key)?.coverUri;
    if (cover) artist.coverUri = cover;
  }
  return Array.from(map.values());
}

/**
 * Downloads for the active SERVER account. This is the library for the "server
 * account offline" mode (the local profile only shows phone music). Each account
 * sees only its own. Registers covers in the global index.
 */
export async function getDownloadsCatalog(): Promise<DownloadsCatalog> {
  const dir = activeServerDir();
  if (!dir) return { songs: [], albums: [], artists: [] };
  const epoch = catalogEpoch;
  const shelf = await getDownloadShelf();
  assertCatalogOwner(dir, epoch);
  let songs = cachedSongs;
  if (!songs || cachedSongsDir !== dir) {
    // Every song, which is what resolving an id offline needs. The shelf above
    // does not, and neither does the screen that shows it, so this waits until
    // something actually asks: on fifteen thousand downloads it is fifteen
    // thousand rows parsed out of the database, and it used to happen on the way
    // into the first offline screen whatever that screen was showing.
    if (!songsReading || songsReading.dir !== dir) {
      songsReading = { dir, work: timed('offline catalog', () => Db.allSongs(dir)) };
    }
    const reading = songsReading;
    try {
      songs = await reading.work;
      assertCatalogOwner(dir, epoch);
      if (cachedSongs !== songs || cachedSongsDir !== dir) cachedFull = null;
      cachedSongs = songs;
      cachedSongsDir = dir;
    } finally {
      if (songsReading === reading) songsReading = null;
    }
  }
  assertCatalogOwner(dir, epoch);
  if (!cachedFull || cachedFull.albums !== shelf.albums || cachedFull.artists !== shelf.artists || cachedFull.songs !== songs) {
    cachedFull = { ...shelf, songs };
  }
  const answer = cachedFull;
  // A read already in flight can finish after the background event.
  if (AppState.currentState === 'background') {
    cachedSongs = null;
    cachedSongsDir = null;
    cachedFull = null;
  }
  return answer;
}

/**
 * The albums and artists of what is downloaded, without the songs.
 *
 * This is what the offline Library is made of, and what registers the covers of
 * downloads in the global index, so it is also what the data layer waits for
 * before answering anything. Six hundred albums where the songs are fifteen
 * thousand: the difference is the offline start.
 */
export async function getDownloadShelf(): Promise<Omit<DownloadsCatalog, 'songs'>> {
  const dir = activeServerDir();
  if (!dir) return { albums: [], artists: [] };
  const epoch = catalogEpoch;
  let shelf = cachedShelf;
  if (!shelf || cachedForDir !== dir) {
    if (!shelfReading || shelfReading.dir !== dir) {
      shelfReading = {
        dir,
        work: timed('offline shelf', async () => {
          const [albums, known] = await Promise.all([Db.allAlbums(dir), Db.allArtists(dir)]);
          return { albums, artists: deriveArtists(albums, new Map(known.map((a) => [a.id, a]))) };
        }),
      };
    }
    const reading = shelfReading;
    try {
      shelf = await reading.work;
      assertCatalogOwner(dir, epoch);
      if (cachedShelf !== shelf) cachedFull = null;
      cachedShelf = shelf;
      cachedForDir = dir;
    } finally {
      if (shelfReading === reading) shelfReading = null;
    }
  }
  assertCatalogOwner(dir, epoch);
  // Always (not just on build): clearLocalCatalog() empties the global cover
  // index and downloaded covers need to be re-registered.
  for (const a of shelf.albums) {
    registerCover(a.id, a.coverUri);
    // Under the server's id, so a song from the mirror or the queue finds its
    // own picture too, not only the catalog's rows (#214).
    for (const [id, uri] of Object.entries(a.trackCovers ?? {})) registerCover(id, uri);
  }
  for (const a of shelf.artists) registerCover(a.id, a.coverUri);
  return shelf;
}

/** Does the active account have downloads? A count, not the catalog. */
export async function hasDownloads(): Promise<boolean> {
  const dir = activeServerDir();
  if (!dir) return false;
  return (await Db.songCount(dir)) > 0;
}

/**
 * Keeps a downloaded artist's picture and their server id, from the artist
 * screen while there is a connection.
 *
 * The download itself writes the row, but at that moment all it has is what
 * the album says about them. This is the other half, and the half that covers
 * everything downloaded before any of this existed: opening an artist online
 * is when the app holds the real thing, so that is when it is written down.
 *
 * Only for artists whose music is actually on the phone. Everything else that
 * gets browsed belongs to the library mirror, which has its own rules about
 * what is worth keeping; the download catalog is about the files.
 */
export async function noteDownloadedArtist(auth: SubsonicAuth, artist: Artist): Promise<void> {
  const dir = activeServerDir();
  if (!dir || !artist.name) return;
  const key = normKey(artist.name);
  try {
    const known = await Db.artistByServerId(dir, artist.id);
    // Nothing to add: their picture is already here, under either id.
    if (known?.coverUri) return;
    // An indexed lookup, and the answer is almost always no.
    if ((await Db.artistAlbums(dir, key)).length === 0) return;
    const art = await downloadArtistArt(auth, dir, key, artist.coverArt ?? artist.id);
    await Db.saveArtists(dir, [
      { id: key, name: artist.name, serverId: artist.id, coverUri: art?.uri, dlBytes: art?.bytes },
    ]);
    // The shelf in memory was built before this, and the cover index already
    // has the album that was standing in for them. Without both of these the
    // picture only turns up on the next start, which is the bug this is fixing.
    if (art) {
      replaceCover(key, art.uri);
      resetCatalogCache();
    }
  } catch {
    // Best effort, like the covers: the artist screen has already been drawn.
  }
}

/**
 * Saves the own pictures of these downloaded songs that are not on the phone
 * yet, and points the catalog's rows at them. Returns whether anything changed.
 *
 * For what was downloaded before a track's own cover came down with it (#214):
 * those rows got the album's and the file was never fetched. `songs` carry the
 * server's cover id, because the catalog wrote the album's over it.
 */
async function keepTrackCovers(
  auth: SubsonicAuth,
  dir: string,
  albumId: string,
  songs: { id: string; cover: string }[],
): Promise<boolean> {
  const [existing] = await Db.albumsByIds(dir, [albumId]);
  if (!existing) return false;
  const catalog = await Db.albumSongs(dir, albumId);
  // Rows of a download that already fetched it: its bytes are in the total.
  const counted = new Set(catalog.map((s) => s.coverArt));
  const trackCovers = { ...existing.trackCovers };
  let added = false;
  let bytes = 0;
  for (const cover of new Set(songs.map((s) => s.cover))) {
    if (trackCovers[cover]) continue;
    const art = await downloadTrackArt(auth, dir, cover);
    if (!art) continue;
    trackCovers[cover] = art.uri;
    if (!counted.has(art.uri)) bytes += art.bytes;
    added = true;
  }
  const coverOf = new Map(songs.map((s) => [s.id, trackCovers[s.cover]]));
  const rows = catalog.flatMap((s) => {
    const uri = coverOf.get(s.id);
    return uri && s.coverArt !== uri ? [{ ...s, coverArt: uri }] : [];
  });
  if (!added && rows.length === 0) return false;
  const links = new Map(rows.map((s) => [s.id, s.coverArt!]));
  const current = () => useAuthStore.getState().auth === auth && !useAuthStore.getState().offline;
  return locked(async () => {
    const applied = await Db.applyAlbumArtwork(dir, existing, {
      coverUri: existing.coverUri, trackCovers, dlBytes: (existing.dlBytes ?? 0) + bytes,
    }, links, current);
    if (applied && current()) for (const [id, uri] of Object.entries(trackCovers)) registerCover(id, uri);
    return applied;
  });
}

/**
 * The album screen's half of `keepTrackCovers`: a downloaded album opened with
 * a connection, which is when the server says which tracks have their own art.
 */
export async function noteDownloadedAlbum(
  auth: SubsonicAuth,
  album: Album,
  songs: Song[],
): Promise<void> {
  const dir = activeServerDir();
  if (!dir) return;
  const files = useDownloads.getState().files;
  const albumCover = album.coverArt ?? album.id;
  // On an ordinary record this comes out empty: no read and no request.
  const own = songs.flatMap((s) =>
    files[s.id] && s.coverArt && s.coverArt !== albumCover ? [{ id: s.id, cover: s.coverArt }] : [],
  );
  if (own.length === 0) return;
  try {
    if (await keepTrackCovers(auth, dir, album.id, own)) resetCatalogCache();
  } catch {
    // Best effort: the album screen has already been drawn.
  }
}

/** Written once the sweep has gone through a profile's downloads. */
const TRACK_COVERS_MARK = 'track-covers-1';
let sweepingTrackCovers = false;

/**
 * Once per profile, the same for everything downloaded before 0.7.7, without
 * waiting for each album to be opened. The mirror still knows which cover id
 * each track had, so the server is only asked for the pictures themselves.
 */
async function sweepTrackCovers(): Promise<void> {
  const auth = useAuthStore.getState().auth;
  const dir = activeServerDir();
  if (!auth || !dir || useAuthStore.getState().offline || sweepingTrackCovers) return;
  sweepingTrackCovers = true;
  try {
    const mark = `${dir}${TRACK_COVERS_MARK}`;
    if ((await FileSystem.getInfoAsync(mark)).exists) return;
    const byAlbum = new Map<string, { id: string; cover: string }[]>();
    const ids = Object.keys(useDownloads.getState().files);
    for (const s of await useLibraryMirror.getState().ownCoverSongs(ids)) {
      byAlbum.set(s.album, [...(byAlbum.get(s.album) ?? []), s]);
    }
    let changed = false;
    for (const [albumId, songs] of byAlbum) {
      // Left for the next start rather than half done without a connection.
      if (useAuthStore.getState().auth !== auth || useAuthStore.getState().offline || clearing.has(dir)) return;
      changed = (await keepTrackCovers(auth, dir, albumId, songs)) || changed;
    }
    if (changed) resetCatalogCache();
    if (useAuthStore.getState().auth === auth && !clearing.has(dir)) await FileSystem.writeAsStringAsync(mark, '');
  } catch {
    // Tried again on the next start.
  } finally {
    sweepingTrackCovers = false;
  }
}

export type OfflineArtworkMode = 'missing' | 'refresh';

interface ArtworkProgress { done: number; total: number }
interface ArtworkResult { updated: number; failed: number; stopped: boolean; wifiNeeded?: true }

type SavedArtwork = { uri: string; bytes: number };
let artworkRepairRunning = false;
let artworkRepairEpoch = 0;
let artworkRepairSequence = 0;

/**
 * Keep the previous cover readable until the new image is in the catalog.
 * The new URI also tells the existing image cache to decode the new pixels.
 */
async function fetchReplacementArtwork(
  auth: SubsonicAuth, dir: string, cover: string, previous: string | undefined, current: () => boolean,
): Promise<SavedArtwork | 'unchanged' | undefined> {
  const url = coverArtUrl(auth, cover, COVER.card);
  if (!url || !current()) return;
  const file = `${dir}covers/repair_${Date.now().toString(36)}_${++artworkRepairSequence}.jpg`;
  const part = `${file}.part`;
  try {
    for (let attempt = 1; current() && attempt <= 2; attempt++) {
      let retry = true;
      try {
        netTally('coverArt.view (download repair)');
        const response = await FileSystem.downloadAsync(url, part, { headers: { 'Cache-Control': 'no-cache' } });
        retry = worthRetrying(response.status) && !header(response.headers, 'retry-after');
        if (!current()) return;
        if (response.status === 200 && !isErrorBody(response.headers)) {
          const info = await FileSystem.getInfoAsync(part, { md5: true });
          if (!current() || !info.exists || info.isDirectory || !(info.size > 0)) return;
          if (previous && info.md5) {
            const old = await FileSystem.getInfoAsync(previous, { md5: true }).catch(() => null);
            if (!current()) return;
            if (old?.exists && !old.isDirectory && old.md5 === info.md5 && old.size === info.size) return 'unchanged';
          }
          await FileSystem.moveAsync({ from: part, to: file });
          return { uri: file, bytes: info.size };
        }
      } catch {
        // Retry a transient transport failure once, leaving the old image intact.
      }
      if (!retry || attempt === 2) return;
      await new Promise<void>((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
    }
  } finally {
    await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => {});
  }
}

function removeDownloadCover(uri: string | undefined): Promise<void> {
  return uri ? FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {}) : Promise.resolve();
}

async function repairAlbumArtwork(
  auth: SubsonicAuth,
  dir: string,
  album: DlAlbum,
  mirroredTracks: readonly { id: string; cover: string }[],
  mode: OfflineArtworkMode,
  result: ArtworkResult,
  current: () => boolean,
) {
  const coverDir = `${dir}covers/`;
  const sizes = new Map<string, number>();
  async function size(uri: string | undefined) {
    if (!uri) return 0;
    if (!sizes.has(uri)) sizes.set(uri, await fileSize(uri));
    return sizes.get(uri) ?? 0;
  }
  const trackCovers = { ...album.trackCovers };
  const albumMissing = (await size(album.coverUri)) === 0;
  if (!current()) return;
  // The catalog stores the offline album id in coverArt. The mirror and the
  // live album response preserve its actual server artwork id.
  const needsAlbum = mode === 'refresh' || albumMissing;
  if (!needsAlbum && !mirroredTracks.length && Object.keys(trackCovers).length === 0) return;
  const mirror = needsAlbum && mode === 'missing' ? await useLibraryMirror.getState().albumDetail(album.id) : undefined;
  if (!current()) return;
  const detail = needsAlbum && !mirror && !album.id.startsWith('dl-')
    ? await getAlbum(auth, album.id).catch(() => undefined) : mirror;
  if (!current()) return;
  const rows = await Db.albumSongs(dir, album.id);
  if (!current() || !rows.length) return;
  const rowIds = new Set(rows.map((song) => song.id));
  const albumCoverId = detail?.album.coverArt ?? album.id;
  const ownCovers = new Map(mirroredTracks.filter((track) => rowIds.has(track.id)).map((track) => [track.id, track.cover]));
  const useAlbumCover = new Set<string>();
  for (const song of detail?.songs ?? []) {
    if (!rowIds.has(song.id)) continue;
    if (song.coverArt && song.coverArt !== albumCoverId) ownCovers.set(song.id, song.coverArt);
    else if (mode === 'refresh') useAlbumCover.add(song.id);
  }
  const sourceByUri = new Map(Object.entries(trackCovers).map(([source, uri]) => [uri, source]));
  for (const song of rows) {
    if (useAlbumCover.has(song.id) || ownCovers.has(song.id) || !song.coverArt) continue;
    const previous = sourceByUri.get(song.coverArt);
    if (previous) ownCovers.set(song.id, previous);
  }

  const added: SavedArtwork[] = [];
  const obsolete: string[] = [];
  let coverUri = album.coverUri;
  let applied = false;
  async function update(id: string, old: string | undefined): Promise<string | undefined> {
    const replacement = await fetchReplacementArtwork(auth, dir, id, old, current);
    if (replacement && replacement !== 'unchanged') {
      added.push(replacement);
      sizes.set(replacement.uri, replacement.bytes);
      return replacement.uri;
    }
    if (!replacement && current()) result.failed++;
    return old;
  }
  try {
    if (needsAlbum) {
      const fallback = !detail ? await getSong(auth, rows[0].id).catch(() => null) : null;
      if (!current()) return;
      const source = fallback?.coverArt ?? fallback?.albumId ?? albumCoverId;
      coverUri = await update(source, album.coverUri);
      if (album.coverUri && album.coverUri !== coverUri) obsolete.push(album.coverUri);
    }
    for (const source of new Set([...Object.keys(trackCovers), ...ownCovers.values()])) {
      if (!current()) return;
      const old = trackCovers[source];
      if (mode === 'missing' && await size(old) > 0) continue;
      const uri = await update(source, old);
      if (uri) trackCovers[source] = uri;
      // Legacy track images are keyed by the server ID and could be shared by
      // multiple albums. Repair images are unique to this catalog entry.
      if (uri !== old && old?.startsWith(`${coverDir}repair_`)) obsolete.push(old);
    }
    if (!current()) return;
    const songCovers = new Map<string, string>();
    for (const row of rows) {
      const cover = useAlbumCover.has(row.id) ? album.id : trackCovers[ownCovers.get(row.id) ?? ''];
      if (cover && cover !== row.coverArt) songCovers.set(row.id, cover);
    }
    if (!added.length && !songCovers.size) return;
    const uris = new Set([coverUri, ...Object.values(trackCovers)]);
    let dlBytes = 0;
    for (const uri of uris) dlBytes += await size(uri);
    await locked(async () => {
      applied = await Db.applyAlbumArtwork(dir, album, { coverUri, dlBytes, trackCovers }, songCovers, current);
      if (!applied) return;
      if (current()) {
        replaceCover(album.id, coverUri);
        for (const [id, uri] of Object.entries(trackCovers)) replaceCover(id, uri);
      }
      for (const uri of obsolete) {
        if (!uris.has(uri) && uri.startsWith(coverDir)) await removeDownloadCover(uri);
      }
    });
    if (applied) result.updated += added.length;
    return applied;
  } finally {
    if (!applied) await Promise.all(added.map((art) => removeDownloadCover(art.uri)));
  }
}

/** User-triggered and account-scoped. Only cover files and catalog cover fields are written. */
export async function repairOfflineArtwork(
  mode: OfflineArtworkMode, progress: (value: ArtworkProgress) => void,
): Promise<ArtworkResult> {
  const initial = useAuthStore.getState();
  const result = { updated: 0, failed: 0, stopped: false };
  if (artworkRepairRunning || !initial.auth || initial.offline) return { ...result, stopped: true };
  const auth = initial.auth;
  const epoch = artworkRepairEpoch;
  const dir = serverDir(auth);
  let ownerChanged = false;
  const unsubscribe = useAuthStore.subscribe((state) => {
    if (state.auth !== auth || state.offline) ownerChanged = true;
  });
  const current = () => {
    const active = useAuthStore.getState();
    return !ownerChanged && epoch === artworkRepairEpoch && active.auth === auth && !active.offline;
  };
  artworkRepairRunning = true;
  let changed = false;
  try {
    if (useSettings.getState().downloadWifiOnly && await onMobileData()) return { ...result, wifiNeeded: true };
    if (!current()) return { ...result, stopped: true };
    const [albums, artistRows] = await Promise.all([Db.allAlbums(dir), Db.allArtists(dir)]);
    if (!current()) return { ...result, stopped: true };
    const artists = artistRows.filter((artist) => !!artist.serverId);
    const total = albums.length + artists.length;
    let done = 0;
    progress({ done, total });
    if (!total) return result;
    await locked(async () => {
      if (!current()) return;
      const coverDir = `${dir}covers/`;
      await FileSystem.makeDirectoryAsync(coverDir, { intermediates: true });
      const leftovers = await FileSystem.readDirectoryAsync(coverDir).catch(() => []);
      for (const file of leftovers) {
        if (/^repair_[a-z0-9]+_[0-9]+\.jpg\.part$/.test(file)) await removeDownloadCover(coverDir + file);
      }
    });
    if (!current()) return { ...result, stopped: true };
    const byAlbum = new Map<string, { id: string; cover: string }[]>();
    if (mode === 'missing') {
      const files = Object.keys(useDownloads.getState().files);
      for (const song of await useLibraryMirror.getState().ownCoverSongs(files)) {
        const list = byAlbum.get(song.album) ?? [];
        if (!byAlbum.has(song.album)) byAlbum.set(song.album, list);
        list.push(song);
      }
    }
    for (const album of albums) {
      if (!current()) break;
      try {
        changed = await repairAlbumArtwork(auth, dir, album, byAlbum.get(album.id) ?? [], mode, result, current) || changed;
      } catch {
        if (current()) result.failed++;
      }
      progress({ done: ++done, total });
    }
    for (const artist of artists) {
      if (!current()) break;
      let replacement: SavedArtwork | 'unchanged' | undefined;
      let applied = false;
      try {
        if (mode === 'refresh' || !artist.coverUri || await fileSize(artist.coverUri) === 0) {
          replacement = await fetchReplacementArtwork(auth, dir, artist.serverId!, artist.coverUri, current);
          if (replacement && replacement !== 'unchanged') {
            const art = replacement;
            await locked(async () => {
              applied = await Db.applyArtistArtwork(dir, artist, art, current);
              if (!applied) return;
              if (current()) replaceCover(artist.id, art.uri);
              if (artist.coverUri?.startsWith(`${dir}covers/`)) await removeDownloadCover(artist.coverUri);
              result.updated++;
              changed = true;
            });
          } else if (!replacement && current()) result.failed++;
        }
      } catch {
        if (current()) result.failed++;
      } finally {
        if (!applied && replacement && replacement !== 'unchanged') await removeDownloadCover(replacement.uri);
      }
      progress({ done: ++done, total });
    }
    result.stopped = !current();
    return result;
  } finally {
    unsubscribe();
    artworkRepairRunning = false;
    if (changed && activeServerDir() === dir) invalidate();
  }
}

/** Has this album got anything downloaded? One row, not the whole library. */
export async function albumHasDownloads(albumId: string): Promise<boolean> {
  const dir = activeServerDir();
  if (!dir) return false;
  return Db.albumHasSongs(dir, albumId);
}

/** Return the downloaded variant with its original source metadata. */
export async function downloadedSong(id: string): Promise<Song | undefined> {
  const dir = activeServerDir();
  if (!dir) return;
  const song = (await Db.songsByIds(dir, [id])).get(id);
  return activeServerDir() === dir ? song : undefined;
}

/** Drops the in-memory view of the catalog, without asking anyone to re-read. */
function resetCatalogCache() {
  catalogEpoch++;
  cachedShelf = null;
  cachedForDir = null;
  cachedSongs = null;
  cachedSongsDir = null;
  cachedFull = null;
  shelfReading = null;
  songsReading = null;
}

function invalidate() {
  resetCatalogCache();
  // Offline the whole library IS this catalog, so every list has to be asked
  // again. Online none of it comes from here — the server answers those, and
  // the "downloaded" mark on a row reads this store directly, which is already
  // reactive. Invalidating everything there meant that finishing a download
  // sent the app off to re-fetch its entire visible state from the server, for
  // nothing (#50).
  if (useAuthStore.getState().offline) void queryClient.invalidateQueries();
}

export async function relocateSavedAlbum(auth: SubsonicAuth, move: import('@/lib/staleDownloadsPlan').DownloadedAlbumMove, current: () => boolean): Promise<boolean> {
  return locked(async () => {
    if (!current() || artworkRepairRunning) return false;
    const moved = await Db.relocateDownloadedAlbum(serverDir(auth), move, current);
    if (moved) invalidate();
    return moved;
  });
}

// ── File download ─────────────────────────────────────────────────────────

/** Reads a header case-insensitively (casing varies by platform). */
export function header(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return '';
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key ? headers[key] : '';
}

/**
 * Is the response an error disguised as a file?
 *
 * Subsonic signals errors with **HTTP 200 and an error body** (`status:
 * "failed"`), not with an HTTP code, so checking `res.status` is not enough.
 * Tested against Navidrome 0.63.2: requesting `/rest/stream` or `/rest/download`
 * with a nonexistent id returns 200 and 182 bytes of JSON. Without this filter
 * that would be saved as .mp3, the song would be marked as downloaded, and it
 * would never be retried (`pending` skips what's already in `files`); you'd find
 * out when there's no coverage, which is exactly why you downloaded it.
 *
 * Uses a blocklist on purpose, not requiring `audio/*`: `/rest/download`
 * returns the raw file and some servers send it as
 * `application/octet-stream`. Requiring audio/* would leave those unable to
 * download anything — we'd replace a rare bug with a constant one. Here only
 * what cannot possibly be audio is rejected: the API's own JSON/XML, and
 * incidentally the HTML from a proxy or a wifi captive portal.
 */
export function isErrorBody(headers: Record<string, string> | undefined): boolean {
  return /^\s*(application\/json|application\/xml|text\/xml|text\/html)/i.test(
    header(headers, 'content-type'),
  );
}

const MAX_TRANSCODE_ERROR_BYTES = 16 * 1024;

/** Only a complete, structured refusal of the requested transcode can change the source. */
async function isTranscodeRefusal(response: FileSystem.FileSystemDownloadResult, part: string, expectedTotal: number): Promise<boolean> {
  if (![200, 406, 415, 500, 501].includes(response.status) || header(response.headers, 'retry-after')) return false;
  const mime = header(response.headers, 'content-type');
  const json = /^\s*application\/json\b/i.test(mime);
  if (!json && !/^\s*(application|text)\/xml\b/i.test(mime)) return false;

  try {
    const bytes = await fileSize(part);
    if (bytes <= 0 || bytes > MAX_TRANSCODE_ERROR_BYTES || expectedTotal > 0 && bytes !== expectedTotal) return false;
    const body = await FileSystem.readAsStringAsync(part);
    let code: unknown, message: unknown;
    if (json) {
      const result = JSON.parse(body)?.['subsonic-response'];
      if (result?.status !== 'failed') return false;
      code = result.error?.code;
      message = result.error?.message;
    } else {
      const envelope = /^(?:\s*<\?xml[^>]*\?>)?\s*<subsonic-response\b([^>]*)>([\s\S]*)<\/subsonic-response>\s*$/i.exec(body);
      const error = envelope && /\bstatus=["']failed["']/i.test(envelope[1]) && /<error\s+([^>]*?)\s*\/?>/i.exec(envelope[2]);
      if (!error) return false;
      code = /\bcode=["'](\d+)["']/i.exec(error[1])?.[1];
      message = /\bmessage=(?:"([^"]*)"|'([^']*)')/i.exec(error[1])?.slice(1).find((value) => value !== undefined);
    }
    if (code !== 0 && code !== '0' || typeof message !== 'string') return false;
    if (/\b(timeout|timed out|temporar\w*|too many|try again|retry|busy|quota|forbidden|unauthori[sz]ed|denied access)\b/i.test(message)) return false;
    // Navidrome may report just the failed cache path, with its configured
    // "transcoding" directory. A similarly missing source song is unrelated.
    return /\btranscod(?:ing|er|e)\b/i.test(message) && /\b(?:disabled|unsupported|not supported|cannot|could not|failed|no transcoding command)\b/i.test(message)
      || /\btranscod(?:ing|e) cache\b/i.test(message) && /\b(?:missing|not found|no such file|error accessing|permission denied|not a directory)\b/i.test(message)
      || /[\\/]transcoding[\\/]/i.test(message) && /\b(?:no such file or directory|permission denied|not a directory)\b/i.test(message);
  } catch {
    return false;
  }
}

// File extension the server returns when transcoding to each codec.
// '' = default transcoder (MP3 in Navidrome). AAC: Navidrome outputs raw
// ADTS (.aac); other servers may use MP4 container (.m4a), but it sounds
// the same (expo-audio detects by content) and only the label would vary.
const FORMAT_EXT: Record<string, string> = { '': 'mp3', mp3: 'mp3', opus: 'opus', aac: 'aac' };

function downloadTarget(song: Song) {
  const s = useSettings.getState();
  return transcodeTarget(
    song,
    s.downloadBitRate,
    s.downloadFormat,
    s.downloadLosslessOnly,
  );
}

function songFileUrl(auth: SubsonicAuth, song: Song) {
  const { bitRate, format } = downloadTarget(song);
  return fileUrlFor(auth, song, bitRate, format);
}

type StagedProgress = Map<string, { bytesWritten: number; bytesTotal: number }>;

/** Only read files for actual interrupted originals. Thousands of waiting
 * songs need neither individual SQL queries nor a directory scan. The result
 * is for display only: the worker still revalidates the file at resume. */
async function pausedProgress(dir: string, jobs: { songs: Song[] }[], files: Record<string, string>, current: () => boolean) {
  const progress: StagedProgress = new Map();
  if (Platform.OS !== 'android' || !jobs.length) return progress;
  const parts = await Db.resumableParts(dir);
  const batch: Promise<void>[] = [];
  for (const job of jobs) for (const song of job.songs) {
    if (!parts.size) break;
    const name = parts.get(song.id);
    if (!name || files[song.id] || song.podcastChannelId) continue;
    parts.delete(song.id);
    if (downloadTarget(song).bitRate > 0) continue;
    if (!current()) return progress;
    batch.push(inspectCheckpoint(FileSystem, dir, hashKey(song.id), song.suffix || 'mp3', name).then((checkpoint) => {
      if (checkpoint) progress.set(song.id, { bytesWritten: checkpoint.offset, bytesTotal: checkpoint.total });
    }));
    if (batch.length === 4) {
      await Promise.all(batch);
      batch.length = 0;
    }
  }
  await Promise.all(batch);
  return progress;
}

/** Where to fetch a song's file from at this quality, and what it will be. */
export function fileUrlFor(
  auth: SubsonicAuth,
  song: Song,
  bitrate: number,
  format: string,
): { url: string; ext: string; bitRate?: number } {
  if (bitrate > 0) {
    return {
      url: streamUrl(auth, song.id, bitrate, 0, format),
      ext: FORMAT_EXT[format] ?? 'mp3',
      bitRate: bitrate,
    };
  }
  return { url: downloadUrl(auth, song.id), ext: audioExtension(song.suffix || 'mp3') };
}

/**
 * Saves to the library mirror the COMPLETE tracklist of each album for these
 * songs (best-effort, in the background, while online). Thus, offline, an album
 * from which you only downloaded some songs shows in full with the non-downloaded
 * ones grayed out. Skips those already in the mirror to avoid repeated requests.
 */
async function mirrorAlbumTracklists(auth: SubsonicAuth, songs: Song[]): Promise<void> {
  const current = () => useAuthStore.getState().auth === auth && !useAuthStore.getState().offline;
  const mirror = useLibraryMirror.getState();
  const dir = activeServerDir();
  const ids = [...new Set(songs.map((s) => s.albumId).filter((id): id is string => !!id))];
  let refreshed = false;
  for (const id of ids) {
    if (!current()) return;
    // Already mirrored: asked one at a time, which is a row lookup.
    if (await mirror.albumDetail(id)) continue;
    if (!current()) return;
    try {
      const res = await getAlbum(auth, id);
      if (!current()) return;
      mirror.saveAlbum(id, res.album, res.songs, useDownloads.getState());
      if (dir) refreshed = (await refreshCatalogAlbum(auth, dir, res.album)) || refreshed;
    } catch {
      // best-effort: if the album can't be requested, it stays unmirrored.
    }
  }
  // The catalog in memory was read before any of that: this runs after the
  // group has finished and its own invalidation has already gone by.
  if (refreshed) resetCatalogCache();
}

/**
 * Puts the server's own album over the one the catalog wrote down, when the
 * catalog only had a stand-in.
 *
 * Downloading a playlist never sees an album: each row is a song, and the
 * album that goes into the catalog is assembled from what the song says (see
 * `albumFromSong`). That is a name and a year, so offline those records said
 * nothing about what kind of release they are and their artist had no id the
 * server would recognize. This is the same request the mirror was making
 * anyway, so the real album costs nothing extra here.
 *
 * The cover and the date stay: they are this phone's, not the server's.
 */
async function refreshCatalogAlbum(
  auth: SubsonicAuth,
  dir: string,
  album: Album,
): Promise<boolean> {
  const refreshed = await locked(async () => {
    if (useAuthStore.getState().auth !== auth) return false;
    const [existing] = await Db.albumsByIds(dir, [album.id]);
    if (!existing || useAuthStore.getState().auth !== auth) return false;
    await Db.addToCatalog(dir, {
      albums: [
        {
          ...toLocalAlbum(album, existing.coverUri, existing.dlBytes, existing.trackCovers),
          addedAt: existing.addedAt ?? Date.now(),
        },
      ],
    });
    return true;
  });
  if (refreshed && useAuthStore.getState().auth === auth) {
    await saveAlbumArtist(auth, dir, album, () => useAuthStore.getState().auth === auth);
  }
  return refreshed;
}

/**
 * Writes down who an album is by.
 *
 * Their picture is what stands between an album cover standing in for a face
 * and a real artist screen offline, and the id the server knows them by is
 * what lets that screen be reached from anything that remembers them from when
 * there was a connection — a recent search, a mirrored album.
 *
 * Servers answer for an artist's picture by their id, so without one there is
 * nothing to ask for. The row is still worth writing: opening the artist while
 * online fills the rest in (see `noteDownloadedArtist`).
 */
async function saveAlbumArtist(auth: SubsonicAuth, dir: string, album: Album, current: () => boolean = () => true): Promise<void> {
  if (!current()) throw new DownloadInterrupted('Artist metadata interrupted');
  const key = normKey(album.artist || UNKNOWN_ARTIST);
  const known = album.artistId ? await Db.artistByServerId(dir, album.artistId) : undefined;
  if (!current()) throw new DownloadInterrupted('Artist metadata interrupted');
  let art: SavedArtwork | undefined;
  if (album.artistId) {
    art = known?.id === key && known.coverUri
      ? await downloadArt(auth, dir, known.coverUri, album.artistId, current)
      : await downloadArtistArt(auth, dir, key, album.artistId, current);
  }
  await locked(async () => {
    if (!current()) throw new DownloadInterrupted('Artist metadata interrupted');
    const latest = album.artistId ? await Db.artistByServerId(dir, album.artistId) : undefined;
    if (!current()) throw new DownloadInterrupted('Artist metadata interrupted');
    // An artwork refresh may have published a different file while this
    // album was fetching. Keep the newer file stored by that operation.
    const publishArt = latest?.id === key && latest.coverUri !== known?.coverUri ? undefined : art;
    await Db.saveArtists(dir, [{
      id: key,
      name: album.artist ?? '',
      serverId: album.artistId,
      coverUri: publishArt?.uri,
      dlBytes: publishArt?.bytes,
    }]);
  });
}

/** Synthesized album from a song (playlists with partially downloaded albums). */
function albumFromSong(song: Song): Album {
  return {
    id: song.albumId ?? `dl-${hashKey(song.album || song.id)}`,
    name: song.album || tg('Unknown album'),
    artist: song.artist,
    year: song.year,
  };
}

/**
 * Caches a newly downloaded song's lyrics as `.lrc` alongside the
 * file, so the local profile finds them without network (lyrics phase 2).
 * Without lyrics (or without the songLyrics extension on the server) nothing happens.
 */
async function cacheLyricsForDownload(auth: SubsonicAuth, song: Song, audioFile: string, current: () => boolean = () => true): Promise<void> {
  try {
    let lyrics: SongLyrics | null = null;
    if (!current()) return;
    try {
      lyrics = await getLyricsBySongId(auth, song.id);
      if (!current()) return;
      // It answered, and it has nothing. The classic endpoint reads the same
      // place, so asking it too is a second request per song for an answer
      // already given, and downloading a library makes thousands of them queue
      // in front of what the screens are waiting for (#50). Playback stopped
      // doing this; the download path had been left behind.
      if (!lyrics) return;
    } catch {
      if (!current()) return;
      // Server without the songLyrics extension: try the classic endpoint.
      const plain = await getLyrics(auth, song.artist ?? '', song.title);
      if (!current()) return;
      if (plain) lyrics = { synced: false, lines: plain.split('\n').map((value) => ({ value })) };
    }
    if (!lyrics) return;
    const lrcFile = siblingLrcUri(audioFile);
    if (lrcFile) await FileSystem.writeAsStringAsync(lrcFile, serializeLrc(lyrics));
    if (!current()) return;
    const profile = hashKey(`${primaryUrl(auth)}|${auth.username}`);
    await saveLyricCandidate(profile, song, { id: 'server', kind: 'server', lyrics }, current);
    if (!current()) return;
    await indexSongLyrics(profile, song, lyrics, current);
  } catch {
    // The download is still valid without lyrics.
  }
}

/**
 * Sizes for downloads made before they were written down, filled in once.
 *
 * In parallel batches rather than one file after another, and saved into the
 * catalog, so a library downloaded with an older version pays this once and
 * never again.
 */
async function measureMissing(
  dir: string,
  entries: { id: string; uri: string }[],
): Promise<number> {
  const BATCH = 24;
  let total = 0;
  const measured: { id: string; bytes: number }[] = [];
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const sizes = await Promise.all(batch.map((e) => fileSize(e.uri)));
    batch.forEach((e, j) => {
      measured.push({ id: e.id, bytes: sizes[j] });
      total += sizes[j];
    });
  }
  await Db.setSongBytes(dir, measured);
  return total;
}

/** Size of a file, 0 if it can't be read. */
export async function fileSize(uri: string): Promise<number> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists ? ((info as { size?: number }).size ?? 0) : 0;
  } catch {
    return 0;
  }
}

/** The cover, with what it takes on disk: measured here, once per album, so
 *  Storage used never has to measure anything. */
function downloadCover(
  auth: SubsonicAuth,
  dir: string,
  album: Album,
  current: () => boolean = () => true,
): Promise<{ uri: string; bytes: number } | undefined> {
  return downloadArt(auth, dir, `${dir}covers/${hashKey(album.id)}.jpg`, album.coverArt ?? album.id, current);
}

/**
 * A track's own cover, for the tracks that have one.
 *
 * Keyed by the cover id and not by the song, because that is what tracks
 * sharing a picture share: Navidrome gives a track its own artwork id only
 * when the file really carries one (`mf.HasCoverArt && EnableMediaFileCoverArt`
 * in its `MediaFile.CoverArtID`), and otherwise hands back the disc's or the
 * album's. So on a two-disc record every track of a disc names the same `dc-…`
 * id, and one file on disk serves the lot.
 */
function downloadTrackArt(
  auth: SubsonicAuth,
  dir: string,
  coverId: string,
  current: () => boolean = () => true,
): Promise<{ uri: string; bytes: number } | undefined> {
  return downloadArt(auth, dir, `${dir}covers/track_${hashKey(coverId)}.jpg`, coverId, current);
}

/**
 * The artist's own picture, next to the covers and fetched the same way.
 *
 * Under a name of its own, `artist_…`, because the two are keyed by different
 * things — an album by the server's id, an artist by their name normalized —
 * and nothing says those can never hash to the same file.
 */
function downloadArtistArt(
  auth: SubsonicAuth,
  dir: string,
  artistKey: string,
  coverId: string,
  current: () => boolean = () => true,
): Promise<{ uri: string; bytes: number } | undefined> {
  return downloadArt(auth, dir, `${dir}covers/artist_${hashKey(artistKey)}.jpg`, coverId, current);
}

async function downloadArt(
  auth: SubsonicAuth,
  dir: string,
  file: string,
  coverId: string,
  current: () => boolean = () => true,
): Promise<{ uri: string; bytes: number } | undefined> {
  const url = coverArtUrl(auth, coverId, COVER.card);
  if (!url || !current()) return undefined;
  try {
    const existing = await FileSystem.getInfoAsync(file);
    if (!current()) return undefined;
    if (existing.exists && !existing.isDirectory && existing.size > 0) {
      return { uri: file, bytes: existing.size };
    }
    await FileSystem.makeDirectoryAsync(`${dir}covers/`, { intermediates: true }).catch(() => {});
    if (!current()) return undefined;
    netTally('coverArt.view (download)');
    const res = await FileSystem.downloadAsync(url, file);
    // Same care as with audio, and we also need to delete: the download writes
    // whatever comes, and with the bad file on disk the shortcut above
    // (`existing.exists`) would consider it a valid cover forever.
    if (res.status !== 200 || isErrorBody(res.headers)) {
      await FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {});
      return undefined;
    }
    return { uri: file, bytes: Number(header(res.headers, 'content-length')) || (await fileSize(file)) };
  } catch {
    return undefined;
  }
}

export const LIBRARY_DISK_RESERVE = 512 * 1024 * 1024;
const LIBRARY_GROUP = 'whole-library';

/**
 * Is anything downloaded at all? A selector, not a count.
 *
 * `Object.keys(files).length > 0` was the way to ask, and on a library of
 * fifteen thousand downloads that allocates an array of fifteen thousand
 * strings to look at the first one. It ran in the root layout, in Settings and
 * on the artist screen, and it ran again on every change to this store, which
 * while something is downloading is several times a second.
 */
export function anyDownloads(s: { files: Record<string, string> }): boolean {
  for (const _ in s.files) return true;
  return false;
}

/** Recalculate only when the files change, not on every transfer progress tick. */
export function fromFiles<T>(derive: (files: Record<string, string>) => T) {
  let last: Record<string, string> | undefined;
  let value: T;
  return ({ files }: { files: Record<string, string> }): T => {
    if (last !== files) {
      value = derive(files);
      last = files;
    }
    return value;
  };
}

/** true only if the active connection is mobile data (for "Wi-Fi only" mode). */
async function onMobileData(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return state.type === Network.NetworkStateType.CELLULAR;
  } catch {
    return false; // when in doubt, don't block the download
  }
}

export const useDownloads = create<DownloadsState>((set, get) => {
  const groupRuns = new Map<string, { token: object; keys: string[]; cancel: () => void }>();
  const albumsInProgress = new Map<object, { dir: string; ids: Set<string> }>();
  const restoredOwners = new WeakSet<SubsonicAuth>();
  const restoring = new WeakMap<SubsonicAuth, Promise<void>>();
  let jobsEpoch = 0;
  let libraryWorker: object | undefined;
  type Preflight = { auth: SubsonicAuth; epoch: number; songs: Song[]; cancelled(): boolean };
  type Protection = { auth: SubsonicAuth; epoch: number; work?: Promise<BackgroundWorkLease>;
    lease?: BackgroundWorkLease; pending?: AbortController };
  const preflights = new Set<Preflight>();
  let protection: Protection | undefined, protectionEpoch = 0, removalEpoch = 0;
  let sequence = 0;
  const scope = (auth: SubsonicAuth) => hashKey(`${primaryUrl(auth)}|${auth.username}`);
  const policyAllowed = () => {
    const state = useAuthStore.getState();
    return !!state.auth && !state.offline && useNetworkType.getState().connected
      && !(useSettings.getState().downloadWifiOnly && useNetworkType.getState().cellular);
  };
  const currentPreflights = () => [...preflights].filter((claim) => claim.auth === useAuthStore.getState().auth
    && claim.epoch === protectionEpoch && claim.songs.length > 0 && !claim.cancelled());
  const allowed = () => policyAllowed() && (AppState.currentState === 'active' || !!protection?.lease?.active()
    || Platform.OS === 'android' && (currentPreflights().length > 0 || !!protection && !protection.lease
      && protection.epoch === protectionEpoch && protection.auth === useAuthStore.getState().auth));
  const protectionReady = () => !!protection?.lease?.active()
    || Platform.OS !== 'android' && AppState.currentState === 'active';
  const progress = (activity: DownloadQueueActivity): BackgroundWorkProgress => {
    const pending = new Set(currentPreflights().flatMap((claim) => claim.songs.map((song) => song.id)));
    for (const item of get().queue ?? []) if (item.status !== 'cancelled') pending.delete(item.song.id);
    const failed = (get().queue ?? []).filter((item) => item.status === 'failed').length;
    return { completed: activity.completed + failed, total: activity.total + pending.size, failed,
      bytesDone: activity.bytesWritten, bytesTotal: activity.bytesTotal, phase: 'music' };
  };
  const releaseProtection = async () => {
    const previous = protection;
    protection = undefined;
    if (!previous) return;
    if (!previous.lease) previous.pending?.abort();
    // A late native promotion must also be stopped after pause/cancel/account change.
    const lease = previous.lease ?? await previous.work?.catch(() => undefined);
    await lease?.release();
  };
  const reconcileProtection = (activity: DownloadQueueActivity) => {
    const own = protection;
    if (!own) return;
    const hasPreflight = currentPreflights().length > 0
      || !!libraryWorker && !activity.queuePaused && get().libraryTask?.status === 'active';
    const keep = own.lease ? activity.active || hasPreflight
      : !activity.queuePaused && activity.queued + activity.downloading > 0 || hasPreflight;
    // Pausing/cancelling invalidates admission, not an already-promoted CPU
    // lease: native pause and an unabortable file commit can still be settling.
    if (own.auth !== useAuthStore.getState().auth || !own.lease && own.epoch !== protectionEpoch || !policyAllowed() || !keep) {
      void releaseProtection(); return;
    }
    own.lease?.update(progress(activity));
  };
  const ensureProtection = async (auth: SubsonicAuth, current: () => boolean): Promise<boolean> => {
    if (!current() || !policyAllowed()) return false;
    let own = protection;
    if (!own || own.auth !== auth || !own.lease && own.epoch !== protectionEpoch) {
      if (own) void releaseProtection();
      own = { auth, epoch: protectionEpoch, pending: new AbortController() };
      const ticket = own;
      protection = ticket;
      const owns = () => protection === ticket
        && useAuthStore.getState().auth === auth && policyAllowed();
      ticket.work = acquireBackgroundWork('music', progress(queue.getActivity()), (reason) => {
        if (!owns()) return;
        protectionEpoch++;
        protection = undefined;
        set({ backgroundError: reason === 'pause' || reason === 'cancel' ? undefined : 'Background downloads stopped' });
        if (reason === 'cancel') void get().cancelAll().catch(() => {});
        else if (reason === 'pause') void get().pauseAll().catch(() => {});
        else void queue.pauseAll();
        useToast.getState().show(tg('Download stopped'));
      }, owns, ticket.pending!.signal);
    }
    try {
      const lease = own.lease ?? await own.work!;
      if (protection !== own || !own.lease && own.epoch !== protectionEpoch) {
        await lease.release();
        return false;
      }
      own.lease = lease;
      own.pending = undefined;
      // Two explicit groups can share the same in-flight promotion. Cancelling
      // one caller must not revoke the other group's valid native ownership.
      if (!current()) return false;
      set({ backgroundError: undefined });
      return lease.active() || Platform.OS !== 'android' && AppState.currentState === 'active';
    } catch (error) {
      const wasCurrent = current();
      if (protection === own) protection = undefined;
      if (wasCurrent) set({ backgroundError: 'Background downloads could not start' });
      throw error;
    }
  };
  const queue = createDownloadQueue({ owner: () => useAuthStore.getState().auth, profile: scope, allowed,
    resumeOnReconnect: true,
    limit: () => useSettings.getState().downloadConcurrency,
    preparation: { ready: protectionReady, start: ensureProtection },
    activity: reconcileProtection,
    update: (items, paused) => {
      const active: Record<string, GroupProgress> = {};
      const groups = new Map<string, GroupProgress & { pending: boolean }>();
      for (const item of items) for (const key of item.groups) {
        let group = groups.get(key);
        if (!group) { group = { done: 0, total: 0, fraction: 0, pending: false }; groups.set(key, group); }
        group.total++;
        if (item.status === 'completed') group.done++;
        if (item.status === 'queued' || item.status === 'downloading' || item.status === 'paused') {
          group.pending = true;
          if (item.bytesTotal > 0) group.fraction += Math.min(1, item.bytesWritten / item.bytesTotal);
        }
      }
      for (const [key, group] of groups) if (group.pending) active[key] = { done: group.done, total: group.total, fraction: group.fraction };
      set({ queue: items, queuePaused: paused, active });
    },
  });
  useAuthStore.subscribe((state, previous) => {
    if ((state.auth ? serverDir(state.auth) : null) !== (previous.auth ? serverDir(previous.auth) : null)) {
      hydrateRun++;
      set({ files: {}, dlBitRates: {}, hydrated: false, catalogReady: false });
    }
    if (state.auth !== previous.auth) {
      removalEpoch++;
      libraryWorker = undefined;
      set({ libraryTask: undefined });
      if (previous.auth) {
        restoredOwners.delete(previous.auth);
        const previousScope = scope(previous.auth);
        groupRuns.get(`${previousScope}|${LIBRARY_GROUP}`)?.cancel();
        queue.cancelGroup(LIBRARY_GROUP, previousScope);
      }
    }
    if (state.auth !== previous.auth || state.offline !== previous.offline) {
      protectionEpoch++; void releaseProtection();
      set({ backgroundError: undefined });
    }
    if (previous.auth && !state.auth) {
      const old = scope(previous.auth);
      for (const [key, group] of groupRuns) if (key.startsWith(old + '|')) { group.cancel(); groupRuns.delete(key); }
      void queue.removeProfile(old);
    }
    for (const removed of previous.profiles ?? []) if (removed._type === 'server'
      && !(state.profiles ?? []).some((profile) => profile._type === 'server' && scope(profile) === scope(removed))) {
      void queue.removeProfile(scope(removed));
    }
    queue.sync();
  });
  useNetworkType.subscribe(() => queue.sync());
  useSettings.subscribe((state, previous) => {
    if (state.downloadConcurrency !== previous.downloadConcurrency || state.downloadWifiOnly !== previous.downloadWifiOnly) queue.sync();
  });
  AppState.addEventListener('change', () => queue.sync());
  AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      // Retain the small album/artist shelf, never pin the full song array.
      cachedSongs = null;
      cachedSongsDir = null;
      cachedFull = null;
    } else if (state === 'active') {
      if (get().hydrated && !get().catalogReady && activeServerDir()) void get().hydrate();
      else void restoreDownloads();
    }
  });
  useNetworkType.subscribe(() => { void restoreDownloads(); });
  useAuthStore.subscribe((state, before) => {
    if (state.auth !== before.auth) jobsEpoch++;
    if (before.offline && !state.offline) void restoreDownloads();
  });

  async function restoreDownloads(force = false, epoch = jobsEpoch): Promise<void> {
    const owner = useAuthStore.getState().auth;
    if (!owner || AppState.currentState !== 'active' || !get().catalogReady || clearing.has(serverDir(owner)) || !policyAllowed()) return;
    if (!force && restoredOwners.has(owner)) return;
    const existing = restoring.get(owner);
    if (existing) {
      await existing;
      if (force && jobsEpoch === epoch && useAuthStore.getState().auth === owner) await restoreDownloads(true, epoch);
      return;
    }
    const dir = serverDir(owner);
    const current = () => jobsEpoch === epoch && useAuthStore.getState().auth === owner
      && AppState.currentState === 'active' && policyAllowed();
    const work = (async () => {
      const { jobs, paused, library } = await Db.pendingDownloads(dir);
      if (!current()) return;
      const stage = paused && !force;
      const page = stage && library ? await Db.nextLibraryPage(dir, library.token).catch(() => undefined) : undefined;
      if (!current()) return;
      const files = get().files;
      const staged = stage ? await pausedProgress(dir, page ? [...jobs, page] : jobs, files, current)
        .catch((): StagedProgress => new Map()) : undefined;
      if (!current()) return;
      restoredOwners.add(owner);
      if (library) {
        if (staged) {
          set({ libraryTask: { ...library, status: 'paused' } });
          if (page?.songs.some((song) => !get().files[song.id])) void runLibrary(owner, library, { page, staged });
          else void queue.pauseAll();
        } else {
          set({ libraryTask: { ...library, status: 'active' } });
          void runLibrary(owner, library);
        }
      }
      for (const job of jobs) {
        if (!current()) break;
        void downloadGroup(job.key, job.songs, job.albums, { record: job, staged });
      }
    })().catch(() => {}).finally(() => { restoring.delete(owner); });
    restoring.set(owner, work);
    return work;
  }

  async function copyDownloadedPlaylist(playlist: Db.PendingDownload['playlist'], songs: Song[], owner: SubsonicAuth): Promise<void> {
    if (!playlist || useAuthStore.getState().auth !== owner) return;
    const ids = songs.map((song) => song.id).filter((id) => get().files[id]);
    if (!ids.length) return;
    const { upsertLocalPlaylist } = await import('@/lib/localQueries');
    if (useAuthStore.getState().auth === owner) {
      await upsertLocalPlaylist(`dl_${playlist.id}`, playlist.name, ids, playlist.comment);
    }
  }

  // The persisted manifest owns the whole selection, the normal queue only
  // owns one window. Pause, notification controls and concurrency remain shared.
  async function runLibrary(owner: SubsonicAuth, initial: Db.LibraryDownload,
    paused?: { page: { seq: number; songs: Song[] }; staged: StagedProgress },
  ) {
    if (libraryWorker) return;
    const worker = {};
    libraryWorker = worker;
    const dir = serverDir(owner);
    let plan = initial, after = -1;
    const current = () => libraryWorker === worker && useAuthStore.getState().auth === owner;
    const running = () => current() && get().libraryTask?.status === 'active' && policyAllowed();
    try {
      // Reconstruct just the current paused window. downloadGroup blocks here
      // until Start all admits the same rows through the normal service gate.
      if (!paused && !await ensureProtection(owner, running)) return;
      while (paused || running()) {
        const page = paused?.page ?? await Db.nextLibraryPage(dir, plan.token, after);
        if (!page || !paused && !running()) return;
        const { seq, songs } = page;
        const albums = [...new Map(songs.map((song) => {
          const album = albumFromSong(song);
          return [album.id, album] as const;
        })).values()];
        await downloadGroup(LIBRARY_GROUP, songs, albums, { record: { key: LIBRARY_GROUP, songs, albums }, staged: paused?.staged });
        paused = undefined;
        if (!current()) return;
        const files = get().files;
        const retry = songs.filter((s) => !files[s.id]);
        // Keep failed IDs for Start all, but do not let an unavailable song
        // block subsequent pages. A denied preflight must not spin through them.
        if (retry.length && !get().queue.some((entry) => entry.groups.includes(LIBRARY_GROUP)
          && entry.status === 'failed' && retry.some((s) => s.id === entry.song.id))) return;
        plan = { ...plan, completed: plan.completed + songs.length - retry.length };
        await Db.finishLibraryPage(dir, plan, seq, current, retry);
        after = seq;
        if (!current()) return;
        queue.compactCompleted(LIBRARY_GROUP);
        if (plan.completed === plan.total) {
          set({ libraryTask: undefined });
          useToast.getState().show(tg('{n} songs downloaded', { n: plan.total }));
          return;
        }
        set({ libraryTask: { ...plan, status: get().libraryTask?.status ?? 'active' } });
      }
    } catch {
      // Retain the current window for a later explicit retry.
    } finally {
      if (current()) {
        libraryWorker = undefined;
        const task = get().libraryTask;
        if (task?.status === 'active') {
          if (!policyAllowed() || AppState.currentState !== 'active') restoredOwners.delete(owner);
          set({ libraryTask: { ...task, status: 'retry' } });
        }
        reconcileProtection(queue.getActivity());
      }
    }
  }

  /** Existing group entry points all feed one per-account, per-song queue. */
  async function downloadGroup(groupKey: string, songs: Song[], albums: Album[],
    options?: { record?: Db.PendingDownload; staged?: StagedProgress; playlist?: Db.PendingDownload['playlist'] },
  ): Promise<void> {
    const intent = useAuthStore.getState().auth;
    if (!intent || !policyAllowed()) {
      if (intent && useSettings.getState().downloadWifiOnly && useNetworkType.getState().cellular)
        useToast.getState().show(tg('Connect to Wi-Fi to download'));
      return;
    }
    const groupId = `${scope(intent)}|${groupKey}`;
    if (groupRuns.has(groupId)) return;
    const dir = serverDir(intent);
    if (clearing.has(dir)) return;
    const seen = new Set<string>();
    const pending = songs.filter((song) => {
      if (get().files[song.id] || song.url || song.localUri || seen.has(song.id)) return false;
      seen.add(song.id); return true;
    });
    const playlist = options?.record?.playlist ?? options?.playlist;
    const journalSongs = playlist ? songs.filter((song) => !song.url && !song.localUri) : pending;
    if (!pending.length) {
      await copyDownloadedPlaylist(playlist, journalSongs, intent).catch(() => {});
      if (options?.record && useAuthStore.getState().auth === intent) await Db.removePendingDownload(dir, groupKey).catch(() => {});
      return;
    }
    let cancel!: () => void, cancelled = false;
    const stopped = new Promise<'cancelled'>((resolve) => { cancel = () => { cancelled = true; resolve('cancelled'); }; });
    const group = { token: {}, keys: pending.map((song) => song.id), cancel };
    groupRuns.set(groupId, group);
    const preflight: Preflight = { auth: intent, epoch: protectionEpoch, songs: pending, cancelled: () => cancelled };
    preflights.add(preflight);
    const ownsJob = () => !cancelled && groupRuns.get(groupId) === group && useAuthStore.getState().auth === intent;
    const current = () => pending.length > 0 && preflight.epoch === protectionEpoch && ownsJob() && policyAllowed();
    let admitted = false;
    try {
    // Promote protection from the explicit user action, before an asynchronous
    // Wi-Fi preflight can finish after the phone has already locked.
    if (!options?.record) {
      const job: Db.PendingDownload = { key: groupKey, songs: journalSongs, albums, playlist };
      const saved = Db.savePendingDownload(dir, job, ownsJob).then(() => true, () => false);
      const [ready, persisted] = await Promise.all([ensureProtection(intent, current), saved]);
      if (!persisted && current()) {
        note('download queue: could not persist request');
        useToast.getState().show(tg("Couldn't complete the action"));
      }
      if (!ready || !persisted) return;
    } else if (!options.staged && !await ensureProtection(intent, current)) return;
    if (!current()) return;
    if (!options?.staged && useSettings.getState().downloadWifiOnly && await onMobileData()) {
      if (current()) useToast.getState().show(tg('Connect to Wi-Fi to download'));
      return;
    }
    if (!current() || !allowed()) return;
    const albumById = new Map(albums.map((album) => [album.id, album]));
    const preparingAlbumIds = new Set<string>();
    albumsInProgress.set(group.token, { dir, ids: preparingAlbumIds });
    const albumWork = new Map<string, Promise<void>>(), artistWork = new Map<string, Promise<void>>();
    const trackArt = new Map<string, string>();
    const ensureAlbum = async (song: Song, context: DownloadContext) => {
      const album = song.albumId ? albumById.get(song.albumId) : albumById.get(`dl-${hashKey(song.album || song.id)}`);
      if (!album) return;
      const existing = albumWork.get(album.id);
      if (existing) {
        try { await existing; return; }
        catch (error) {
          context.check();
          if (!(error instanceof DownloadInterrupted)) throw error;
          if (albumWork.get(album.id) === existing) albumWork.delete(album.id);
          return ensureAlbum(song, context);
        }
      }
      preparingAlbumIds.add(album.id);
      const work = (async () => {
        context.check();
        const [old] = await Db.albumsByIds(dir, [album.id]);
        context.check();
        const coverId = album.coverArt ?? album.id;
        const cover = old?.coverUri
          ? await downloadArt(context.auth, dir, old.coverUri, coverId, context.current)
          : await downloadCover(context.auth, dir, album, context.current);
        context.check();
        const own = new Set(pending.filter((track) => track.albumId === album.id && track.coverArt && track.coverArt !== coverId).map((track) => track.coverArt!));
        const downloadedTracks = new Map<string, SavedArtwork>();
        for (const id of own) {
          context.check();
          const previous = old?.trackCovers?.[id];
          const art = previous
            ? await downloadArt(context.auth, dir, previous, id, context.current)
            : await downloadTrackArt(context.auth, dir, id, context.current);
          context.check();
          if (art) downloadedTracks.set(id, art);
        }
        await locked(async () => {
          context.check();
          const [latest] = await Db.albumsByIds(dir, [album.id]);
          const coverUri = latest?.coverUri ?? cover?.uri;
          const trackCovers = { ...latest?.trackCovers };
          const trackBytes = new Map<string, number>();
          for (const [id, art] of downloadedTracks) {
            const uri = trackCovers[id] ?? art.uri;
            trackCovers[id] = uri;
            trackArt.set(id, uri);
            if (uri === art.uri) trackBytes.set(uri, art.bytes);
          }
          let artBytes = coverUri && coverUri === cover?.uri ? cover.bytes : coverUri ? await fileSize(coverUri) : 0;
          for (const uri of new Set(Object.values(trackCovers))) artBytes += trackBytes.get(uri) ?? await fileSize(uri);
          context.check();
          await Db.addToCatalog(dir, { albums: [toLocalAlbum(album, coverUri, artBytes,
            Object.keys(trackCovers).length ? trackCovers : undefined)] });
          if (context.current()) for (const [id, uri] of Object.entries(trackCovers)) registerCover(id, uri);
        });
        context.check();
        const key = normKey(album.artist || UNKNOWN_ARTIST);
        let artist = artistWork.get(key);
        if (!artist) { artist = saveAlbumArtist(context.auth, dir, album, context.current); artistWork.set(key, artist);
          void artist.catch(() => { if (artistWork.get(key) === artist) artistWork.delete(key); }); }
        await artist; context.check();
      })();
      albumWork.set(album.id, work);
      void work.catch(() => { if (albumWork.get(album.id) === work) albumWork.delete(album.id); });
      return work;
    };
    const reportFailure = createDownloadFailureReporter(note);
    const promises = pending.map((song) => {
      const suffix = String(Date.now()) + String(++sequence);
      let transfer: ReturnType<typeof FileSystem.createDownloadResumable> | undefined;
      let transferAuth: SubsonicAuth | undefined, transferUrl = '', resume = false, offset = 0;
      let originalFallback: SubsonicAuth | undefined;
      let response: FileSystem.FileSystemDownloadResult | undefined;
      let part = '', final = '', dlBitRate: number | undefined, moved = false, committed = false, ownsFinal = false, expectedTotal = 0;
      let checkpoint: Checkpoint | undefined;
      let publishing: Promise<void> | undefined;
      let diagnosticTarget: { ext: string; bitRate?: number } | undefined;
      const cleanup = async () => {
        await publishing?.catch(() => {});
        if (part) {
          await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => {});
          await FileSystem.deleteAsync(part + '.resume', { idempotent: true }).catch(() => {});
          if (!committed) await Db.forgetPart(dir, song.id, part).catch(() => {});
        }
        checkpoint = undefined;
        transfer = undefined;
        resume = false;
        offset = 0;
        const lrc = part ? siblingLrcUri(part) : null;
        if (lrc) await FileSystem.deleteAsync(lrc, { idempotent: true }).catch(() => {});
        if (moved && ownsFinal && !committed) {
          await FileSystem.deleteAsync(final, { idempotent: true }).catch(() => {});
          const ownLrc = siblingLrcUri(final);
          if (ownLrc) await FileSystem.deleteAsync(ownLrc, { idempotent: true }).catch(() => {});
          moved = false; ownsFinal = false; response = undefined; transfer = undefined; resume = false; offset = 0; expectedTotal = 0;
        }
      };
      const initial = options?.staged?.get(song.id);
      return queue.add(song, groupKey, async (context) => {
        try {
          context.check();
          if (groupKey === LIBRARY_GROUP) {
            const free = await FileSystem.getFreeDiskStorageAsync();
            context.check();
            if (!(free >= LIBRARY_DISK_RESERVE)) {
              const task = get().libraryTask;
              if (task) set({ libraryTask: { ...task, status: 'space' } });
              void get().pauseAll().catch(() => {});
              throw new DownloadInterrupted('Low disk space');
            }
          }
          await FileSystem.makeDirectoryAsync(`${dir}files/`, { intermediates: true }); context.check();
          await ensureAlbum(song, context); context.check();
          for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
            try {
              const source = originalFallback === context.auth ? fileUrlFor(context.auth, song, 0, '') : songFileUrl(context.auth, song);
              diagnosticTarget = { ext: source.ext, bitRate: source.bitRate };
              if (!response) {
                // A stale native transfer is never reused across accounts or codecs.
                if (transfer && (source.url !== transferUrl || transferAuth !== context.auth)) {
                  await cleanup(); context.check();
                }
                // Android always appends on resume. A file can be replaced
                // without changing size during even a brief pause. Revalidate
                // the durable marker just like a cold resume, never rely on
                // the old native object's byte count or request headers.
                if (transfer && resume && Platform.OS === 'android') {
                  const marker = source.bitRate == null
                    ? await inspectCheckpoint(FileSystem, dir, hashKey(song.id), source.ext, part.slice(dir.length + 6))
                    : undefined;
                  context.check();
                  if (!marker || marker.part !== part || (checkpoint &&
                    (checkpoint.tag !== marker.tag || checkpoint.total !== marker.total))) {
                    await cleanup(); context.check();
                  } else {
                    checkpoint = marker;
                    transfer = undefined;
                  }
                }
                if (!transfer) {
                  const key = hashKey(song.id);
                  if (!checkpoint && Platform.OS === 'android' && source.bitRate == null && attempt === 1) {
                    const previous = await Db.savedPart(dir, song.id);
                    context.check();
                    if (previous) checkpoint = await inspectCheckpoint(FileSystem, dir, key, source.ext, previous);
                    context.check();
                  }
                  part = checkpoint?.part ?? audioPart(dir, key, suffix, source.ext);
                  final = finalAudioPath(part);
                  dlBitRate = source.bitRate;
                  await Db.rememberPart(dir, song.id, part, dlBitRate == null, context.current);
                  context.check();
                  transferUrl = source.url; transferAuth = context.auth;
                  resume = !!checkpoint;
                  offset = checkpoint?.offset ?? 0;
                  if (checkpoint || initial) context.progress(offset, checkpoint?.total ?? 0);
                  transfer = FileSystem.createDownloadResumable(source.url, part,
                    checkpoint ? { headers: { 'If-Range': checkpoint.tag, 'Accept-Encoding': 'identity' } } : {},
                    (progress) => context.progress(progress.totalBytesWritten, progress.totalBytesExpectedToWrite),
                    checkpoint ? String(offset) : undefined);
                }
                // Recreate the callback on resume: the old callback belongs to
                // the previous run's owner, and must remain inert after pause.
                else if (resume) {
                  const saved = transfer.savable();
                  if (/^\d+$/.test(saved.resumeData ?? '')) { offset = await fileSize(part); saved.resumeData = String(offset); context.check(); }
                  transfer = FileSystem.createDownloadResumable(source.url, part, saved.options, (progress) => {
                    context.progress(progress.totalBytesWritten, progress.totalBytesExpectedToWrite);
                  }, saved.resumeData);
                }
                const currentTransfer = transfer;
                const unbind = context.transfer({
                  pause: async () => {
                    const saved = await currentTransfer.pauseAsync(); resume = true;
                    offset = /^\d+$/.test(saved.resumeData ?? '') ? Number(saved.resumeData) : await fileSize(part);
                  },
                  cancel: async () => { await currentTransfer.cancelAsync(); await cleanup(); },
                });
                const wasResume = resume;
                try { response = await (wasResume ? currentTransfer.resumeAsync() : currentTransfer.downloadAsync()); }
                finally { unbind(); }
                context.check();
                // Android's native downloader appends for every resumeData.
                // A server ignoring Range must restart, never concatenate two
                // full audio files and register corrupt offline media.
                if (wasResume && response) {
                  const range = header(response.headers, 'content-range');
                  expectedTotal = acceptsRange(offset, range, header(response.headers, 'etag'), checkpoint);
                  if (response.status !== 206 || !expectedTotal || header(response.headers, 'content-encoding')) {
                    response = undefined; transfer = undefined; resume = false; offset = 0;
                    await cleanup(); context.check();
                    if (attempt === ATTEMPTS) throw new TransferError('Invalid resumed response', 416);
                    continue;
                  }
                } else if (response) {
                  if (response.status === 206) throw new TransferError('Unexpected partial response', 416);
                  expectedTotal = header(response.headers, 'content-encoding') ? 0 : Number(header(response.headers, 'content-length')) || 0;
                }
              }
              if (source.bitRate != null && !moved && !resume && response && await isTranscodeRefusal(response, part, expectedTotal)) {
                context.check();
                throw new TransferError('Server refused audio transcoding', response.status, true);
              }
              if (!response || (response.status !== 200 && response.status !== 206)) throw new TransferError(`HTTP ${response?.status}`, response?.status);
              if (isErrorBody(response.headers)) throw new TransferError('error body, not audio', 200);
              context.check();
              const bytes = moved ? await fileSize(final) : await fileSize(part); context.check();
              if (bytes <= 0 || expectedTotal > 0 && bytes !== expectedTotal) throw new TransferError('incomplete audio file', 200);
              netTally('stream.view (download)', bytes);
              context.progress(bytes, bytes);
              await cacheLyricsForDownload(context.auth, song, moved ? final : part, context.current); context.check();
              const local = toLocalSong(song, final, dlBitRate, bytes, song.coverArt ? trackArt.get(song.coverArt) : undefined);
              if (!moved) {
                ownsFinal = !(await FileSystem.getInfoAsync(final)).exists; context.check();
                if (!ownsFinal) throw new TransferError('Download destination occupied', 409);
                await Db.prepareAudioPublish(dir, part, local); context.check();
                await FileSystem.moveAsync({ from: part, to: final }); moved = true; context.check();
              }
              const sourceLrc = siblingLrcUri(part), targetLrc = siblingLrcUri(final);
              if (sourceLrc && targetLrc && (await FileSystem.getInfoAsync(sourceLrc)).exists) {
                context.check(); await FileSystem.moveAsync({ from: sourceLrc, to: targetLrc }); context.check();
              }
              context.check();
              if (!committed) {
                publishing = Db.addToCatalog(dir, { songs: [local], publishedPart: part }).then(() => { committed = true; });
                await publishing;
                await FileSystem.deleteAsync(part + '.resume', { idempotent: true }).catch(() => {});
              }
              context.check();
              set((state) => {
                const dlBitRates = { ...state.dlBitRates };
                if (dlBitRate == null) delete dlBitRates[song.id];
                else dlBitRates[song.id] = dlBitRate;
                return { files: { ...state.files, [song.id]: final }, dlBitRates };
              });
              resetCatalogCache();
              return;
            } catch (error) {
              if (!context.current()) throw new DownloadInterrupted('Download paused or cancelled');
              const status = error instanceof TransferError ? error.status : undefined;
              if (!moved) { response = undefined; transfer = undefined; resume = false; offset = 0; await cleanup(); }
              if (error instanceof TransferError && error.transcodeRefused && originalFallback !== context.auth) {
                context.check();
                originalFallback = context.auth;
                part = ''; final = ''; expectedTotal = 0; transferUrl = '';
                context.progress(0, 0);
                note(`transcode refused, taking the original instead of ${diagnosticTarget?.ext} ${diagnosticTarget?.bitRate}k`);
                attempt--;
                continue;
              }
              if (attempt === ATTEMPTS || !worthRetrying(status)) throw error;
              const lease = protection?.auth === context.auth ? protection.lease : undefined;
              if (lease) await lease.wait(RETRY_PAUSE_MS * attempt);
              else await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS * attempt));
              context.check();
            }
          }
        } catch (error) {
          if (context.current() && !(error instanceof DownloadInterrupted)) reportFailure(song, error, diagnosticTarget);
          // Paused partial audio remains resumable. Cancellation removes only
          // this run's temporary file, never a completed canonical download.
          if (context.current() || context.cancelled()) await cleanup();
          throw error;
        }
      }, true, cleanup, undefined, initial);
    });
    admitted = true;
    preflights.delete(preflight);
    if (options?.staged) void queue.pauseAll();
    else queue.sync();
    try {
      const result = await Promise.race([Promise.all(promises), stopped]);
      if (useAuthStore.getState().auth !== intent || groupRuns.get(groupId) !== group) return;
      invalidate();
      if (result === 'cancelled') useToast.getState().show(tg('Download stopped'));
      else {
        await copyDownloadedPlaylist(playlist, journalSongs, intent).catch(() => {});
        if (result.every((status) => status === 'completed') && groupRuns.get(groupId) === group
          && useAuthStore.getState().auth === intent) await Db.removePendingDownload(dir, groupKey).catch(() => {});
        if (useAuthStore.getState().auth !== intent) return;
        const failed = result.filter((status) => status === 'failed').length;
        if (!useAuthStore.getState().offline && result.some((status) => status === 'completed')) void mirrorAlbumTracklists(intent, pending);
        if (failed) useToast.getState().show(tg("{n} songs couldn't be downloaded", { n: failed }));
        else if (groupKey !== LIBRARY_GROUP && result.every((status) => status === 'completed')) useToast.getState().show(pending.length === 1
          ? tg('Song downloaded') : tg('{n} songs downloaded', { n: pending.length }));
      }
    } finally {
      if (groupRuns.get(groupId) === group) groupRuns.delete(groupId);
      queue.sync();
    }
    } catch {
      // Service promotion errors already surface at their source. No audio
      // starts under an unprotected Android owner; existing tasks stay paused.
    } finally {
      preflights.delete(preflight);
      albumsInProgress.delete(group.token);
      if (!admitted) restoredOwners.delete(intent);
      if (groupRuns.get(groupId) === group) groupRuns.delete(groupId);
      queue.sync();
    }
  }

  return {
    files: {},
    dlBitRates: {},
    active: {}, queue: [], queuePaused: false, backgroundError: undefined,
    startLibrary: async (owner, plan) => {
      const epoch = jobsEpoch;
      const current = () => epoch === jobsEpoch && useAuthStore.getState().auth === owner && get().hydrated
        && !get().libraryTask && get().catalogReady && !clearing.has(serverDir(owner)) && policyAllowed();
      if (!current() || !await Db.confirmLibrary(serverDir(owner), plan, current)) return false;
      if (current()) {
        const paused = get().queuePaused;
        set({ libraryTask: { ...plan, status: paused ? 'paused' : 'active' } });
        if (!paused) void runLibrary(owner, plan);
      }
      return true;
    },
    pauseAll: async () => {
      jobsEpoch++;
      const task = get().libraryTask;
      if (task && task.status !== 'space') set({ libraryTask: { ...task, status: 'paused' } });
      protectionEpoch++;
      set({ backgroundError: undefined });
      const auth = useAuthStore.getState().auth;
      const paused = queue.pauseAll();
      await Promise.all([paused, auth && Db.setPendingDownloadsPaused(serverDir(auth), true, () => useAuthStore.getState().auth === auth)]);
      // The queue's activity callback releases only after the last real worker
      // settles. A resumed/new group may already share this same native owner.
      reconcileProtection(queue.getActivity());
    },
    resumeAll: async () => {
      const auth = useAuthStore.getState().auth;
      if (!auth || !policyAllowed()) return;
      const epoch = ++jobsEpoch;
      const current = () => jobsEpoch === epoch && useAuthStore.getState().auth === auth;
      await Db.setPendingDownloadsPaused(serverDir(auth), false, current);
      if (!current()) return;
      await restoreDownloads(true, epoch);
      if (current()) await queue.resumeAll();
    },
    cancelAll: async () => {
      jobsEpoch++;
      libraryWorker = undefined;
      set({ libraryTask: undefined });
      protectionEpoch++;
      set({ backgroundError: undefined });
      const auth = useAuthStore.getState().auth;
      if (auth) for (const [key, group] of groupRuns) if (key.startsWith(scope(auth) + '|')) group.cancel();
      await Promise.all([queue.cancelAll(), auth && Db.removePendingDownload(serverDir(auth), null)]);
      reconcileProtection(queue.getActivity());
    },
    hydrated: false, catalogReady: false,
    enqueueExternal: (song, group, run, cleanup, permitted) => queue.add(song, group, run, false, cleanup, permitted),
    forgetExternal: (ids) => queue.forget(ids),
    cancelExternal: (group, ownerScope) => queue.cancelGroup(group, ownerScope),
    syncExternal: () => queue.sync(),

    hydrate: async () => {
      const run = ++hydrateRun;
      const active = activeServerDir();
      if (!active) {
        set({ files: {}, dlBitRates: {}, hydrated: true, catalogReady: false });
        return;
      }
      const owns = () => run === hydrateRun && activeServerDir() === active;
      // Only the active server account can publish a download map. Two
      // columns let the offline queue restore without opening the full catalog.
      let files: Record<string, string> | undefined;
      for (let attempt = 1; attempt <= 2 && owns(); attempt++) {
        try {
          files = await timed('downloads hydrate', () => Db.downloadedFiles(active));
          break;
        } catch {
          if (!owns()) return;
          // Database errors can contain local paths or media details.
          note(`downloads hydrate: catalog read failed (attempt ${attempt}/2)`);
          if (attempt === 1) await new Promise<void>((resolve) => setTimeout(resolve, 1000));
        }
      }
      if (!owns()) return;
      if (!files) {
        // Release startup without replacing a previously loaded index with an
        // empty one. A successful read of an empty catalog still sets files.
        set({ hydrated: true, catalogReady: false });
        return;
      }
      set({ files, hydrated: true, catalogReady: true });
      setTimeout(() => {
        if (owns() && !Object.keys(get().active).length && !clearing.has(active)) {
          void Db.retryFileDeletes(active, owns, 128).catch(() => {});
        }
      }, 5000);
      setTimeout(() => { if (owns()) void restoreDownloads(); }, 1000);
      // Not on the way in: it may fetch pictures, though only ever once.
      setTimeout(() => { if (owns()) void sweepTrackCovers(); }, 20_000);
      // The bitrates come after, on their own: nothing on the way in reads
      // them, and digging them out of the rows' JSON is the expensive half of
      // what this used to ask for (see `downloadedBitRates`).
      void timed('downloads bitrates', () => Db.downloadedBitRates(active)).then((dlBitRates) => {
        if (owns()) set({ dlBitRates });
      }).catch(() => {});
    },

    downloadAlbum: async (album, songs) => {
      await downloadGroup(`album:${album.id}`, songs, [album]);
    },

    downloadArtist: async (artistId, songs, albums) => {
      await downloadGroup(`artist:${artistId}`, songs, albums);
    },

    downloadSong: async (song) => {
      await downloadGroup(`song:${song.id}`, [song], [albumFromSong(song)]);
    },

    downloadSongs: async (songs) => {
      // Involved albums: those of the songs (partial entry if needed).
      const byId = new Map<string, Album>();
      for (const s of songs) {
        const al = albumFromSong(s);
        if (!byId.has(al.id)) byId.set(al.id, al);
      }
      // Unique key: each batch is an ephemeral group without its own progress UI.
      await downloadGroup(`batch:${Date.now()}`, songs, Array.from(byId.values()));
    },

    downloadPlaylist: async (playlist, songs) => {
      // Involved albums: those of the songs (partial entry if needed).
      const byId = new Map<string, Album>();
      for (const s of songs) {
        const al = albumFromSong(s);
        if (!byId.has(al.id)) byId.set(al.id, al);
      }
      await downloadGroup(`playlist:${playlist.id}`, songs, Array.from(byId.values()), {
        playlist: { id: playlist.id, name: playlist.name, comment: playlist.comment },
      });
    },

    downloadGenre: async (genre, songs) => {
      // Involved albums: those of the songs (partial entry if needed).
      const byId = new Map<string, Album>();
      for (const s of songs) {
        const al = albumFromSong(s);
        if (!byId.has(al.id)) byId.set(al.id, al);
      }
      // Keyed by name, which is what a genre is: the servers give it no id of
      // their own that every backend agrees on, and it is what the screen is
      // routed by.
      await downloadGroup(`genre:${genre}`, songs, Array.from(byId.values()));
    },

    downloadFavorites: async (songs) => {
      // Involved albums: those of the songs (partial entry if needed).
      const byId = new Map<string, Album>();
      for (const s of songs) {
        const al = albumFromSong(s);
        if (!byId.has(al.id)) byId.set(al.id, al);
      }
      await downloadGroup('favorites', songs, Array.from(byId.values()));
    },

    cancelDownload: (groupKey) => {
      const auth = useAuthStore.getState().auth;
      if (!auth) return;
      jobsEpoch++;
      const groupId = `${scope(auth)}|${groupKey}`;
      groupRuns.get(groupId)?.cancel();
      groupRuns.delete(groupId);
      queue.cancelGroup(groupKey);
      void Db.removePendingDownload(serverDir(auth), groupKey).catch(() => {});
    },

    deleteSongs: async (songIds) => {
      const auth = useAuthStore.getState().auth, epoch = removalEpoch;
      // Count unique catalog entries, not the requested size. Capturing the
      // directory now prevents a queued delete from choosing a later account.
      const active = activeServerDir();
      if (!auth || !active) return 0;
      const known = get().files;
      songIds = [...new Set(songIds)].filter((id) => !!known[id]);
      if (!songIds.length) return 0;
      const removed = new Set(songIds), removedEntries = new Set<string>();
      for (const claim of preflights) if (claim.auth === auth) {
        for (let index = claim.songs.length - 1; index >= 0; index--) {
          if (removed.has(claim.songs[index].id)) claim.songs.splice(index, 1);
        }
      }
      const drained = queue.forget(songIds);
      // The state goes first, before touching the disk: deleting used to show
      // nothing at all until the files were gone, and behind an ongoing
      // download that could be a very long while — long enough to look broken
      // and be retried (#48).
      set((st) => {
        const files = { ...st.files };
        const dlBitRates = { ...st.dlBitRates };
        for (const id of songIds) {
          delete files[id];
          delete dlBitRates[id];
        }
        return { files, dlBitRates };
      });
      // Only the catalog view: the rows already follow `files`, and offline the
      // lists come from a catalog that hasn't changed yet, so asking every
      // screen to re-read here was a full refresh to show the same thing. The
      // one at the end, once the songs are actually gone, is the real one.
      resetCatalogCache();
      await drained;
      await locked(async () => {
        const current = () => auth === useAuthStore.getState().auth && epoch === removalEpoch;
        if (!current()) throw new Error('Download owner changed');
        const preparingAlbums = new Set<string>();
        for (const { dir, ids } of albumsInProgress.values()) {
          if (dir === active) for (const id of ids) preparingAlbums.add(id);
        }
        try {
          const gone = await Db.removeFromCatalog(active, songIds, preparingAlbums, known);
          for (const s of gone.songs) removedEntries.add(s.id);
          for (const a of gone.albums) {
            if (current()) for (const id of Object.keys(a.trackCovers ?? {})) forgetCover(id);
          }
          if (await Db.retryFileDeletes(active, current)) throw new Error('Download cleanup pending');
        } catch (error) {
          // A failed transaction did not remove the indexed songs. Recover the
          // optimistic UI from disk, including the case of a failed unlink.
          if (current()) await get().hydrate();
          throw error;
        } finally {
          if (current()) invalidate();
        }
      });
      return removedEntries.size;
    },

    forgetIfMissing: async (songId) => {
      const epoch = removalEpoch;
      const uri = get().files[songId];
      if (!uri) return false;
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (info.exists && ((info as { size?: number }).size ?? 1) > 0) return false;
      } catch {
        return false;
      }
      if (epoch !== removalEpoch || get().files[songId] !== uri) return false;
      await get().deleteSongs([songId]);
      return true;
    },

    stopProfile: async (owner) => {
      // Called under auth's session write lock, after the account goes
      // inactive and before closing (or deleting) its catalog.
      const dir = serverDir(owner), profile = scope(owner);
      if (activeServerDir() === dir || clearing.has(dir)) throw new Error('Download profile is busy');
      clearing.add(dir);
      try {
        for (const [key, group] of groupRuns) if (key.startsWith(profile + '|')) {
          group.cancel();
          groupRuns.delete(key);
        }
        await queue.removeProfile(profile);
        await locked(() => Db.flushDownloadWrites());
        if (activeServerDir() === dir) throw new Error('Download owner changed');
      } finally {
        clearing.delete(dir);
      }
    },

    clearAll: async (expectedFiles) => {
      const owner = useAuthStore.getState().auth, epoch = removalEpoch;
      if (!owner || !get().catalogReady) throw new Error('Download catalog unavailable');
      if (expectedFiles && get().files !== expectedFiles) throw new Error('Download list changed');
      const dir = serverDir(owner);
      if (clearing.has(dir)) throw new Error('Download clear in progress');
      const current = () => epoch === removalEpoch && useAuthStore.getState().auth === owner;
      clearing.add(dir);
      try {
        artworkRepairEpoch++;
        jobsEpoch++;
        libraryWorker = undefined;
        set({ libraryTask: undefined });
        for (const [key, group] of groupRuns) if (key.startsWith(scope(owner) + '|')) {
          group.cancel();
          groupRuns.delete(key);
        }
        // RSS work shares the native service but owns its own files and tasks.
        const music = get().queue.filter(row => !row.song.podcastChannelId).map(row => row.song.id);
        await queue.forget(music);
        if (!current()) throw new Error('Download owner changed');
        await Db.removePendingDownload(dir, null);
        const files = await Db.downloadedFiles(dir);
        if (!current()) throw new Error('Download owner changed');
        // Never widen a confirmed deletion to a track published while we waited.
        if (expectedFiles && (get().files !== expectedFiles || Object.keys(files).length !== Object.keys(expectedFiles).length
          || Object.keys(files).some(id => files[id] !== expectedFiles[id]))) throw new Error('Download list changed');
        if (!expectedFiles) set({ files });
        await get().deleteSongs(Object.keys(files));
        if (!current()) throw new Error('Download owner changed');
        if (await Db.retryFileDeletes(dir, current)) throw new Error('Download cleanup pending');
        if (!current()) throw new Error('Download owner changed');
        const { deleteLocalPlaylistsByPrefix } = await import('@/lib/localQueries');
        if (current()) await deleteLocalPlaylistsByPrefix('dl_');
      } finally {
        clearing.delete(dir);
        reconcileProtection(queue.getActivity());
      }
    },

    usageBytes: async () => timed('storage used', async () => {
      const dir = activeServerDir(), epoch = removalEpoch;
      if (!dir) return 0;
      const { known, missing } = await Db.usageBytes(dir);
      if (epoch !== removalEpoch || activeServerDir() !== dir) throw new Error('Download owner changed');
      return known + (missing.length ? await measureMissing(dir, missing) : 0);
    }),
  };
});

export async function stopDownloadProfile(auth: SubsonicAuth): Promise<void> {
  await useDownloads.getState().stopProfile(auth);
}

async function examineFiles(clean: boolean, current: () => boolean) {
  const dir = activeServerDir(), run = hydrateRun;
  const { files, catalogReady } = useDownloads.getState();
  if (!dir || !catalogReady) throw new Error('Download catalog unavailable');
  const owns = () => current() && run === hydrateRun && dir === activeServerDir()
    && files === useDownloads.getState().files && !clearing.has(dir);
  return locked(async () => {
    if (!owns()) throw new Error('Download owner changed');
    const activity = await Db.fileActivity(dir);
    return reconcileMusicFiles(FileSystem, dir, files, activity, owns, clean);
  });
}

export function inspectDownloadFiles(current = () => true) {
  return examineFiles(false, current);
}

export async function cleanDownloadTemporaries(current = () => true) {
  return (await examineFiles(true, current)).temporary;
}

/** State of a group's download button (album/playlist header). */
export function groupDownloadState(
  st: Pick<DownloadsState, 'files' | 'active'>,
  groupKey: string,
  songIds: string[],
): { status: 'none' | 'active' | 'done'; progress: number } {
  const relevant = [...new Set(songIds.filter(Boolean))];
  const g = st.active[groupKey];
  if (g) {
    const finished = relevant.reduce((count, id) => count + Number(!!st.files[id]), 0);
    const previous = Math.max(0, finished - g.done);
    return { status: 'active', progress: Math.min(1, (g.done + previous + g.fraction) / Math.max(1, g.total + previous, relevant.length)) };
  }
  if (relevant.length > 0 && relevant.every((id) => st.files[id])) {
    return { status: 'done', progress: 1 };
  }
  return { status: 'none', progress: 0 };
}
