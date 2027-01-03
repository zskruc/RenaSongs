import * as FileSystem from 'expo-file-system/legacy';
import { listLocalMusicDirectory } from '../../../modules/listening-tools';
import { openedLocalDatabases } from '../localDb';
import { openedDownloadDb } from '../downloadsDb';
import { folderSetKey, localSource } from '../localLibrary';
import { openedMediaCacheDb } from '../mediaCacheDb';
import { openedMirrorDb } from '../mirrorDb';
import { openedSongCacheDb } from '../songCacheDb';
import { hashKey } from '../hashKey';
import { inspectCatalogHealth, readGrantedTree } from './catalogHealth';

type Source = { dir: string | null; cacheDir: string } | { mode: 'device' } | { mode: 'folder'; uris: string[] } | null;

export async function inspectLibraryHealth(profile: string, current: () => boolean, source: Source) {
  const stat = FileSystem.getInfoAsync;
  if (source && 'dir' in source) {
    const { dir, cacheDir } = source, scope = hashKey(profile);
    if (!dir || !current()) throw new Error('No active catalog');
    return inspectCatalogHealth({ catalog: openedDownloadDb(dir), dir, current, stat,
      related: [openedMirrorDb(scope), openedMediaCacheDb(scope), openedSongCacheDb(cacheDir)] });
  }
  if (!source || !current()) throw new Error('No active local source');
  const roots = source.mode === 'folder' ? source.uris : [];
  const src = localSource(source.mode, roots.length ? folderSetKey(roots) : undefined);
  const [catalog] = openedLocalDatabases(src);
  return inspectCatalogHealth({ catalog, current, stat, saf: roots.length
    ? () => readGrantedTree(roots, current, listLocalMusicDirectory) : undefined });
}
