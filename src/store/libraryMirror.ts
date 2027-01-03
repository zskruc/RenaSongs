/**
 * Server library mirror for offline mode.
 *
 * While online, viewing favorites, playlists, an album or an artist saves a
 * copy (per profile, like the download catalog). Offline with a server
 * account, the Library screen reads from here and marks each song as available
 * (downloaded) or not.
 *
 * It is NOT a mirror of the ENTIRE library: only favorited items, playlists and
 * whatever has downloads, which is what the Library screen shows. What was
 * never seen online won't be there.
 *
 * It lives in SQLite now (see `lib/mirrorDb`). It used to be one JSON file
 * rewritten in full for any change, and that is where its size limits came
 * from: playlists over five hundred songs left out, albums already downloaded
 * left out, purely to keep the file writable (#50). Those are gone. What
 * remains is a rule about what belongs here, which is a different thing.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';

import { COVER, type Album, type Artist, type Playlist, type Song, type Starred, type SubsonicAuth } from '@/api/subsonic';
import { hashKey } from '@/lib/localLibrary';
import { displayedCount, observeCount, restoredCounts, type PlaylistCounts, type StoredCount } from '@/lib/catalog/playlistCounts';
import { canPrune, type DownloadsView } from '@/lib/catalog/readiness';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { whenIdle } from '@/lib/idle';
import * as Db from '@/lib/mirrorDb';
import { mediaCacheBytes } from '@/lib/mediaCacheDb';
import {
  keepMirrorCovers,
  loadMirrorCovers,
  mirrorCoversInfo,
  type CoverWant,
} from '@/lib/mirrorCovers';
import { primaryUrl } from '@/lib/serverUrls';
import { useAuthStore } from './auth';

export type { AlbumDetail, ArtistDetail, PlaylistDetail } from '@/lib/mirrorDb';

export type { DownloadsView } from '@/lib/catalog/readiness';

function cleanupGuard(snapshot: DownloadsView) {
  const owns = captureLyricOwner();
  // Late binding breaks the downloads → mirror cycle. Always check the live
  // index again after idle scheduling and before executing a queued delete.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useDownloads } = require('./downloads') as typeof import('./downloads');
  return () => owns() && canPrune(snapshot, useDownloads.getState());
}

/**
 * What the offline copy holds. The covers are counted apart from the database
 * because they are most of it: one line saying "the copy takes 90 MB" tells
 * nobody which part to delete or why it grew.
 */
export type MirrorStats = Db.MirrorStats & { coverBytes: number; covers: number };

const DIR = FileSystem.documentDirectory + 'library-mirror/';

/**
 * Keeps the covers of what is being written (see `lib/mirrorCovers`). The
 * session is read here rather than there: that module is under the stores and
 * reaching back up for it was a require cycle.
 */
function keepCovers(profile: string, ids: (string | CoverWant | undefined)[]): void {
  const auth = useAuthStore.getState().auth;
  keepMirrorCovers(profile, auth, ids, () => useAuthStore.getState().auth === auth);
}

/** The folder they share and the name that tells this profile apart, or null
 *  without a session. */
export function pathsFor(auth: SubsonicAuth): { dir: string; profile: string } {
  // PRIMARY URL (not the active one): identifies the profile even when
  // switching networks, same as the download directory.
  return { dir: DIR, profile: hashKey(`${primaryUrl(auth)}|${auth.username}`) };
}

export function active(): { dir: string; profile: string } | null {
  const auth: SubsonicAuth | null = useAuthStore.getState().auth;
  if (!auth) return null;
  // PRIMARY URL (not the active one): identifies the profile even when
  // switching networks, same as the download directory.
  return { dir: DIR, profile: hashKey(`${primaryUrl(auth)}|${auth.username}`) };
}

/**
 * Is this album worth keeping offline?
 *
 * The mirror used to keep every album ever opened online, so it grew without
 * end (#50). What it is for is what the Library offers offline: favourites,
 * playlists, and whatever has downloads. That last one earns its place on a
 * half-downloaded album, where this is the only place the full tracklist
 * lives: without it the missing songs don't appear greyed out, the album just
 * looks shorter than it is.
 */
function worthKeepingAlbum(album: Db.AlbumSummary, files: Record<string, string>): boolean {
  return album.starred || album.songIds.some((id) => !!files[id]);
}

/** The same question where the album itself is at hand, on the way in. */
function worthKeepingAlbumOf(album: Album, songs: Song[], files: Record<string, string>): boolean {
  return worthKeepingAlbum(
    { id: album.id, starred: !!album.starred, songIds: songs.map((s) => s.id) },
    files,
  );
}

/** Artists with downloads are rebuilt offline from the download catalog, so
 *  only the favourited ones need to be here. */
function worthKeepingArtist(artist: Artist): boolean {
  return !!artist.starred;
}

/** Runs against the active profile's mirror, or gives up quietly. */
async function withMirror<T>(
  fn: (dir: string, profile: string) => Promise<T>,
  fallback: T,
): Promise<T> {
  const target = active();
  if (!target) return fallback;
  try {
    return await fn(target.dir, target.profile);
  } catch (e) {
    // A mirror that can't be read or written is a degraded offline mode, not
    // a reason to take the screen down with it. It is not something to hide
    // either: swallowing it is what made a broken read look like an empty
    // library, with the app quietly falling back to local files.
    if (__DEV__) console.log('[mirror] failed:', e);
    return fallback;
  }
}

/**
 * The cover a song's row draws, and how to get it.
 *
 * Asked of the server by the song's own cover id, which is one it certainly
 * answers, and looked up by the album's, which is what the row asks for
 * offline (see `songCoverUrl`). One file per album, not one per track: twenty
 * songs off one record want the same picture and dedupe onto it.
 */
function coverOfSong(s: Song): { from: string; keys: string[] } | undefined {
  const key = s.albumId;
  const from = s.coverArt ?? s.albumId;
  return key && from ? { from, keys: [key] } : undefined;
}


/**
 * A write, which is bookkeeping and not what anybody is waiting for.
 *
 * These run off the back of a fetch: opening an album stores it, and the songs
 * screen sorted by "recently added" fetches fifteen albums at once and stores
 * all fifteen. Each one is a transaction and a `JSON.stringify` per song, on
 * the same thread that is drawing the screen that asked. Waiting for the
 * interactions to finish costs nothing here and takes it off the way.
 */
function writeMirror(key: string, fn: (dir: string, profile: string) => Promise<unknown>): void {
  // The last word about a thing is the only one worth writing: a list refetched
  // five times while somebody browses is one row's worth of work, not five.
  const target = active();
  if (!target) return;
  queued.set(key, { profile: target.profile, fn });
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    whenIdle(() => void flushMirror());
  }, FLUSH_AFTER_MS);
}

/**
 * How long the queue waits before it is written, when nothing asks for it
 * sooner. Long enough to swallow the burst that a pull to refresh sets off,
 * short enough that little is lost if the app is killed.
 */
const FLUSH_AFTER_MS = 8000;
const queued = new Map<
  string,
  { profile: string; fn: (dir: string, profile: string) => Promise<unknown> }
>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<void> = Promise.resolve();

/**
 * Writes down everything waiting, and can be waited for.
 *
 * Going offline waits for it: that is the moment the mirror stops being a copy
 * of what you browsed and becomes the library itself, so nothing may still be
 * in a queue. Everything else lets it happen when it happens.
 */
export function flushMirror(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const batch = [...queued.values()];
  queued.clear();
  if (batch.length === 0) return flushing;
  flushing = flushing.then(async () => {
    for (const { profile: queuedFor, fn } of batch) {
      // Queued for a profile that is no longer the active one: what it holds
      // was fetched from that server and must not land in this mirror.
      await withMirror((dir, profile) => (profile === queuedFor ? fn(dir, profile) : Promise.resolve()), undefined);
      // A breath between one and the next. Writing an entry is a transaction
      // and a `JSON.stringify` per song, and a queue of them back to back holds
      // the thread for as long as it takes them all: the screen that was being
      // drawn waits, and so does the tab bar, which is what somebody sees as a
      // navigation that lags behind itself.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
  return flushing;
}

// Summaries and details arrive independently. Publish display corrections
// without writing a synthetic server count into the cache or the mirror.
interface PlaylistDisplay {
  profile: string;
  summaries: ReadonlyMap<string, Playlist>;
  counts: PlaylistCounts;
}

const countProfile = (s: { auth: SubsonicAuth | null; offline: boolean }) =>
  s.auth && !s.offline ? pathsFor(s.auth).profile : null;

export function usePlaylistDisplayCounts() {
  const profile = useAuthStore(countProfile);
  return useLibraryMirror(s => s.display?.profile === profile ? s.display.counts : undefined);
}

/** Cards only need to repaint if their own label changes. */
export function usePlaylistDisplayCount(playlist: Playlist | null) {
  const profile = useAuthStore(countProfile);
  return useLibraryMirror(s => playlist
    ? displayedCount(playlist, s.display?.profile === profile ? s.display.counts : undefined) : undefined);
}

interface MirrorState {
  display?: PlaylistDisplay;
  /** Profile whose mirror is open (empty = none). */
  profile: string;
  /** Opens the active profile's mirror, migrating its JSON the first time. */
  load: () => Promise<void>;
  saveStarred: (s: Starred) => void;
  preparePlaylistCounts: typeof preparePlaylistCounts;
  savePlaylists: (list: Playlist[], prepared?: PreparedCounts, review?: (id: string) => void) => void;
  savePlaylistDetail: (id: string, playlist: Playlist, songs: Song[], edit?: boolean) => void;
  savePlaylistDetails: (entries: { id: string; playlist: Playlist; songs: Song[] }[]) => void;
  saveAlbum: (id: string, album: Album, songs: Song[], downloads: DownloadsView) => void;
  saveArtist: (id: string, artist: Artist, albums: Album[]) => void;
  /**
   * Makes sure every album the stored songs belong to has its cover on the
   * phone. Cheap once it has caught up, and the only thing that reaches
   * playlists stored before covers were kept at all.
   */
  keepStoredCovers: () => void;
  /** Writes down everything waiting, for whoever cannot carry on without it. */
  flush: () => Promise<void>;
  /** Applies the "worth keeping" rule to what is already stored. Needs the
   *  downloads hydrated, so it is called after them. */
  prune: (downloads: DownloadsView, allowed?: () => boolean) => Promise<void>;
  /** Size and contents, for Settings › Downloads. */
  stats: () => Promise<MirrorStats>;

  // Reads. All of them go to the database: nothing is held in memory any more,
  // which is what a whole library sitting in a JS object used to cost.
  starred: () => Promise<Starred | undefined>;
  playlists: () => Promise<Playlist[] | undefined>;
  playlistDetail: (id: string) => Promise<Db.PlaylistDetail | undefined>;
  /** Song ids per stored playlist, without their tracklists. */
  playlistSongIds: () => Promise<Map<string, string[]>>;
  albumDetail: (id: string) => Promise<Db.AlbumDetail | undefined>;
  /** Of these songs, the ones whose cover is not their album's (#214). */
  ownCoverSongs: (ids: string[]) => Promise<{ id: string; album: string; cover: string }[]>;
  artistDetail: (id: string) => Promise<Db.ArtistDetail | undefined>;
  /** Name and albums for an artist with no entry of their own. */
  artistFallback: (id: string) => Promise<{ name?: string; albums: Album[] }>;
  song: (id: string) => Promise<Song | undefined>;
  songs: (ids: string[]) => Promise<Map<string, Song>>;
  playlistVersions: () => Promise<Record<string, string | undefined>>;
  albumIds: () => Promise<Set<string>>;
}

interface PreparedCounts {
  profile: string;
  current: () => boolean;
  pending: Promise<StoredCount[]>;
  rows?: StoredCount[];
}

// Read in parallel with getPlaylists. Normally even the very first card
// receives its count synchronously; a slow or unwritable disk never gates HTTP.
function preparePlaylistCounts(): PreparedCounts | undefined {
  const profile = countProfile(useAuthStore.getState());
  if (!profile) return;
  const current = captureLyricOwner();
  const pending = Db.storedPlaylistCounts(DIR, profile, current).catch(() => []);
  const prepared: PreparedCounts = { profile, current, pending };
  void pending.then(rows => { prepared.rows = rows; });
  return prepared;
}

function persistObservation(profile: string, id: string, counts: PlaylistCounts) {
  const row = counts.get(id);
  if (!row?.signature || !row.checkedAt || row.beforeSummary) return;
  void Db.recordPlaylistCount(DIR, profile, { id, changed: row.changed ?? null, count: row.count,
    signature: row.signature, checkedAt: row.checkedAt }, captureLyricOwner()).catch(() => {});
}

function readDisplayCounts(list: Playlist[], prepared = preparePlaylistCounts(), review?: (id: string) => void) {
  const profile = countProfile(useAuthStore.getState());
  if (!profile || !prepared || prepared.profile !== profile || !prepared.current()) return;
  const navidrome = useAuthStore.getState().auth?.serverType === 'navidrome';
  const summaries = new Map(list.map(p => [p.id, p]));
  const before = useLibraryMirror.getState().display;
  const counts = before?.profile === profile ? before.counts : new Map();
  const publish = (rows: StoredCount[], live: PlaylistCounts) => {
    const saved = restoredCounts(summaries, rows, live, navidrome);
    useLibraryMirror.setState({ display: { profile, summaries, counts: saved } });
    for (const [id, row] of live) if (row.beforeSummary) persistObservation(profile, id, saved);
    if (review) for (const [id, row] of saved) {
      if (row.review) { review(id); break; }
    }
  };
  if (prepared.rows) return publish(prepared.rows, counts);
  useLibraryMirror.setState({ display: { profile, summaries, counts } });
  void prepared.pending.then(rows => {
    const current = useLibraryMirror.getState().display;
    if (current?.summaries === summaries && prepared.current()) publish(rows, current.counts);
  });
}

function updateDisplayCount(playlist: Playlist, length: number) {
  const profile = countProfile(useAuthStore.getState());
  if (!profile) return;
  const previous = useLibraryMirror.getState().display;
  const state = previous?.profile === profile ? previous : { profile, summaries: new Map(), counts: new Map() };
  const counts = observeCount(state.counts, state.summaries.get(playlist.id), playlist, length);
  if (counts === state.counts) return;
  useLibraryMirror.setState({ display: { ...state, counts } });
  persistObservation(profile, playlist.id, counts);
}

export const useLibraryMirror = create<MirrorState>((set, get) => ({
  profile: '',

  load: async () => {
    const target = active();
    if (!target) {
      set({ profile: '', display: undefined });
      return;
    }
    if (get().profile === target.profile) return;
    // The previous profile's handle stays open on purpose: closing it here
    // raced with reads that were still in flight (see `mirrorDb`).
    const owns = captureLyricOwner();
    const db = await Db.mirrorDb(target.dir, target.profile).catch(() => undefined);
    if (!db || !owns()) return;
    // The covers this profile already has, so the shelves can draw them
    // offline (see `mirrorCovers`).
    await loadMirrorCovers(target.profile);
    if (owns()) set({ profile: target.profile });
  },

  saveStarred: (starred) => {
    writeMirror('starred', async (dir, profile) => {
      keepCovers(profile, [
        // One file per album, found by both names: the header asks by the
        // cover id the server gave (`al-123` on Subsonic) and a song row asks
        // by the album's own (`123`).
        ...starred.albums.map((a) => ({
          from: a.coverArt ?? a.id,
          keys: [a.coverArt ?? a.id, a.id],
        })),
        // The photo beside an album is asked for by `artistId`, which is not
        // the artist's own cover id either.
        ...starred.albums.map((a) => a.artistId),
        ...starred.artists.map((a) => ({
          from: a.coverArt ?? a.id,
          keys: [a.coverArt ?? a.id, a.id],
        })),
        // And the album behind every favourite song, which is the picture its
        // row draws offline (see `songCoverUrl`). Fetched by the song's own
        // cover id, which is one the server certainly answers, and found by the
        // album's, which is what the row will ask.
        ...starred.songs.map((s) => coverOfSong(s)),
      ]);
      await Db.saveEntry(dir, profile, 'starred', '', starred, starred.songs);
    });
  },

  preparePlaylistCounts,
  savePlaylists: (playlists, prepared, review) => {
    readDisplayCounts(playlists, prepared, review);
    writeMirror('playlists', async (dir, profile) => {
      keepCovers(
        profile,
        playlists.map((p) => ({ from: p.coverArt ?? p.id, keys: [p.coverArt ?? p.id, p.id], size: COVER.full })),
      );
      await Db.saveEntry(dir, profile, 'playlists', '', playlists);
    });
  },

  savePlaylistDetail: (id, playlist, songs, edit) => {
    // Optimistic edits are not observations of the server's reported count.
    if (!edit && playlist.id === id) updateDisplayCount(playlist, songs.length);
    writeMirror(`playlist:${id}`, async (dir, profile) => {
      // The playlist's own cover, and the album behind each of its songs: those
      // are the pictures the rows ask for offline. A playlist of five hundred
      // songs is a few hundred albums at most, deduplicated against what is
      // already saved and capped like everything else here.
      keepCovers(profile, [
        { from: playlist.coverArt ?? playlist.id, keys: [playlist.coverArt ?? playlist.id, playlist.id], size: COVER.full },
        ...songs.map((s) => coverOfSong(s)),
      ]);
      return Db.saveEntry(dir, profile, 'playlist', id, { playlist, songs }, songs);
    });
  },

  savePlaylistDetails: (entries) => {
    if (entries.length === 0) return;
    for (const e of entries) if (e.playlist.id === e.id) updateDisplayCount(e.playlist, e.songs.length);
    writeMirror(`playlists:${entries.map((e) => e.id).join(',')}`, async (dir, profile) => {
      keepCovers(profile, [
        ...entries.map((e) => ({
          from: e.playlist.coverArt ?? e.playlist.id,
          keys: [e.playlist.coverArt ?? e.playlist.id, e.playlist.id], size: COVER.full,
        })),
        ...entries.flatMap((e) => e.songs.map((s) => coverOfSong(s))),
      ]);
      for (const e of entries) {
        await Db.saveEntry(
          dir,
          profile,
          'playlist',
          e.id,
          { playlist: e.playlist, songs: e.songs },
          e.songs,
        );
      }
    });
  },

  saveAlbum: (id, album, songs, dl) => {
    const current = cleanupGuard(dl);
    writeMirror(`album:${id}`, async (dir, profile) => {
      if (worthKeepingAlbumOf(album, songs, dl.files)) {
        keepCovers(profile, [
          { from: album.coverArt ?? album.id, keys: [album.coverArt ?? album.id, album.id] },
          album.artistId,
        ]);
        await Db.saveEntry(dir, profile, 'album', id, { album, songs }, songs);
        return;
      }
      // Before the downloads are read from disk there is no telling a
      // downloaded album from a disposable one, so nothing is thrown away.
      if (!current()) return;
      // Dropped, not merely skipped, so unfavouriting takes it out on its own
      // the next time it is looked at.
      await Db.dropEntry(dir, profile, 'album', id, current);
    });
  },

  saveArtist: (id, artist, albums) => {
    writeMirror(`artist:${id}`, async (dir, profile) => {
      if (worthKeepingArtist(artist)) {
        keepCovers(profile, [
          { from: artist.coverArt ?? artist.id, keys: [artist.coverArt ?? artist.id, artist.id] },
          ...albums.map((a) => ({
            from: a.coverArt ?? a.id,
            keys: [a.coverArt ?? a.id, a.id],
          })),
        ]);
        await Db.saveEntry(dir, profile, 'artist', id, { artist, albums });
        return;
      }
      await Db.dropEntry(dir, profile, 'artist', id);
    });
  },

  keepStoredCovers: () => {
    writeMirror('covers', async (dir, profile) => {
      const [rows, playlists] = await Promise.all([Db.songCoverIds(dir, profile), Db.getPlaylists(dir, profile)]);
      keepCovers(
        profile,
        [
          ...rows.map((r) => ({ from: r.cover ?? r.album, keys: [r.album] })),
          ...(playlists ?? []).map((p) => ({ from: p.coverArt ?? p.id, keys: [p.coverArt ?? p.id, p.id], size: COVER.full })),
        ],
      );
    });
  },

  flush: () => flushMirror(),

  prune: async (dl, allowed = () => true) => {
    const owns = cleanupGuard(dl);
    const current = () => allowed() && owns();
    if (!current()) return;
    await withMirror(async (dir, profile) => {
      if (profile !== get().profile || !current()) return;
      await Db.pruneAlbums(dir, profile, album => worthKeepingAlbum(album, dl.files), current);
      if (current()) await Db.dropUnstarredArtists(dir, profile, current);
    }, undefined);
  },

  stats: () =>
    withMirror(async (dir, profile) => {
      const st = await Db.stats(dir, profile);
      st.bytes += await mediaCacheBytes(profile);
      // The covers are files of their own, next to the database rather than in
      // it, so `bytes` alone was leaving out most of what the copy takes.
      const covers = await mirrorCoversInfo(profile);
      return { ...st, coverBytes: covers.bytes, covers: covers.count };
    }, {
      bytes: 0,
      albums: 0,
      artists: 0,
      playlists: 0,
      starredSongs: 0,
      coverBytes: 0,
      covers: 0,
    }),

  starred: () => withMirror((d, p) => Db.getStarred(d, p), undefined),
  playlists: () => withMirror((d, p) => Db.getPlaylists(d, p), undefined),
  playlistDetail: (id) => withMirror((d, p) => Db.getPlaylistDetail(d, p, id), undefined),
  playlistSongIds: () =>
    withMirror((d, p) => Db.playlistSongIds(d, p), new Map<string, string[]>()),
  albumDetail: (id) => withMirror((d, p) => Db.getAlbumDetail(d, p, id), undefined),
  artistDetail: (id) => withMirror((d, p) => Db.getArtistDetail(d, p, id), undefined),
  artistFallback: (id) =>
    withMirror((d, p) => Db.artistFallback(d, p, id), { albums: [] as Album[] }),
  song: (id) => withMirror((d, p) => Db.getSong(d, p, id), undefined),
  songs: (ids) => withMirror((d, p) => Db.getSongs(d, p, ids), new Map<string, Song>()),
  playlistVersions: () => withMirror((d, p) => Db.playlistVersions(d, p), {}),
  albumIds: () => withMirror((d, p) => Db.albumIds(d, p), new Set<string>()),
  ownCoverSongs: (ids) => withMirror((d, p) => Db.ownCoverSongs(d, p, ids), []),
}));
