/** Android directory backups are immutable. Publish the manifest last. Every
 * manifest lists the whole set, so restore never has to replay a delta chain. */
import * as Crypto from 'expo-crypto';
import { listLocalMusicDirectory, type LocalMusicDirectoryEntry } from '../../../modules/listening-tools';
import * as FS from 'expo-file-system/legacy';
import { pickFolder, writeTextToFolder } from '../localLibrary';
import { utf8Bytes } from '../backupBytes';
import { validateMetadataBackupSnapshot, type MetadataBackupAsset } from '../metadata/archiveModels';
import { validateChoices, lyricIdentity, type SavedChoice } from './choices';
import type { PersonalBackup } from '../personalBackupModels';

type Kind = 'core' | 'playlist' | 'lyrics' | 'artwork';
type Part = { kind: Kind; digest: string; bytes: number };
export const FORMAT = 'renasongs-backup-set';
type Manifest = { format: typeof FORMAT; version: 1; createdAt: string; library: string; parts: Part[] };
const hash = (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
const name = (digest: string) => 'RenaSongs-part-' + digest;
const maxBytes = 40000000;
function valid(condition: unknown): asserts condition {
  if (!condition) throw Error('Backup folder incomplete or damaged.');
}
async function folder() {
  const root = await pickFolder();
  if (!root) return;
  const byName = new Map<string, LocalMusicDirectoryEntry>();
  // SAF document IDs can be opaque. Only accept entries returned by this one
  // folder grant, using the provider's display name before trying the URI.
  const entries: LocalMusicDirectoryEntry[] = await listLocalMusicDirectory(root) ??
    (await FS.StorageAccessFramework.readDirectoryAsync(root)).map(uri => ({ uri }));
  for (const entry of entries) {
    if (entry.directory) continue;
    let decoded: string;
    try { decoded = entry.name ?? decodeURIComponent(entry.uri); } catch { continue; }
    const match = /(?:^|[/,:])RenaSongs-part-([0-9a-f]{64})(?:\.json)?$/i.exec(decoded);
    if (match) byName.set(match[1], entry);
  }
  async function read(part: Part) {
    const entry = byName.get(part.digest);
    valid(entry && (!entry.size || entry.size === part.bytes));
    const { uri } = entry;
    const text = await FS.readAsStringAsync(uri);
    valid(utf8Bytes(text) === part.bytes && await hash(text) === part.digest);
    return JSON.parse(text);
  }
  return { root, byName, read };
}
export async function beginSet(check: () => void) {
  const store = await folder();
  if (!store) return;
  const parts: Part[] = [];
  const unique = identities();
  let reused = 0, coreBytes = 0;
  async function put(kind: Kind, data: unknown) {
    check();
    const text = JSON.stringify(data), bytes = utf8Bytes(text);
    valid(bytes > 0 && bytes <= maxBytes && parts.length < 20000);
    if (kind === 'playlist' || kind === 'core') {
      coreBytes += bytes; valid(coreBytes <= 100000000);
    } else if (kind === 'lyrics') await unique.lyrics(validateChoices(data));
    else await unique.artwork(validateMetadataBackupSnapshot({
      version: 1, metadata: { version: 1, entries: [] }, assets: data, omitted: [],
    }).assets);
    const part = { kind, digest: await hash(text), bytes };
    check();
    if (store!.byName.has(part.digest)) reused++;
    else {
      const uri = await writeTextToFolder(store!.root, name(part.digest), 'application/json', text);
      store!.byName.set(part.digest, { uri });
    }
    await store!.read(part); check(); parts.push(part);
  }
  return { put,
    async finish(backup: PersonalBackup) {
      // Deliberately exclude the timestamp from the content-addressed blocks.
      // Reusing an unchanged playlist never consumes another copy of its entries.
      const { createdAt, playlists, ...rest } = backup;
      await put('core', { ...rest, playlists: [] });
      for (const list of playlists) await put('playlist', list);
      const manifest: Manifest = { format: FORMAT, version: 1, createdAt, library: backup.library, parts };
      const body = JSON.stringify(manifest);
      check();
      const uri = await writeTextToFolder(store!.root, 'RenaSongs-' + createdAt.replace(/[:.]/g, '-'), 'application/json', body);
      valid(await FS.readAsStringAsync(uri) === body); check();
      return { added: parts.length - reused, reused };
    },
  };
}

export type Supplement = {
  artwork: number; lyrics: number;
  visit: (check: () => void, actions: {
    artwork?: (rows: MetadataBackupAsset[]) => Promise<void>;
    lyrics?: (rows: SavedChoice[]) => Promise<void>;
  }) => Promise<void>;
};
export const supplements = new WeakMap<PersonalBackup, Supplement>();

export async function openSet(raw: unknown, check: () => void) {
  const m = raw as Manifest;
  valid(m?.format === FORMAT && m.version === 1 && Array.isArray(m.parts) && m.parts.length > 0 && m.parts.length <= 20000);
  valid(typeof m.library === 'string' && typeof m.createdAt === 'string' && Number.isFinite(Date.parse(m.createdAt)));
  let coreCount = 0, coreBytes = 0;
  for (const p of m.parts) {
    valid(p && typeof p.digest === 'string' && /^[a-f0-9]{64}$/.test(p.digest) &&
      Number.isSafeInteger(p.bytes) && p.bytes > 0 && p.bytes <= maxBytes && ['core', 'playlist', 'artwork', 'lyrics'].includes(p.kind));
    if (p.kind === 'core') coreCount++;
    if (p.kind === 'core' || p.kind === 'playlist') coreBytes += p.bytes;
  }
  valid(coreCount === 1 && coreBytes <= 100000000);
  const store = await folder(); if (!store) return;
  check();
  const core = await store.read(m.parts.find(p => p.kind === 'core')!);
  valid(core?.library === m.library && Array.isArray(core.playlists) && !core.playlists.length);
  core.createdAt = m.createdAt;
  for (const p of m.parts) if (p.kind === 'playlist') {
    check(); core.playlists.push(await store.read(p));
  }
  const supplement: Supplement = {
    artwork: 0, lyrics: 0,
    async visit(guard, actions) {
      for (const part of m.parts) {
        guard();
        if (part.kind === 'artwork' && actions.artwork) {
          const assets = await store!.read(part); guard();
          await actions.artwork(validateMetadataBackupSnapshot({
            version: 1, metadata: { version: 1, entries: [] }, assets, omitted: [],
          }).assets);
        }
        if (part.kind === 'lyrics' && actions.lyrics) {
          const rows = await store!.read(part); guard();
          await actions.lyrics(validateChoices(rows));
        }
      }
      guard();
    },
  };
  // Check before Apply and re-verify each part at commit.
  const unique = identities();
  await supplement.visit(check, unique);
  supplement.artwork = unique.artIds.size; supplement.lyrics = unique.lyricIds.size;
  return { core, supplement };
}

function identities() {
  const artIds = new Set<string>(), lyricIds = new Set<string>();
  return {
    artIds, lyricIds,
    async artwork(rows: MetadataBackupAsset[]) {
      for (const row of rows) {
        const key = JSON.stringify([row.source, row.kind, row.id]);
        valid(!artIds.has(key) && artIds.size < 100000); artIds.add(key);
      }
    },
    async lyrics(rows: SavedChoice[]) {
      for (const row of rows) {
        const key = lyricIdentity(row.recording).id;
        valid(!lyricIds.has(key) && lyricIds.size < 100000); lyricIds.add(key);
      }
    },
  };
}
