import * as FileSystem from 'expo-file-system/legacy';
import { hashKey } from '@/lib/localLibrary';
import { isManualOffline } from '@/api/netGate';
import { metadataCheck, metadataUrl, MetadataCancelled, type MetadataArtwork, type MetadataKind, type ScrapeOperation } from './models';
import { readMetadataRecord, saveMetadataRecord } from './repository';
import { metadataImageHeader, validMetadataImageBounds } from './imageHeader';
export { metadataImageHeader } from './imageHeader';

const MAX_BYTES = 20 * 1024 * 1024;
const directory = (operation: ScrapeOperation) => `${FileSystem.documentDirectory}metadata-artwork/${hashKey(operation.scope.profile)}/${hashKey(operation.scope.source)}/`;
function retireArtwork(previous: MetadataArtwork | undefined, operation: ScrapeOperation) {
  const root = directory(operation);
  if (!previous?.uri?.startsWith(root) || !/^[a-z0-9_-]+\.(?:gif|png|jpe?g|webp|avif|heic)$/i.test(previous.uri.slice(root.length))) return;
  void FileSystem.deleteAsync(previous.uri, { idempotent: true }).catch(() => {});
}
async function finishArtwork(temporary: string, kind: MetadataKind, id: string, operation: ScrapeOperation, comparison?: { expected: MetadataArtwork | undefined }, beforeCommit?: () => Promise<void>, embedded = false, preservePrevious = false): Promise<MetadataArtwork> {
  metadataCheck(operation); const info = await FileSystem.getInfoAsync(temporary); metadataCheck(operation);
  if (!info.exists || info.isDirectory || !info.size || info.size > MAX_BYTES) throw new Error('Image must be smaller than 20 MiB');
  const prefix = await FileSystem.readAsStringAsync(temporary, { encoding: FileSystem.EncodingType.Base64, position: 0, length: Math.min(65536, info.size) }); metadataCheck(operation);
  const header = metadataImageHeader(Uint8Array.from(atob(prefix), (character) => character.charCodeAt(0)));
  if (!validMetadataImageBounds(header)) throw new Error('Unsupported or oversized artwork');
  const previous = comparison ? comparison.expected : await readMetadataRecord<MetadataArtwork>('artwork', `${kind}:${id}`, operation);
  const uri = `${directory(operation)}${kind}-${hashKey(id)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${header!.extension}`;
  await FileSystem.makeDirectoryAsync(directory(operation), { intermediates: true }); metadataCheck(operation);
  let committed = false;
  try {
    await FileSystem.copyAsync({ from: temporary, to: uri });
    metadataCheck(operation); const value: MetadataArtwork = { uri, bytes: info.size, mime: header!.mime, updatedAt: Date.now(), ...(embedded ? { embedded: true } : {}) };
    if (beforeCommit) await beforeCommit(); metadataCheck(operation);
    await saveMetadataRecord('artwork', `${kind}:${id}`, value, operation, {
      expected: previous, notify: !embedded, didCommit: () => { committed = true; },
    });
    return value;
  } finally {
    // A cancelled caller still receives cancellation after COMMIT. The database
    // already owns the new file at that point, even when the screen has gone.
    if (committed) { if (!preservePrevious) retireArtwork(previous, operation); }
    else void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}
export async function saveEmbeddedMetadataArtwork(base64: string, kind: MetadataKind, id: string, operation: ScrapeOperation, preservePrevious = false): Promise<boolean> {
  const expected = await readMetadataRecord<MetadataArtwork>('artwork', `${kind}:${id}`, operation);
  if (expected && !expected.embedded || !FileSystem.cacheDirectory || base64.length > Math.ceil(MAX_BYTES / 3) * 4) return false;
  const temporary = `${FileSystem.cacheDirectory}embedded-art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.tmp`;
  try {
    metadataCheck(operation);
    await FileSystem.writeAsStringAsync(temporary, base64, { encoding: FileSystem.EncodingType.Base64 });
    await finishArtwork(temporary, kind, id, operation, { expected }, undefined, true, preservePrevious);
    return true;
  } finally { await FileSystem.deleteAsync(temporary, { idempotent: true }).catch(() => {}); }
}
export async function savePickedMetadataArtwork(uri: string, kind: MetadataKind, id: string, operation: ScrapeOperation, preservePrevious = false): Promise<MetadataArtwork> {
  if (!/^(file|content):/i.test(uri)) throw new Error('Choose a local image'); return finishArtwork(uri, kind, id, operation, undefined, undefined, false, preservePrevious);
}
export async function fetchMetadataArtwork(url: string, kind: MetadataKind, id: string, operation: ScrapeOperation, beforeCommit?: () => Promise<void>): Promise<MetadataArtwork> {
  metadataCheck(operation); if (isManualOffline() || !metadataUrl(url)) throw new Error('Artwork is unavailable offline');
  const expected = await readMetadataRecord<MetadataArtwork>('artwork', `${kind}:${id}`, operation); metadataCheck(operation);
  await FileSystem.makeDirectoryAsync(directory(operation), { intermediates: true }); metadataCheck(operation);
  const temporary = `${directory(operation)}part-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.tmp`;
  let stop!: () => void, timeout: ReturnType<typeof setTimeout> | undefined;
  const download = FileSystem.createDownloadResumable(url, temporary, {}, (progress) => { if (progress.totalBytesWritten > MAX_BYTES || progress.totalBytesExpectedToWrite > MAX_BYTES || !operation.current()) stop(); });
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => { void download.cancelAsync().catch(() => {}); reject(new MetadataCancelled()); };
    operation.signal?.addEventListener('abort', stop, { once: true }); timeout = setTimeout(stop, 15000);
  });
  const native = download.downloadAsync();
  try {
    const result = await Promise.race([native, cancelled]); metadataCheck(operation);
    if (!result || result.status < 200 || result.status >= 300) throw new Error('Could not load artwork');
    return await finishArtwork(temporary, kind, id, operation, { expected }, beforeCommit);
  } finally {
    if (timeout) clearTimeout(timeout); operation.signal?.removeEventListener('abort', stop);
    void download.cancelAsync().catch(() => {});
    void native.finally(() => FileSystem.deleteAsync(temporary, { idempotent: true })).catch(() => {});
  }
}
export async function restoreMetadataArtwork(kind: MetadataKind, id: string, operation: ScrapeOperation): Promise<void> {
  const previous = await readMetadataRecord<MetadataArtwork>('artwork', `${kind}:${id}`, operation);
  await saveMetadataRecord('artwork', `${kind}:${id}`, undefined, operation, {
    expected: previous, didCommit: () => retireArtwork(previous, operation),
  });
}
