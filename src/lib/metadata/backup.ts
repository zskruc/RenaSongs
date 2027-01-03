import * as FileSystem from 'expo-file-system/legacy';
import { hashKey } from '@/lib/localLibrary';
import { customizationScope } from '@/lib/localCustomizations';
import { exportMetadataProfile, metadataArtworkReferences, metadataOperation, publishEmbeddedArtworkChanges, restoreMetadataProfile } from './repository';
import { saveEmbeddedMetadataArtwork, savePickedMetadataArtwork } from './artwork';
import { MAX_METADATA_BACKUP_IMAGE, MAX_METADATA_BACKUP_IMAGES_TOTAL, validateMetadataBackupSnapshot, metadataBackupIdentity,
  type MetadataBackupAsset, type MetadataBackupSnapshot, type MetadataBackupOmission } from './archiveModels';
import { metadataCheck, type MetadataArtwork, type MetadataKind } from './models';
import { utf8Bytes } from '../backupBytes';

/** Explicit export only. Its budget is the remaining space in the personal backup. */
export async function exportMetadataBackup(profile: string, current: () => boolean, encodedBudget = 38_000_000,
  options: { artwork?: boolean; records?: boolean; send?: (assets: MetadataBackupAsset[]) => Promise<void> } = {}): Promise<MetadataBackupSnapshot> {
  const metadata = options.records === false ? { version: 1 as const, entries: [] } : await exportMetadataProfile(profile, current);
  const refs = options.artwork === false ? [] : await metadataArtworkReferences(profile, current);
  const assets: MetadataBackupAsset[] = [], omitted: MetadataBackupOmission[] = [];
  // Reserve a complete omission list first. Non-ASCII IDs and escaped names
  // can be several times longer in UTF-8 than in JavaScript.
  const entries = refs.map(row => {
    const split = row.id.indexOf(':'), kind = row.id.slice(0, split) as MetadataKind, id = row.id.slice(split + 1);
    if (!['song', 'album', 'artist'].includes(kind) || !metadataBackupIdentity(row.source, id)) throw new Error('Invalid stored artwork identity');
    const entry = { source: row.source, kind, id };
    const reserved = utf8Bytes(JSON.stringify({ ...entry, reason: 'backup-budget' }));
    return { entry, reserved, value: row.value as MetadataArtwork };
  });
  let used = utf8Bytes(JSON.stringify({ version: 1, metadata, assets: [], omitted: [] }))
    + entries.reduce((sum, item) => sum + item.reserved, 0) + Math.max(0, entries.length - 1);
  let rawBytes = 0;
  const check = () => { if (!current()) throw new Error('Metadata owner changed'); };
  for (const { entry, reserved, value } of entries) {
    check();
    const omit = (reason: MetadataBackupOmission['reason']) => {
      omitted.push({ ...entry, reason });
      used += reason.length - 'backup-budget'.length;
    };
    if (options.send && assets.length && (rawBytes >= 3000000 || assets.length >= 100)) {
      await options.send(assets.splice(0)); rawBytes = 0; check();
    }
    const directory = `${FileSystem.documentDirectory}metadata-artwork/${hashKey(profile)}/${hashKey(entry.source)}/`;
    if (!value?.uri?.startsWith(directory) || !/^[a-zA-Z0-9_.-]+$/.test(value.uri.slice(directory.length))) { omit('unsupported'); continue; }
    try {
      const info = await FileSystem.getInfoAsync(value.uri); check();
      if (!info.exists || info.isDirectory || !info.size) { omit('unreadable'); continue; }
      if (info.size > MAX_METADATA_BACKUP_IMAGE || rawBytes + info.size > MAX_METADATA_BACKUP_IMAGES_TOTAL) { omit('image-limit'); continue; }
      const descriptor = { ...entry, mime: value.mime, bytes: info.size, base64: '', ...(value.embedded ? { embedded: true as const } : {}) };
      const cost = utf8Bytes(JSON.stringify(descriptor)) + Math.ceil(info.size / 3) * 4 - reserved;
      if (!options.send && used + cost > encodedBudget) { omit('backup-budget'); continue; }
      const base64 = await FileSystem.readAsStringAsync(value.uri, { encoding: FileSystem.EncodingType.Base64 }); check();
      const asset: MetadataBackupAsset = { ...descriptor, base64 };
      try { validateMetadataBackupSnapshot({ version: 1, metadata: { version: 1, entries: [] }, assets: [asset], omitted: [] }); }
      catch { omit('unsupported'); continue; }
      assets.push(asset); rawBytes += info.size; used += cost;
    } catch { check(); omit('unreadable'); }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (options.send && assets.length) await options.send(assets.splice(0));
  check(); return validateMetadataBackupSnapshot({ version: 1, metadata, assets, omitted });
}
/** Restore creates owned copies; a path from another device is never replayed. */
export async function restoreMetadataBackup(profile: string, raw: unknown, current: () => boolean, ticket?: string): Promise<void> {
  const snapshot = validateMetadataBackupSnapshot(raw), scope = customizationScope(), owner = metadataOperation(scope, undefined, current);
  metadataCheck(owner); if (scope.profile !== profile) throw new Error('Metadata owner changed');
  if (ticket) {
    const { rememberMetadataRows } = await import('./repository');
    await rememberMetadataRows(profile, ticket, [...snapshot.metadata.entries,
      ...snapshot.assets.map(asset => ({ source: asset.source, kind: 'artwork', id: asset.kind + ':' + asset.id }))], owner.current);
  }
  if (snapshot.metadata.entries.length) await restoreMetadataProfile(profile, snapshot.metadata, owner.current, !!ticket);
  metadataCheck(owner);
  if (!snapshot.assets.length) return;
  const temporaryDirectory = `${FileSystem.cacheDirectory}metadata-restore/`;
  await FileSystem.makeDirectoryAsync(temporaryDirectory, { intermediates: true }); metadataCheck(owner);
  let artworkChanged = false;
  try {
    for (const asset of snapshot.assets) {
      metadataCheck(owner);
      const operation = { scope: { profile, source: asset.source }, current: owner.current };
      if (asset.embedded) {
        artworkChanged = await saveEmbeddedMetadataArtwork(asset.base64, asset.kind, asset.id, operation, !!ticket) || artworkChanged;
        continue;
      }
      const temporary = `${temporaryDirectory}${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.image`;
      try {
        await FileSystem.writeAsStringAsync(temporary, asset.base64, { encoding: FileSystem.EncodingType.Base64 });
        metadataCheck(owner);
        await savePickedMetadataArtwork(temporary, asset.kind, asset.id, operation, !!ticket);
        metadataCheck(owner);
      } finally { void FileSystem.deleteAsync(temporary, { idempotent: true }).catch(() => {}); }
    }
  } finally {
    if (artworkChanged && owner.current()) publishEmbeddedArtworkChanges();
  }
}
