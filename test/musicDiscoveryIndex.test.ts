import { defaultCustomizationBoundary } from './helpers/defaultCustomizationBoundary';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { pinyin } from 'pinyin-pro';
import { createStore } from 'zustand/vanilla';
import { trackAlbumEdition } from '../src/lib/albumEdition';
import { musicQueryReady } from '../src/lib/searchGrid';
function execute(source: string, imports: Record<string, unknown>, values: Record<string, unknown> = {}) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, console, URL, setTimeout, clearTimeout, ...values, require(name: string) { const customization = defaultCustomizationBoundary(name); if (customization) return customization; assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } });
  return exports;
}
function harness(page: (count: number, offset: number, source: number) => Promise<unknown>, albumSource: () => unknown = () => null) {
  const auth = createStore(() => ({ auth: { name: 'A' }, offline: false, autoOffline: false, offlineSource: 'local' }));
  const folders = { disabled: [] }, databases = new Map<string, DatabaseSync>();
  const authModule = { useAuthStore: auth, profileScopeId: () => auth.getState().auth.name };
  const owner = execute(readFileSync(new URL('../src/lib/lyricOwner.ts', import.meta.url), 'utf8'), { '@/store/auth': authModule });
  const sql = { openDatabaseAsync: async (name: string) => { let raw = databases.get(name); if (!raw) { raw = new DatabaseSync(':memory:'); databases.set(name, raw); }
    const statement = (query: string, values: unknown[]) => { const params = values.length === 1 && Array.isArray(values[0]) ? values[0] : values; return { query: raw!.prepare(query), params }; };
    const handle = { execAsync: async (query: string) => { raw!.exec(query); },
      runAsync: async (query: string, ...values: unknown[]) => { const s = statement(query, values); return s.query.run(...s.params as any[]); },
      getFirstAsync: async (query: string, ...values: unknown[]) => { const s = statement(query, values); return s.query.get(...s.params as any[]); },
      getAllAsync: async (query: string, ...values: unknown[]) => { const s = statement(query, values); return s.query.all(...s.params as any[]); },
      withExclusiveTransactionAsync: async (work: (tx: unknown) => Promise<void>) => { raw!.exec('BEGIN'); try { await work(handle); raw!.exec('COMMIT'); } catch (e) { raw!.exec('ROLLBACK'); throw e; } },
    }; return handle; } };
  const mod = execute(readFileSync(new URL('../src/lib/musicDiscoveryIndex.ts', import.meta.url), 'utf8'), {
    'expo-sqlite': sql, 'expo-file-system/legacy': { cacheDirectory: 'file:///cache/', makeDirectoryAsync: async () => {} }, 'pinyin-pro': { pinyin }, '@/api/data': { getCatalogSongPage: page }, '@/store/playCounts': { ownedPlayCounts: () => ({}) },
    '@/store/auth': authModule, '@/store/libraries': { useLibraries: { getState: () => folders } }, '@/lib/localLibrary': { hashKey: (text: string) => Buffer.from(text).toString('hex') }, '@/lib/lyricOwner': owner,
    './albumEdition': { trackAlbumEdition }, './musicIndexAlbumCatalog': { musicIndexAlbumSource: albumSource }, '@/lib/searchGrid': { musicQueryReady },
  });
  return { mod, close() { databases.forEach((db) => db.close()); }, roundTrip() { const before = auth.getState().auth; auth.setState({ auth: { name: 'B' } }); auth.setState({ auth: before }); } };
}
test('real SQLite index handles capped pages, Chinese full pinyin/initials/mixed text, paths and actual intent rules', async () => {
  const songs = [{ id: 'zhou', title: '晴天', artist: '周杰伦', artistId: 'jay', album: '叶惠美', albumId: 'album', albumVersion: 'Anniversary', year: 2003, duration: 260, genre: 'pop', path: 'Mandarin/Jay/晴天.flac' },
    { id: 'beyond', title: 'Beyond 海阔天空', artist: 'Beyond', duration: 240, genre: 'Rock', year: 1993, playCount: 3 },
    { id: 'focus', title: 'Piano', artist: 'Artist', duration: 700, genre: 'instrumental', bpm: 90, starred: 'yes' }];
  const offsets: number[] = [];
  const h = harness(async (_count, offset) => { offsets.push(offset); return { songs: songs.slice(offset, offset + 1), sourceCount: 1 }; });
  try {
    assert.equal(await h.mod.rebuildMusicIndex(), 3); assert.deepEqual(offsets, [0, 1, 2, 3]);
    assert.equal((await h.mod.musicIndexStatus()).count, 3);
    for (const query of ['zhoujielun', 'zjl', '周杰伦', 'yehuimei', 'Mandarin/Jay', 'Beyond 海阔']) {
      const results = await h.mod.searchMusicIndex(query); assert.ok(results.songs.length, query);
    }
    assert.equal((await h.mod.searchMusicIndex('%')).songs.length, 0);
    const edition = (await h.mod.searchMusicIndex('叶惠美 anniversary')).albums[0];
    assert.equal(edition.id, 'album');
    assert.equal(edition.version, 'Anniversary');
    assert.equal((await h.mod.searchMusicIndex('zjl')).artists[0].id, 'jay');
    assert.deepEqual(Array.from(await h.mod.readListeningIntent('focus'), (song: any) => song.id), ['focus']);
    assert.deepEqual(Array.from(await h.mod.readListeningIntent('nineties'), (song: any) => song.id), ['beyond']);
    assert.deepEqual(Array.from(await h.mod.readListeningIntent('favorites'), (song: any) => song.id), ['focus']);
  } finally { h.close(); }
});

const track = (id: string, albumId: string, title: string) => ({ id, albumId, title });
const manifest = (albums: Record<string, [signature: string, count: number]>) => ({ kind: 'navidrome', albums: new Map(
  Object.entries(albums).map(([id, [signature, count]]) => [id, { id, signature, count }]),
) });

test('album delta keeps unchanged rows, refetches changed details, and reconciles verified server deletions', async () => {
  let catalog = manifest({ a: ['v1', 2], b: ['v1', 1], c: ['v1', 1] });
  const requested: string[] = [];
  let fullPages = 0;
  const source = {
    scanRevision: async () => 'scanOne', listing: async () => catalog,
    songPage: async (_count: number, offset: number) => {
      fullPages++;
      return { songs: offset ? [] : [track('one', 'a', 'Removed track'), track('two', 'a', 'Old title'),
        track('three', 'b', 'Unchanged track'), track('four', 'c', 'Removed album')], sourceCount: 1 };
    },
    album: async (id: string) => {
      requested.push(id);
      if (id === 'c') return null;
      return { album: { songCount: 1 }, songs: [track('two', 'a', 'New title')] };
    },
  };
  const h = harness(source.songPage, () => source);
  try {
    assert.equal(await h.mod.rebuildMusicIndex(), 4);
    assert.equal(await h.mod.rebuildMusicIndex(), 4);
    assert.equal(fullPages, 2);
    assert.deepEqual(requested, []);
    catalog = manifest({ a: ['v2', 1], b: ['v1', 1] });
    assert.equal(await h.mod.rebuildMusicIndex(), 2);
    assert.deepEqual(requested, ['c', 'a']);
    assert.equal(fullPages, 2);
    assert.equal((await h.mod.musicIndexStatus()).count, 2);
    assert.equal((await h.mod.searchMusicIndex('Removed')).songs.length, 0);
    assert.equal((await h.mod.searchMusicIndex('Old title')).songs.length, 0);
    assert.equal((await h.mod.searchMusicIndex('New title')).songs[0].id, 'two');
    assert.equal((await h.mod.searchMusicIndex('Unchanged')).songs[0].id, 'three');
  } finally { h.close(); }
});

test('a partial delta keeps the old index on network failure, cancellation and a changed scan revision', async () => {
  let catalog = manifest({ a: ['v1', 1], b: ['v1', 1] }), mode = 'network', revision = 'scanOne';
  const controller = new AbortController();
  const source = {
    scanRevision: async () => revision, listing: async () => catalog,
    songPage: async (_count: number, offset: number) => ({ songs: offset ? [] : [track('one', 'a', 'Old first'), track('two', 'b', 'Old second')], sourceCount: 1 }),
    album: async (id: string) => {
      if (id === 'b') {
        if (mode === 'network') throw new Error('Server disconnected');
        if (mode === 'cancel') controller.abort();
        if (mode === 'revision') revision = 'scanTwo';
      }
      return { album: { songCount: 1 }, songs: [track(id === 'a' ? 'one' : 'two', id, `New ${id}`)] };
    },
  };
  const h = harness(source.songPage, () => source);
  try {
    await h.mod.rebuildMusicIndex();
    catalog = manifest({ a: ['v2', 1], b: ['v2', 1] });
    await assert.rejects(h.mod.rebuildMusicIndex(), /disconnected/);
    mode = 'cancel';
    await assert.rejects(h.mod.rebuildMusicIndex(undefined, controller.signal), /cancelled/);
    mode = 'revision';
    await assert.rejects(h.mod.rebuildMusicIndex(), /catalogue changed/);
    assert.equal((await h.mod.musicIndexStatus()).count, 2);
    assert.equal((await h.mod.searchMusicIndex('Old first')).songs[0].id, 'one');
    assert.equal((await h.mod.searchMusicIndex('New')).songs.length, 0);
  } finally { h.close(); }
});

test('albums absent only in the listing trigger full page fallback without removing their tracks', async () => {
  let catalog = manifest({ a: ['v1', 1] }), fullPages = 0, detailCalls = 0;
  const song = track('one', 'a', 'Still there');
  const source = {
    scanRevision: async () => undefined, listing: async () => catalog,
    songPage: async (_count: number, offset: number) => {
      fullPages++;
      return { songs: offset ? [] : [song], sourceCount: 1 };
    },
    album: async () => { detailCalls++; return { album: { songCount: 1 }, songs: [song] }; },
  };
  const h = harness(source.songPage, () => source);
  try {
    await h.mod.rebuildMusicIndex();
    catalog = manifest({});
    assert.equal(await h.mod.rebuildMusicIndex(), 1);
    assert.equal(detailCalls, 1);
    assert.equal(fullPages, 4);
    assert.equal((await h.mod.searchMusicIndex('Still there')).songs[0].id, 'one');
  } finally { h.close(); }
});

test('album catalogue uses Navidrome modification stamps and falls back to the enabled Subsonic folders', async () => {
  const auth = { serverType: 'navidrome', ndPassword: 'fixture' };
  let updatedAt = '2026-12-12T20:00:01Z', native = true;
  const standardPages: [string, number][] = [];
  const { musicIndexAlbumSource } = execute(readFileSync(new URL('../src/lib/musicIndexAlbumCatalog.ts', import.meta.url), 'utf8'), {
    '@/api/navidrome': { listCatalogAlbums: async (_owner: unknown, _count: number, offset: number, folders: string[]) => {
      assert.deepEqual(folders, ['music', 'soundtracks']);
      if (!native) return null;
      return offset === 0 ? [{ id: 'album', name: 'Music', songCount: 1, updatedAt }] : [];
    } },
    '@/api/subsonic': { getCatalogAlbumPage: async (_owner: unknown, _count: number, offset: number, folder: string) => {
      standardPages.push([folder, offset]);
      return offset === 0 ? [{ id: folder, name: folder, songCount: 1 }] : [];
    } },
    '@/store/libraries': { enabledFolderIds: () => ['music', 'soundtracks'] },
    '@/store/auth': { useAuthStore: { getState: () => ({ auth, offline: false }) } },
  });
  const source = musicIndexAlbumSource();
  const before = await source.listing(() => {});
  assert.equal(before.kind, 'navidrome');
  updatedAt = '2026-12-12T20:00:02Z';
  const after = await source.listing(() => {});
  assert.notEqual(before.albums.get('album').signature, after.albums.get('album').signature);
  assert.deepEqual(standardPages, []);
  native = false;
  const fallback = await source.listing(() => {});
  assert.equal(fallback.kind, 'subsonic');
  assert.deepEqual(Array.from(fallback.albums.keys()), ['music', 'soundtracks']);
  assert.deepEqual(standardPages, [['music', 0], ['music', 1], ['soundtracks', 0], ['soundtracks', 1]]);
});

test('a track moved from an apparently unchanged album falls back to the complete catalogue', async () => {
  let catalog = manifest({ a: ['v1', 1], b: ['v1', 1] });
  let songs = [track('one', 'a', 'Moved song'), track('two', 'b', 'Old track')];
  let fullPages = 0;
  const source = {
    scanRevision: async () => undefined, listing: async () => catalog,
    songPage: async (_count: number, offset: number) => {
      fullPages++;
      return { songs: offset ? [] : songs, sourceCount: 1 };
    },
    album: async () => ({ album: { songCount: 1 }, songs: [songs[1]] }),
  };
  const h = harness(source.songPage, () => source);
  try {
    await h.mod.rebuildMusicIndex();
    catalog = manifest({ a: ['v1', 1], b: ['v2', 1] });
    songs = [track('three', 'a', 'New track'), track('one', 'b', 'Moved song')];
    assert.equal(await h.mod.rebuildMusicIndex(), 2);
    assert.equal(fullPages, 4);
    assert.equal((await h.mod.searchMusicIndex('Moved song')).songs[0].albumId, 'b');
    assert.equal((await h.mod.searchMusicIndex('New track')).songs[0].id, 'three');
    assert.equal((await h.mod.searchMusicIndex('Old track')).songs.length, 0);
  } finally { h.close(); }
});
test('cancelled/repeated pages never publish a partial index and A → B → same A is rejected', async () => {
  let mode = 'ok', release!: (data: unknown) => void;
  const h = harness(async (_count, offset) => mode === 'wait' ? new Promise((resolve) => { release = resolve; }) : { songs: offset === 0 || mode === 'repeat' ? [{ id: 'one', title: 'Complete' }] : [], sourceCount: 1 });
  try {
    await h.mod.rebuildMusicIndex(); mode = 'repeat'; await assert.rejects(h.mod.rebuildMusicIndex(), /repeated/); assert.equal((await h.mod.musicIndexStatus()).count, 1);
    mode = 'wait'; const pending = h.mod.rebuildMusicIndex(); while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
    h.roundTrip(); release({ songs: [{ id: 'late', title: 'Wrong' }], sourceCount: 1 }); await assert.rejects(pending, /cancelled/);
    assert.equal((await h.mod.searchMusicIndex('Complete')).songs[0].id, 'one'); assert.equal((await h.mod.searchMusicIndex('Wrong')).songs.length, 0);
  } finally { h.close(); }
});
