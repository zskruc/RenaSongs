import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { hashKey } from '../src/lib/hashKey';

function load(file: string, values: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/' + file + '.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require(name: string) {
    assert.ok(Object.hasOwn(values, name), name);
    return values[name];
  } });
  return exports;
}

const owner = 'server|listener';
const scope = hashKey(owner);
const other = hashKey('another-server|listener');
const base = 'file:///mock/documents/';
function setup() {
  const sizes: Record<string, number> = {
    ['downloads/' + scope + '/']: 1200, ['downloads/' + other + '/']: 9900,
    ['song-cache/' + scope + '/']: 430, ['podcasts/' + scope + '/']: 140,
    ['library-mirror/mirror-' + scope + '.db']: 10,
    ['library-mirror/mirror-' + scope + '.db-wal']: 2,
    ['library-mirror/media-cache-' + scope + '.db']: 30,
    ['library-mirror/media-cache-' + scope + '.db-shm']: 3,
    ['offline-queue/' + scope + '.json']: 7,
    ['metadata-artwork/' + scope + '/']: 42,
    'lyrics-cache/': 101, 'radio-covers/': 27, 'playlist-covers/': 50, 'local-catalog/': 33,
  };
  const names: string[] = [];
  const checked: string[] = [];
  const rows: { id: string; aliasOf: string | null; size?: number }[] = [];
  const fs = {
    documentDirectory: base,
    async getInfoAsync(uri: string) {
      assert.ok(uri.startsWith(base));
      const key = uri.slice(base.length);
      checked.push(key);
      return { exists: Object.hasOwn(sizes, key), size: sizes[key] };
    },
    async readDirectoryAsync(uri: string) {
      assert.equal(uri, base + 'library-mirror/covers/');
      return names;
    },
  };
  const covers = {
    async mirrorCoversInfo(key: string) { assert.equal(key, scope); return { bytes: 55 }; },
    async readMirrorCoverRows(key: string) { assert.equal(key, scope); return rows; },
  };
  const storage = load('appStorage', { 'expo-file-system/legacy': fs, './hashKey': { hashKey }, './mirrorCovers': covers });
  const audit = load('storage/coverAudit', { 'expo-file-system/legacy': fs, '../hashKey': { hashKey },
    '../mirrorCovers': covers, '@/api/backend': { COVER: { card: 512 } } });
  return { storage, audit, fs, checked, sizes, names, rows };
}

test('storage totals count metadata, lyrics, WAL and SHM once, excluding shared files and other profiles', async () => {
  const { storage, checked } = setup();
  const parts = await storage.appStorageParts(owner, () => true);
  assert.deepEqual({ ...parts, shared: { ...parts.shared } }, { downloads: 1200, cache: 430, podcasts: 140, library: 12, offlineArtwork: 55,
    documents: 33, customArtwork: 42, outbox: 7, shared: { lyrics: 101, radioCovers: 27, playlistCovers: 50 } });
  assert.equal(storage.appStorageTotal(parts), 1919);
  assert.equal(checked.length, new Set(checked).size);
  assert.ok(checked.every(file => !file.includes(other) && !file.includes('local-catalog')));
});

test('local catalog storage never visits original audio or server folders', async () => {
  const { storage, checked } = setup();
  const parts = await storage.appStorageParts('local', () => true);
  assert.equal(storage.appStorageTotal(parts), 33);
  assert.equal(parts.shared.playlistCovers, 50);
  assert.ok(!checked.some(file => /downloads|song-cache|offline-queue/.test(file)));
});

test('read failures and a server change are not mistaken for an empty profile', async () => {
  const { storage, sizes, checked } = setup();
  await assert.rejects(storage.appStorageParts(owner, () => checked.length === 0), /owner changed/);
  assert.equal(checked.length, 1);
  sizes['downloads/' + scope + '/'] = NaN;
  await assert.rejects(storage.appStorageParts(owner, () => true), /size unavailable/);
  delete sizes['library-mirror/mirror-' + scope + '.db'];
  await assert.rejects(storage.appStorageParts(owner, () => true), /index unavailable/);
  await assert.rejects(storage.appStorageParts('default', () => true), /unavailable/);
});

test('artwork inspection protects upgraded thumbnails, aliases, foreign and unknown files and only reports mismatches', async () => {
  const { audit, names, rows } = setup();
  const prefix = scope + '_' + hashKey('album');
  names.push(prefix + '.jpg', prefix + '_s1024.jpg', other + '_ab.jpg', scope + '_not-known.png', scope + '_ab.jpg');
  rows.push({ id: 'album', aliasOf: null, size: 1024 }, { id: 'song', aliasOf: 'album' },
    { id: 'missing', aliasOf: null });
  const report = await audit.inspectMirrorArtwork(owner, () => true);
  assert.deepEqual({ ...report }, { missing: 1, unindexed: 1 });
  assert.equal(names.length, 5);
  await assert.rejects(audit.inspectMirrorArtwork(owner, () => false), /owner changed/);
});

test('missing database does not create one, unreadable directory fails instead of falsely reporting missing images', async () => {
  const { audit, fs, sizes } = setup();
  delete sizes['library-mirror/mirror-' + scope + '.db'];
  fs.readDirectoryAsync = async () => { throw new Error('Cannot read'); };
  assert.deepEqual({ ...await audit.inspectMirrorArtwork(owner, () => true) }, { missing: 0, unindexed: 0 });
  sizes['library-mirror/covers/'] = 1;
  await assert.rejects(audit.inspectMirrorArtwork(owner, () => true), /Cannot read/);
});
