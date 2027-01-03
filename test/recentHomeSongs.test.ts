import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSXRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { create as createHookStore } from 'zustand';
import ts from 'typescript';
import { recentHomeSongs } from '../src/lib/recentHomeSongs';
import * as kinds from '../src/lib/contentKind';
import { defaultDiscoveryPreferences, homeShelfPreset, parseDiscoveryPreferences } from '../src/lib/discoveryPreferences';
import type { Song } from '../src/api/subsonic';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const song = (id: string, extra = {}): Song => ({ id, title: id, ...extra });
function evaluate(source: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { exports, Date, setTimeout, clearTimeout, ...globals,
      require(name: string) { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } });
  return exports;
}
function load(path: string, imports: Record<string, unknown>) { return evaluate(readFileSync(new URL(path, import.meta.url), 'utf8'), imports); }
function hook<T extends object>(store: StoreApi<T>) {
  return Object.assign(<U,>(select: (value: T) => U) => React.useSyncExternalStore(store.subscribe, () => select(store.getState())), store);
}
function deferred() { let resolve!: () => void; const promise = new Promise<void>((yes) => { resolve = yes; }); return { promise, resolve }; }

test('recent Home songs keep chronological identity, remove duplicates/spoken/radio and clamp the configured count', () => {
  const a = song('a'), b = song('b'), entries = [a, song('pod', { podcastChannelId: 'p' }),
    song('book', { mediaKind: 'audiobook' }), song('radio', { url: 'https://station.test' }), a, b, song('c')]
    .map((value, n) => ({ song: value, playedAt: 100 - n }));
  const songs = recentHomeSongs(entries, 3);
  assert.deepEqual(songs.map((value) => value.id), ['a', 'b', 'c']); assert.equal(songs[0], a); assert.equal(songs[1], b);
  const lots = Array.from({ length: 100 }, (_, n) => ({ song: song(String(n)), playedAt: 100 - n }));
  assert.equal(recentHomeSongs(lots, 100).length, 50); assert.equal(recentHomeSongs(lots).length, 20);
});

function mountedHome() {
  const a = { username: 'A', serverUrl: 'https://A.test' }, b = { username: 'B', serverUrl: 'https://B.test' };
  const auth = createStore(() => ({ auth: a, offline: false, autoOffline: false, offlineSource: null as object | null }));
  const profileScopeId = () => `${auth.getState().auth.serverUrl}|${auth.getState().auth.username}`;
  let ownerEpoch = 0, mounts = 0, unmounts = 0, plays: { songs: Song[]; index: number }[] = [], readGate: Promise<void> | undefined;
  auth.subscribe(() => { ownerEpoch++; });
  const captureLyricOwner = (profile = profileScopeId()) => { const epoch = ownerEpoch; return () => epoch === ownerEpoch && profile === profileScopeId(); };
  const storage = new Map<string, string>();
  const history = load('../src/store/playHistory.ts', {
    zustand: { create: createHookStore }, '@/lib/serverUrls': { primaryUrl: (owner: typeof a) => owner.serverUrl },
    '@/lib/storage': { getItem: async (key: string) => { await readGate; return storage.get(key) ?? null; },
      setItemStrict: async (key: string, value: string) => { storage.set(key, value); }, deleteItem: async (key: string) => { storage.delete(key); } },
    '@/lib/lyricOwner': { captureLyricOwner }, '@/lib/contentKind': kinds,
    '@/lib/currentContentKind': { isSpokenContent: (value: Song) => kinds.songContentKind(value) !== 'music' },
    './auth': { profileScopeId, useAuthStore: auth },
  });
  const files = createStore(() => ({ files: {} as Record<string, string> })), cache = createStore(() => ({ entries: {} }));
  const recent = load('../src/hooks/useRecentHomeSongs.ts', {
    react: React, '@/api/data': { markUnplayableOffline: (songs: Song[]) => auth.getState().offline
      ? songs.map((value) => ({ ...value, unavailable: !value.localUri && !files.getState().files[value.id] })) : songs },
    '@/lib/lyricOwner': { captureLyricOwner }, '@/lib/recentHomeSongs': { recentHomeSongs },
    '@/store/auth': { profileScopeId, useAuthStore: hook(auth) }, '@/store/downloads': { useDownloads: hook(files) },
    '@/store/playHistory': history, '@/store/songCache': { useSongCache: hook(cache) },
  });
  const player = createStore(() => ({ queue: [] as Song[], index: 0,
    playQueue: (songs: Song[], index: number) => { plays.push({ songs, index }); history.usePlayHistory.getState().record(songs[index]); } }));
  const source = readFileSync(new URL('../src/components/HomeFeed.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('home.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ['SongListCarousel', 'RecentSongsSection'].includes(node.name?.text ?? ''))
    .map((node) => node.getText(ast)).join('\n');
  const ShelfContext = React.createContext<any>(undefined);
  function List({ data, renderItem, ...props }: any) {
    React.useEffect(() => { mounts++; return () => { unmounts++; }; }, []);
    return React.createElement('List', { ...props, data }, ...data.map((item: any, index: number) => React.createElement(React.Fragment, { key: props.keyExtractor(item, index) }, renderItem({ item, index }))));
  }
  const components = evaluate(`${declarations}\nexports.Section=RecentSongsSection`, { 'react/jsx-runtime': JSXRuntime }, {
    ...React, ShelfContext, useRecentHomeSongs: recent.useRecentHomeSongs,
    useQuery: () => { assert.fail('a local history update must not create a query/loading hole'); },
    usePlayerStore: hook(player), useSongMenu: (select: any) => select({ open() {} }),
    useSettings: (select: any) => select({ showListArtwork: true }), useScreenSize: () => ({ width: 400 }),
    HomeShelf: 'Shelf', SectionHeader: 'Header', FlatList: List, TrackRow: 'TrackRow', View: 'View',
    spacing: { lg: 20, md: 12 }, songListStyles: { page: {} }, SONG_PAGE_SIZE: 3, SONG_PAGE_MAX: 420,
    captureLyricOwner, haptic() {},
  });
  function Screen({ limit = 6, revision = 0 }) { return React.createElement('Home', { revision },
    React.createElement(ShelfContext.Provider, { value: { limit, rows: 3 } }, React.createElement(components.Section, { key: 'recentSongs', title: 'Recently played songs' }))); }
  return { Screen, auth, a, b, player, history, files, plays, mounts: () => mounts, unmounts: () => unmounts,
    blockReads: (gate?: Promise<void>) => { readGate = gate; } };
}

test('playing and refreshing history keeps the same mounted shelf without the #398 query-loading gap', async () => {
  const h = mountedHome(); await h.history.usePlayHistory.getState().hydrate();
  h.history.usePlayHistory.setState({ entries: ['a', 'b', 'c', 'd', 'e', 'f'].map((id, n) => ({ song: song(id), playedAt: 100 - n })) });
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(React.createElement(h.Screen, {})); });
    assert.equal(h.mounts(), 1); assert.equal(root.root.findAllByType('TrackRow' as any).length, 6);
    const row = root.root.findAllByType('TrackRow' as any)[4];
    await act(async () => { row.props.onPress(); });
    assert.equal(h.plays[0].songs[h.plays[0].index].id, 'e');
    assert.equal(h.mounts(), 1); assert.equal(h.unmounts(), 0); assert.equal(root.root.findAllByType('TrackRow' as any).length, 6);
    const gate = deferred(); h.blockReads(gate.promise); const read = h.history.usePlayHistory.getState().hydrate();
    await act(async () => { root.update(React.createElement(h.Screen, { revision: 1 })); });
    assert.equal(root.root.findAllByType('TrackRow' as any).length, 6); assert.equal(h.unmounts(), 0);
    gate.resolve(); await act(async () => { await read; });
    assert.equal(h.mounts(), 1); assert.equal(h.unmounts(), 0);
  } finally { h.blockReads(); await h.history.flushPlayHistory(); await act(async () => root?.unmount()); }
});

test('the recent shelf never paints another account history before hydration and retires its old press callback', async () => {
  const h = mountedHome(); await h.history.usePlayHistory.getState().hydrate(); h.history.usePlayHistory.getState().record(song('A-song'));
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(React.createElement(h.Screen, {})); });
    const oldPress = root.root.findByType('TrackRow' as any).props.onPress, gate = deferred(); h.blockReads(gate.promise);
    await act(async () => { h.auth.setState({ auth: h.b }); });
    assert.equal(root.root.findAllByType('TrackRow' as any).length, 0);
    oldPress(); assert.equal(h.plays.length, 0);
    gate.resolve(); await act(async () => { await h.history.usePlayHistory.getState().hydrate(); });
    assert.equal(root.root.findAllByType('TrackRow' as any).length, 0);
    await act(async () => { h.history.usePlayHistory.getState().record(song('B-song')); });
    assert.equal(root.root.findByType('TrackRow' as any).props.song.id, 'B-song');
  } finally { h.blockReads(); await h.history.flushPlayHistory(); await act(async () => root?.unmount()); }
});

test('recent shelf preferences participate in defaults, row presets and bounded persistent limits', () => {
  const value = parseDiscoveryPreferences({ ...defaultDiscoveryPreferences(), shelves: {
    recentSongs: { layout: 'default', size: 'default', limit: 500, rows: 2 },
  } });
  assert.equal(value.shelves.recentSongs.limit, 50); assert.equal(value.shelves.recentSongs.rows, 2);
  const compact = homeShelfPreset(value, ['recentSongs'], 'compact');
  assert.equal(compact.shelves.recentSongs.layout, 'default'); assert.equal(compact.shelves.recentSongs.rows, 3);
  const covers = homeShelfPreset(value, ['recentSongs'], 'covers');
  assert.equal(covers.shelves.recentSongs.rows, 2);
});
