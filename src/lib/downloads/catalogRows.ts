import type { Album, Song } from '@/api/backend';
import type { DlAlbum } from '@/lib/downloadsDb';
import { normKey, UNKNOWN_ARTIST } from '@/lib/localLibrary';

/** Song as it enters the local catalog: server id + local file. */
export function toLocalSong(
  song: Song,
  fileUri: string,
  dlBitRate?: number,
  dlBytes?: number,
  /**
   * Where this track's own cover was saved, when it had one of its own and it
   * came down (see `downloadTrackArt`). A file URI rather than the server's id
   * on purpose: `localCoverUrl` already answers one of those directly, the way
   * it does for a playlist's uploaded picture, so nothing has to be registered
   * at startup and nothing has to be read off disk to find out it is there.
   */
  coverUri?: string,
): Song {
  return {
    ...song,
    localUri: fileUri,
    // Written down now, while the file is right here: adding these up is what
    // Storage used reads, instead of asking the file system once per file.
    dlBytes,
    // Transcode bitrate at download time (if any): the file on disk doesn't
    // carry it, so the quality label can show it offline.
    dlBitRate,
    // Local artist id (by name) to merge with artists from scanning.
    artistId: normKey(song.artist || UNKNOWN_ARTIST),
    // Server ids don't work offline: we re-peg each artist by name.
    artists: song.artists?.map((a) => ({ id: normKey(a.name), name: a.name })),
    // Server ids, and no offline page to open.
    contributors: undefined,
    // Its own picture when this phone has it, the album's otherwise, which is
    // what every track used to get and what the ones with no cover of their
    // own still get (#214).
    coverArt: coverUri ?? song.albumId,
    addedAt: Date.now(),
    // Server favorites don't apply to the local profile (uses local favorites).
    starred: undefined,
  };
}

export function toLocalAlbum(
  album: Album,
  coverUri?: string,
  dlBytes?: number,
  trackCovers?: Record<string, string>,
): DlAlbum {
  return {
    ...album,
    artistId: normKey(album.artist || UNKNOWN_ARTIST),
    artists: album.artists?.map((a) => ({ id: normKey(a.name), name: a.name })),
    coverArt: album.id,
    coverUri,
    dlBytes,
    trackCovers,
    addedAt: Date.now(),
  };
}
