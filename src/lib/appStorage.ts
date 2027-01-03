/** Only app-owned paths are measured. No media-library or SAF locations. */
import * as FileSystem from 'expo-file-system/legacy';
import { hashKey } from './hashKey';
import { mirrorCoversInfo } from './mirrorCovers';

export interface StorageParts {
  downloads: number;
  cache: number;
  podcasts: number;
  library: number;
  offlineArtwork: number;
  documents: number;
  customArtwork: number;
  outbox: number;
  shared: { lyrics: number; radioCovers: number; playlistCovers: number };
}

/** Physically shared files must never be attributed to one profile. */
export function appStorageTotal(parts: StorageParts): number {
  return parts.downloads + parts.cache + parts.podcasts + parts.library + parts.offlineArtwork
    + parts.documents + parts.customArtwork + parts.outbox;
}

export async function appStorageParts(profile: string, current: () => boolean): Promise<StorageParts> {
  const base = FileSystem.documentDirectory;
  if (!base || !profile || profile === 'default') throw new Error('Storage unavailable');
  const scope = hashKey(profile), local = profile === 'local';
  const check = () => { if (!current()) throw new Error('Storage owner changed'); };
  // On Android this asynchronous native call counts the folder, including its
  // index, sidecars and any unfinished work, without walking it on the JS thread.
  const size = async (path: string) => {
    check();
    const info = await FileSystem.getInfoAsync(base + path);
    check();
    if (!info.exists) return 0;
    if (!Number.isFinite(info.size) || info.size < 0) throw new Error('Storage size unavailable');
    return info.size;
  };
  const database = async (name: string) => {
    const file = 'library-mirror/' + name + '-' + scope + '.db';
    const main = await size(file);
    const sidecars = await size(file + '-wal') + await size(file + '-shm');
    if (!main && sidecars > 0) throw new Error('Storage index unavailable');
    return main + sidecars;
  };
  const library = local ? await size('local-catalog/') : await database('mirror');
  check();
  // Mirror images have their own account index in a shared directory. Never
  // sum that whole directory. A missing database must not trigger its creation.
  const offlineArtwork = !local && library > 0 ? (await mirrorCoversInfo(scope)).bytes : 0;
  check();
  return {
    downloads: local ? 0 : await size('downloads/' + scope + '/'),
    cache: local ? 0 : await size('song-cache/' + scope + '/'),
    podcasts: await size('podcasts/' + scope + '/'),
    library, offlineArtwork,
    // These records, the lyric index, and user edits share one SQLite database.
    documents: await database('media-cache'),
    customArtwork: await size('metadata-artwork/' + scope + '/'),
    outbox: local ? 0 : await size('offline-queue/' + scope + '.json'),
    // Local playlists have per-profile records, but their artwork lives in
    // one directory without an account prefix. Do not charge it to local.
    shared: {
      lyrics: await size('lyrics-cache/'),
      radioCovers: await size('radio-covers/'),
      playlistCovers: await size('playlist-covers/'),
    },
  };
}
