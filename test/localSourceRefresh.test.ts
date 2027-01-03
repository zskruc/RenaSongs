/** Actual local filesystem/catalog refresh boundaries with a failed SAF provider. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { hashKey } from '../src/lib/hashKey';
import { createCoverIndex } from '../src/lib/coverIndex';
import { decodeUri } from '../src/lib/localPaths';
import { songNeedsReread } from '../src/lib/songReread';
import * as plan from '../src/lib/localScanPlan';
import { sharedAlbumEdition } from '../src/lib/albumEdition';
import { isFlac, isMp4, readFlacTags, readMp4Tags } from '../src/lib/containerTags';
import { base64ToUint8, parseID3 } from '../src/lib/id3';
import type { LocalTagFile } from '../modules/listening-tools';

function harness(openLocalTagFile: (uri: string) => Promise<LocalTagFile | null> = async () => null) {
  const TREE = 'content://provider/tree/primary%3AMusic';
  const doc = (path: string) => `${TREE}/document/${encodeURIComponent(`primary:Music/${path}`)}`;
  const album = doc('Album'), a = doc('Album/a.mp3'), b = doc('Album/b.mp3');
  const files = new Map<string, string[]>([[TREE, [album]], [album, [a]]]);
  const stamps = new Map([[a, 1000], [b, 2000]]), storage = new Map<string, string>(), catalogs = new Map<string, any>();
  const reads: string[] = [], copies: string[] = [], deletions: string[] = [];
  const tagContents = new Map<string, Buffer>();
  const stats: string[] = [], nativeListings: string[] = [], legacyListings: string[] = [], phases: string[] = [];
  let fastListing = false;
  let copyFails = false; let blocked: Promise<void> | undefined, failDir: string | undefined, saves = 0;
  const clone = (value: any) => value ? structuredClone(value) : null;
  const upgrades = new Set<string>();
  const sizes = new Map<string, number>();
  const partial = new Map<string, { stamp: string; song: plan.ScanSong }>();
  let interrupt = false;
  const Db = {
    saveCatalog: async (_dir: string, name: string, value: any) => { catalogs.set(name, clone(value)); partial.clear(); saves++; },
    checkpointTags: async (_src: unknown, rows: { stamp: string; song: plan.ScanSong }[]) => {
      for (const row of rows) partial.set(row.song.id, { stamp: row.stamp, song: plan.checkpointSong(row.song) });
      if (interrupt) { interrupt = false; throw new Error('process restarts'); }
    },
    resumeTags: async (_src: unknown, expected: Map<string, string>) => new Map(
      [...partial].flatMap(([id, row]) => row.stamp === expected.get(id) ? [[id, row.song] as const] : [])),
    loadCatalog: async (_dir: string, name: string) => clone(catalogs.get(name)),
    songsForTagUpgrade: async () => upgrades,
    songStamps: async (src: any) => new Map((catalogs.get(src.name)?.songs ?? []).map((song: any) => [song.id, song])),
    hasSongs: async (src: any) => !!catalogs.get(src.name)?.songs.length,
    backfillColumn: async () => {},
    coverRows: async (src: any, table: string) => clone(catalogs.get(src.name)?.[table] ?? []),
    closeLocalDbs: async () => {},
  };
  const fs = { documentDirectory: 'file:///app/', EncodingType: { Base64: 'base64' },
    makeDirectoryAsync: async () => {}, deleteAsync: async (uri: string) => { deletions.push(uri); }, writeAsStringAsync: async () => {},
    getInfoAsync: async (uri: string) => { stats.push(uri); return { exists: true, modificationTime: (stamps.get(uri) ?? 0) / 1000, size: tagContents.get(uri)?.length ?? 10 }; },
    readAsStringAsync: async (uri: string, { position, length }: { position: number; length: number }) => {
      reads.push(uri);
      await blocked;
      return tagContents.get(uri)?.subarray(position, position + Math.min(length, 17)).toString('base64') ?? '';
    },
    copyAsync: async ({ from }: any) => { copies.push(from); if (copyFails) throw new Error('image source unavailable'); },
    StorageAccessFramework: { readDirectoryAsync: async (uri: string) => { legacyListings.push(uri); if (uri === failDir) throw new Error('permission'); return files.get(uri) ?? []; } },
  };
  const mocks: Record<string, any> = { 'expo-file-system/legacy': fs, 'expo-media-library/legacy': {},
    '../../modules/listening-tools': { openLocalTagFile, listLocalMusicDirectory: async (uri: string) => {
      if (!fastListing) return null;
      nativeListings.push(uri);
      if (uri === failDir) throw new Error('permission');
      return (files.get(uri) ?? []).map((entry) => ({
        uri: entry, name: decodeURIComponent(entry).split('/').at(-1),
        directory: files.has(entry), modifiedMs: stamps.get(entry), size: sizes.get(entry) ?? 10,
      }));
    } },
    '@/lib/perfLog': { bump: () => {}, timed: (phase: string, operation: () => Promise<unknown>) => { phases.push(phase); return operation(); } },
    '@/store/scanProgress': { useScanProgress: { getState: () => ({ begin() {}, tick() {}, start() {}, startCovers() {}, done() {} }) } },
    './containerTags': { isFlac, isMp4, readFlacTags, readMp4Tags }, './id3': { base64ToUint8, parseID3 },
    './localDb': Db, './storage': { getItem: async (key: string) => storage.get(key) ?? null, setItem: async (key: string, value: string) => { storage.set(key, value); } },
    './hashKey': { hashKey }, './coverIndex': { createCoverIndex }, './localPaths': { decodeUri }, './songReread': { songNeedsReread }, './albumEdition': { sharedAlbumEdition }, './localScanPlan': plan,
  };
  const exports: any = {};
  const code = ts.transpileModule(readFileSync(new URL('../src/lib/localLibrary.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code, { exports, require: (id: string) => { if (id in mocks) return mocks[id]; throw new Error(`Unexpected ${id}`); }, Uint8Array, Map, Set, Promise, console });
  return { api: exports, upgrades, storage, TREE, album, a, b, doc, files, stamps, reads, copies, deletions, catalogs, stats, tagContents,
    sizes, partial, interruptScan: () => { interrupt = true; },
    nativeListings, legacyListings, phases, enableFastListing: () => { fastListing = true; },
    failCopies: () => { copyFails = true; }, saves: () => saves,
    fail: (dir?: string) => { failDir = dir; }, block: (gate?: Promise<void>) => { blocked = gate; } };
}

function id3v1(): Buffer {
  const file = Buffer.alloc(256);
  file.write('TAGLast track', 128, 'ascii');
  return file;
}

function taggedFlac(): Buffer {
  const title = Buffer.from('TITLE=FLAC song');
  const lengths = Buffer.alloc(12);
  lengths.writeUInt32LE(1, 4);
  lengths.writeUInt32LE(title.length, 8);
  return Buffer.concat([Buffer.from('fLaC'), Buffer.from([0x84, 0, 0, 12 + title.length]), lengths, title]);
}

function taggedM4a(): Buffer {
  function box(name: string, ...parts: Buffer[]): Buffer {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0));
    header.write(name, 4, 'latin1');
    return Buffer.concat([header, ...parts]);
  }
  const title = box('©nam', box('data', Buffer.alloc(8), Buffer.from('M4A song')));
  const metadata = box('meta', Buffer.alloc(4), box('ilst', title));
  return Buffer.concat([box('ftyp'), box('mdat', Buffer.alloc(4096)), box('moov', box('udta', metadata))]);
}

test('MP3, FLAC and M4A tag reads reuse one seekable Android file per parse and close it', async () => {
  const fixtures = new Map([
    ['file:///song.mp3', { bytes: id3v1(), title: 'Last track' }],
    ['content://provider/tree/music/document/track.flac', { bytes: taggedFlac(), title: 'FLAC song' }],
    ['content://provider/tree/music/document/track.m4a', { bytes: taggedM4a(), title: 'M4A song' }],
  ]);
  const opened: string[] = [], closed: string[] = [], offsets = new Map<string, number[]>();
  const h = harness(async (uri) => {
    const bytes = fixtures.get(uri)!.bytes;
    const positions: number[] = [];
    offsets.set(uri, positions);
    opened.push(uri);
    return { size: bytes.length, read: async (position, length) => {
      positions.push(position);
      return bytes.subarray(position, position + length);
    }, close: async () => { closed.push(uri); } };
  });
  for (const [uri, fixture] of fixtures) {
    assert.equal((await h.api.readTags(uri)).title, fixture.title);
    assert.ok(offsets.get(uri)!.length > 1);
  }
  assert.deepEqual(opened, [...fixtures.keys()]);
  assert.deepEqual(closed, opened);
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.stats, []);
});

test('non-seekable providers and late native read failures retain the legacy short-read recovery', async () => {
  const opened: string[] = [], closed: string[] = [];
  const h = harness(async (uri) => {
    if (uri.endsWith('pipe.mp3')) throw new Error('not seekable');
    const bytes = id3v1();
    opened.push(uri);
    return { size: bytes.length, read: async (position, length) => {
      if (position > 0) throw new Error('seek failed');
      return bytes.subarray(position, position + length);
    }, close: async () => { closed.push(uri); } };
  });
  for (const uri of ['content://provider/pipe.mp3', 'content://provider/seek.mp3']) {
    h.tagContents.set(uri, id3v1());
    assert.equal((await h.api.readTags(uri, 16_384, id3v1().length)).title, 'Last track');
    assert.ok(h.reads.filter((found) => found === uri).length > 2);
  }
  assert.deepEqual(opened, ['content://provider/seek.mp3']);
  assert.deepEqual(closed, opened);
  assert.deepEqual(h.stats, []);
});

test('folder refresh retains unchanged tags, adds/removes files, discovers side artwork and manual rescan checks changed timestamps', async () => {
  const h = harness(), first = await h.api.ensureScanned('folder', [h.TREE]);
  assert.equal(h.catalogs.get(first.src.name).songs.length, 1);
  h.reads.length = 0; h.files.set(h.album, [h.a, h.b, h.doc('Album/cover.jpg'), h.doc('Album/artist.jpg')]);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), true);
  assert.equal(h.catalogs.get(first.src.name).songs.length, 2);
  assert.equal(h.reads.includes(h.a), false, 'unchanged song tags were retained'); assert.equal(h.reads.includes(h.b), true);
  assert.equal(h.copies.length, 2); assert.equal(h.catalogs.get(first.src.name).artists[0].ownImage, true);
  h.reads.length = 0; await h.api.refreshSource('folder', [h.TREE], true);
  assert.equal(h.reads.length, 0, 'manual scan stats unchanged music without rereading tags');
  h.stamps.set(h.a, 3000); await h.api.refreshSource('folder', [h.TREE], true);
  assert.equal(h.reads.includes(h.a), true); assert.equal(h.reads.includes(h.b), false);
  h.files.set(h.album, [h.b]); await h.api.refreshSource('folder', [h.TREE]);
  assert.equal(h.catalogs.get(first.src.name).songs.length, 1);
});

test('a failed nested folder read preserves the complete catalog instead of treating permission loss as song deletion', async () => {
  const h = harness(), first = await h.api.ensureScanned('folder', [h.TREE]); const before = h.saves();
  h.fail(h.album); await assert.rejects(h.api.refreshSource('folder', [h.TREE], true), /every music folder/);
  assert.equal(h.saves(), before); assert.equal(h.catalogs.get(first.src.name).songs.length, 1);
});

test('a scan retired during file I/O cannot publish or persist its old source after source replacement', async () => {
  const h = harness(); let release!: () => void; const gate = new Promise<void>((r) => { release = r; }); h.block(gate);
  const work = h.api.ensureScanned('folder', [h.TREE]); const rejected = assert.rejects(work, /source changed/);
  while (!h.reads.length) await new Promise<void>((r) => setImmediate(r));
  h.api.clearLocalCatalog(); release(); await rejected; assert.equal(h.saves(), 0);
});


test('failed side-image replacement retains the last committed cover and artist picture without deleting either', async () => {
  const h = harness(); h.files.set(h.album, [h.a, h.doc('Album/cover.jpg'), h.doc('Album/artist.jpg')]);
  const first = await h.api.ensureScanned('folder', [h.TREE]);
  const before = h.catalogs.get(first.src.name), albumImage = before.albums[0].coverUri, artistImage = before.artists[0].coverUri;
  assert.ok(albumImage); assert.ok(artistImage); h.failCopies();
  await h.api.refreshSource('folder', [h.TREE], true);
  const after = h.catalogs.get(first.src.name);
  assert.equal(after.albums[0].coverUri, albumImage); assert.equal(after.artists[0].coverUri, artistImage);
  assert.equal(h.deletions.includes(albumImage), false); assert.equal(h.deletions.includes(artistImage), false);
});

test('an external account owner retiring during tag I/O stops publication without requiring catalog clear', async () => {
  const h = harness(); let current = true, release!: () => void;
  h.block(new Promise<void>((r) => { release = r; }));
  const work = h.api.ensureScanned('folder', [h.TREE], () => current); const rejected = assert.rejects(work, /source changed/);
  while (!h.reads.length) await new Promise<void>((r) => setImmediate(r));
  current = false; release(); await rejected; assert.equal(h.saves(), 0);
  assert.equal(h.api.getLocalCatalog('folder', h.TREE), undefined);
});


test('a previously empty chosen folder notices music added later', async () => {
  const h = harness(); h.files.set(h.TREE, []);
  const first = await h.api.ensureScanned('folder', [h.TREE]);
  assert.equal(h.catalogs.get(first.src.name).songs.length, 0);
  h.files.set(h.TREE, [h.album]);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), true);
  assert.equal(h.catalogs.get(first.src.name).songs.length, 1);
});

test('native SAF listing keeps the existing document identity and skips per-file info calls', async () => {
  const h = harness(); h.enableFastListing();
  const dottedFolder = h.doc('Album.01'), added = h.doc('Album.01/song.mp3');
  h.files.set(h.TREE, [h.album, dottedFolder]);
  h.files.set(dottedFolder, [added]);
  const { src } = await h.api.ensureScanned('folder', [h.TREE]);
  const byId = new Map(h.catalogs.get(src.name).songs.map((song: any) => [song.id, song.addedAt]));
  assert.equal(byId.get(`local:${h.a}`), 1000);
  assert.equal(byId.has(`local:${added}`), true, 'the provider MIME still identifies a dotted name as a directory');
  assert.deepEqual(h.nativeListings, [h.TREE, h.album, dottedFolder]);
  assert.deepEqual(h.legacyListings, []);
  assert.deepEqual(h.stats.filter((uri) => uri === h.a || uri === added), []);
  assert.deepEqual(h.phases.filter((tag) => tag.startsWith('local scan')), [
    'local scan · folder listing', 'local scan · folder tags', 'local scan · folder artwork', 'local scan · folder DB write',
  ]);
  h.reads.length = 0;
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), false);
  assert.equal(h.reads.length, 0);
  h.stamps.set(h.a, 4000);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), true);
  assert.equal(h.reads.includes(h.a), true, 'an automatic refresh notices changed tags from provider last-modified time');
  assert.equal(h.reads.includes(added), false);
  assert.deepEqual(h.stats.filter((uri) => uri === h.a || uri === added), []);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), false);
});

test('an unavailable native child directory does not fall through to a false empty legacy catalog', async () => {
  const h = harness(); h.enableFastListing();
  const first = await h.api.ensureScanned('folder', [h.TREE]);
  const saved = h.saves();
  h.fail(h.album);
  await assert.rejects(h.api.refreshSource('folder', [h.TREE]), /every music folder/);
  assert.equal(h.saves(), saved);
  assert.deepEqual(h.legacyListings, []);
  assert.equal(h.catalogs.get(first.src.name).songs.length, 1);
});

test('changing only a sidecar timestamp replaces the live cover and a changed size invalidates just one song', async () => {
  const h = harness(); h.enableFastListing();
  const art = h.doc('Album/cover.jpg'), face = h.doc('Album/artist.jpg');
  h.files.set(h.album, [h.a, h.b, art, face]); h.stamps.set(art, 55); h.stamps.set(face, 65);
  const { src } = await h.api.ensureScanned('folder', [h.TREE]);
  await h.api.refreshSource('folder', [h.TREE]);
  h.copies.length = 0; h.reads.length = 0;
  const before = h.catalogs.get(src.name).albums[0];
  h.stamps.set(art, 77);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), true);
  const after = h.catalogs.get(src.name).albums[0];
  assert.deepEqual(h.copies, [art]);
  assert.notEqual(after.coverUri, before.coverUri);
  assert.equal(h.api.localCoverUrl(after.id), after.coverUri);
  assert.equal(h.reads.length, 0);
  h.sizes.set(h.a, 64);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), true);
  assert.equal(h.reads.includes(h.b), false);
  assert.equal(h.reads.includes(h.a), true);
  assert.deepEqual(h.copies, [art]);
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), false);
});

test('overlapping SAF grants show a single track and a subsequent reversed listing remains a no-op', async () => {
  const h = harness(); h.enableFastListing();
  const sub = 'content://provider/tree/primary%3AMusic%2FAlbum';
  const second = h.a.replace(h.TREE, sub);
  h.files.set(sub, [second]); h.stamps.set(second, 1000);
  const { src } = await h.api.ensureScanned('folder', [h.TREE, sub]);
  const rows = h.catalogs.get(src.name).songs;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'local:' + h.a);
  assert.equal(await h.api.refreshSource('folder', [sub, h.TREE]), false);
});

test('interruption resumes valid batches only and reopens any files edited while the app was away', async () => {
  const h = harness(); h.enableFastListing();
  const tags = taggedFlac();
  const files = Array.from({ length: 140 }, (_, i) => h.doc('Album/' + i + '.flac'));
  h.files.set(h.album, files);
  for (const file of files) {
    h.sizes.set(file, tags.length); h.stamps.set(file, 1000); h.tagContents.set(file, tags);
  }
  h.interruptScan();
  await assert.rejects(h.api.ensureScanned('folder', [h.TREE]), /process restarts/);
  assert.equal(h.saves(), 0);
  assert.equal(h.partial.size, 128);
  h.api.clearLocalCatalog();
  h.reads.length = 0;
  h.stamps.set(files[0], 2000);
  const { src } = await h.api.ensureScanned('folder', [h.TREE]);
  assert.equal(h.catalogs.get(src.name).songs.length, 140);
  assert.equal(h.partial.size, 0);
  assert.deepEqual(new Set(h.reads), new Set([files[0], ...files.slice(128)]));
});

test('first refresh after a reader upgrade repairs only the targeted legacy rows once, even without an mtime change', async () => {
  const h = harness();
  h.files.set(h.album, [h.a, h.b]);
  const { src } = await h.api.ensureScanned('folder', [h.TREE]);
  const old = h.catalogs.get(src.name).songs.find((song: any) => song.localUri === h.a);
  h.upgrades.add(old.id); h.storage.delete('resonus.localTags.v22Discs.' + src.name);
  const frames = Buffer.concat([['TT2', 'Recovered title'], ['TP1', 'Artist'], ['TPA', '2/2']].map(([key, text]) =>
    Buffer.concat([Buffer.from(key), Buffer.from([0, 0, text.length + 1, 0]), Buffer.from(text)])));
  h.tagContents.set(h.a, Buffer.concat([Buffer.from('ID3'), Buffer.from([2, 0, 0, 0, 0, 0, frames.length]), frames]));
  h.reads.length = 0;
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), true);
  assert.ok(h.reads.includes(h.a)); assert.ok(!h.reads.includes(h.b));
  const result = h.catalogs.get(src.name).songs.find((song: any) => song.id === old.id);
  assert.equal(result.title, 'Recovered title'); assert.equal(result.artist, 'Artist'); assert.equal(result.discNumber, 2);
  h.reads.length = 0;
  assert.equal(await h.api.refreshSource('folder', [h.TREE]), false);
  assert.equal(h.reads.length, 0);
});
