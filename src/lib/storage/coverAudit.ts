/** Read-only reconciliation. Unindexed images are never a deletion manifest. */
import * as FileSystem from 'expo-file-system/legacy';
import { hashKey } from '../hashKey';
import { readMirrorCoverRows } from '../mirrorCovers';
import { COVER } from '@/api/backend';

export async function inspectMirrorArtwork(profile: string, current: () => boolean) {
  if (!FileSystem.documentDirectory || !profile || profile === 'default' || profile === 'local') throw new Error('No server profile');
  const scope = hashKey(profile);
  const base = FileSystem.documentDirectory + 'library-mirror/';
  const check = () => { if (!current()) throw new Error('Storage owner changed'); };
  check();
  const exists = (await FileSystem.getInfoAsync(base + 'mirror-' + scope + '.db')).exists;
  check();
  const rows = exists ? await readMirrorCoverRows(scope) : [];
  check();
  const directory = base + 'covers/';
  let files: string[] = [];
  try { files = await FileSystem.readDirectoryAsync(directory); }
  catch (error) {
    check();
    if ((await FileSystem.getInfoAsync(directory)).exists) throw error;
  }
  check();
  const present = new Set(files.filter(name => name.startsWith(scope + '_') && /^[a-z0-9]+_[a-z0-9]+(?:_s\d+)?\.jpg$/.test(name)));
  const expected = new Set<string>();
  for (const row of rows) {
    if (row.aliasOf) continue;
    const prefix = scope + '_' + hashKey(row.id);
    const large = (row.size ?? 0) > COVER.card;
    expected.add(prefix + (large ? '_s' + row.size : '') + '.jpg');
    // Old thumbnails deliberately remain usable by already mounted views.
    if (large) present.delete(prefix + '.jpg');
  }
  let missing = 0;
  for (const name of expected) if (!present.delete(name)) missing++;
  return { missing, unindexed: present.size };
}
