import type { Album, Artist, Playlist, Song, SubsonicAuth } from '@/api/backend';
import type { DownloadContext, DownloadQueueItem } from '@/lib/downloadQueue';
import type * as Db from '@/lib/downloadsDb';

export interface GroupProgress {
  done: number;
  total: number;
  /** Sum of real partial fractions across the group's unfinished songs. */
  fraction: number;
}

/** Mergeable view by the local profile (artists derived from albums). */
export interface DownloadsCatalog {
  songs: Song[];
  albums: Db.DlAlbum[];
  artists: (Artist & { coverUri?: string })[];
}

type LibraryTask = Db.LibraryDownload & { status: 'active' | 'paused' | 'space' | 'retry' };

export interface DownloadsState {
  libraryTask?: LibraryTask;
  startLibrary: (auth: SubsonicAuth, plan: Db.LibraryDownload) => Promise<boolean>;
  /** Song id (server) → uri of the downloaded file. */
  files: Record<string, string>;
  /**
   * Song id → bitrate (kbps) at which it was transcoded on download, if
   * transcoded. Queried by id (not by song object) because offline the player
   * may show the song from the server mirror, not the catalog. Only new
   * transcoded downloads have this.
   */
  dlBitRates: Record<string, number>;
  /** Progress per ongoing group: `album:<id>` / `playlist:<id>` / `artist:<id>`. */
  active: Record<string, GroupProgress>;
  queue: DownloadQueueItem[];
  queuePaused: boolean;
  backgroundError?: 'Background downloads could not start' | 'Background downloads stopped';
  pauseAll: () => Promise<void>;
  resumeAll: () => Promise<void>;
  cancelAll: () => Promise<void>;
  /**
   * `files` has been read from disk. Until then it is empty, which reads the
   * same as "nothing is downloaded" — and whoever decides something by that
   * (see the library mirror) would decide it wrong.
   */
  hydrated: boolean;
  /** True only when the current account has a positively read index. */
  catalogReady: boolean;
  hydrate: () => Promise<void>;
  downloadAlbum: (album: Album, songs: Song[]) => Promise<void>;
  downloadPlaylist: (playlist: Playlist, songs: Song[]) => Promise<void>;
  /**
   * Downloads an artist's discography (group `artist:<id>`). Receives songs
   * and albums already: the artist screen only has the album list, so
   * the caller is the one who already fetched them.
   */
  downloadArtist: (artistId: string, songs: Song[], albums: Album[]) => Promise<void>;
  /** Downloads all favorite songs (group 'favorites'). */
  /** Every song of a genre, gathered by the screen that asks (see the genre page). */
  downloadGenre: (genre: string, songs: Song[]) => Promise<void>;
  downloadFavorites: (songs: Song[]) => Promise<void>;
  downloadSong: (song: Song) => Promise<void>;
  /** Downloads a loose batch of songs (multiple selection). */
  downloadSongs: (songs: Song[]) => Promise<void>;
  /** RSS audio uses the same queue, limit, controls and native work lease.
   * Its metadata/files remain in the podcast database, outside music albums. */
  enqueueExternal: (song: Song, group: string, run: (context: DownloadContext) => Promise<void>,
    cleanup?: () => Promise<void>, permitted?: (groups: readonly string[]) => boolean) => Promise<'completed' | 'failed' | 'cancelled'>;
  forgetExternal: (ids: string[]) => Promise<void>;
  cancelExternal: (group: string, ownerScope?: string) => void;
  syncExternal: () => void;
  /** Stops an ongoing group download (already downloaded items are kept). */
  cancelDownload: (groupKey: string) => void;
  /** Deletes files for those songs and removes them from the catalog. */
  deleteSongs: (songIds: string[]) => Promise<number>;
  /**
   * Forgets a download whose file is not on the disk any more, and says whether
   * it did.
   *
   * The catalog is what the app goes by: a row here is a badge on the row, a
   * song that counts as playable offline and a file handed to the player
   * instead of the stream. A row whose file has gone is all three of those
   * promises broken at once, and the player is where it shows: it is the one
   * that gets handed the path (see `onPlaybackError`). An empty file counts as
   * gone: a download interrupted where nothing noticed is the same nothing to
   * play.
   *
   * Only when the file system answers. Not being able to look is not an answer,
   * and deleting somebody's download on the strength of it would be worse than
   * the failure it is trying to explain.
   */
  forgetIfMissing: (songId: string) => Promise<boolean>;
  stopProfile: (owner: SubsonicAuth) => Promise<void>;
  clearAll: (expectedFiles?: Record<string, string>) => Promise<void>;
  usageBytes: () => Promise<number>;
}
