import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSXRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { create as createStore } from 'zustand';
import ts from 'typescript';
import * as sorting from '../src/lib/artistSongSort';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function execute(source: string, imports: Record<string, unknown>, values: Record<string, unknown> = {}) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { exports, ...values, require(name: string) { const customization = defaultCustomizationBoundary(name); if (customization) return customization; assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } }); return exports;
}
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('choosing By album overrides a legacy artist sort and remains selected after real store persistence and hydration', async () => {
  let saved = JSON.stringify({ 'artistSongs:artist': { field: 'alpha', dir: 'asc' } }), timer: (() => void) | undefined;
  const auth = createStore(() => ({ auth: { username: 'A' } }));
  const authModule = { useAuthStore: auth, profileScopeId: () => 'profile-A' };
  const epoch = execute(source('../src/lib/lyricOwner.ts'), { '@/store/auth': authModule });
  const store = () => execute(source('../src/store/sortPrefs.ts'), {
    zustand: { create: createStore }, '@/lib/storage': { getItem: async () => saved, setItem: async (_: string, value: string) => { saved = value; } },
  }, { setTimeout: (run: () => void) => { timer = run; return 1; }, clearTimeout: () => { timer = undefined; } }).useSortPrefs;
  const hook = (prefs: any) => execute(source('../src/hooks/useArtistSongSort.tsx'), {
    react: React, 'react/jsx-runtime': JSXRuntime, '@/components/SortSheet': { SortSheet: 'SortSheet' }, '@/lib/artistSongSort': sorting,
    '@/lib/lyricOwner': epoch, '@/lib/localLibrary': { hashKey: (value: string) => value }, '@/store/auth': authModule, '@/store/sortPrefs': { useSortPrefs: prefs },
    '@/store/downloads': { useDownloads: (read: (value: any) => unknown) => read({ files: {} }) },
    '@/store/playCounts': { usePlayCounts: (read: (value: any) => unknown) => read({ hydrated: false }) },
  }).useArtistSongSort;
  const tracks = [{ id: 'z', title: 'Zulu' }, { id: 'a', title: 'Alpha' }]; let latest: any, useSort: any;
  function Screen() { latest = useSort(tracks, 'artist', [], 'en'); return latest.sortSheet; }
  let root!: ReactTestRenderer;
  try {
    const first = store(); await first.getState().hydrate(); useSort = hook(first);
    await act(async () => { root = create(React.createElement(Screen)); });
    assert.equal(root.root.findByType('SortSheet' as any).props.field, 'alpha');
    await act(async () => { root.root.findByType('SortSheet' as any).props.onPick('recent', 'asc'); });
    assert.equal(root.root.findByType('SortSheet' as any).props.field, 'recent');
    assert.deepEqual(latest.songs.map((song: any) => song.id), ['z', 'a']);
    timer?.(); await Promise.resolve(); await act(async () => root.unmount());
    const second = store(); await second.getState().hydrate(); useSort = hook(second);
    await act(async () => { root = create(React.createElement(Screen)); });
    assert.equal(root.root.findByType('SortSheet' as any).props.field, 'recent');
    assert.equal(second.getState().prefs['artistSongs:artist'].field, 'alpha', 'legacy preferences remain untouched for other profiles');
  } finally { await act(async () => root?.unmount()); }
});

test('artist rows, playback, shuffle and selection use the latest sorted list, including the favorites filter', async () => {
  const ast = ts.createSourceFile('screen.tsx', source('../src/app/artist/songs/[id].tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const body = (ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ArtistSongs') as ts.FunctionDeclaration).body!;
  const declaration = (key: string) => body.statements.find((node) => ts.isVariableStatement(node)
    && node.declarationList.declarations.some((value) => value.name.getText(ast) === key))!.getText(ast);
  const method = (key: string) => body.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === key)!.getText(ast);
  const effect = body.statements.find((node) => ts.isExpressionStatement(node) && node.getText(ast).startsWith('useLayoutEffect') && node.getText(ast).includes('latestPlayback.current'))!;
  const rowAst = ts.createSourceFile('row.tsx', source('../src/components/TrackRow.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const compareSource = rowAst.statements.filter((node) => ts.isFunctionDeclaration(node) && ['sameMenuContext', 'propsEqual'].includes(node.name?.text ?? '')).map((node) => node.getText(rowAst)).join('\n');
  const compare = execute(`${compareSource}; exports.compare = propsEqual;`, {}).compare;
  let renders = 0, owner = { username: 'A' }; const calls: any[] = [], selections: any[] = [];
  const Row = React.memo(function MemoRow(props: any) { renders++; return React.createElement('Row', props); }, compare);
  const Binding = execute(`exports.Binding = function Binding({all, onlyFavorites = false, starred = {}, selectedIds}) {
    const name='Artist', id='artist', profile='profile-A', owner=useAuthStore.getState().auth;
    const setSelectedIds = () => {};
    ${declaration('visibleSongs')}
    const shown = visibleSongs;
    ${declaration('latestPlayback')} ${effect.getText(ast)}
    ${method('getLatestSongs')} ${method('playLatestSong')} ${method('runSelection')}
    return element('Screen', {play:()=>playLatestSong(), shuffle:()=>playLatestSong(undefined,true),
      select:(cb)=>runSelection(cb)}, shown.map((song)=>element(Row,{key:song.id,song,onPress:()=>playLatestSong(song.id)})));
  };`, {}, { useRef: React.useRef, useMemo: React.useMemo, useLayoutEffect: React.useLayoutEffect, NO_SONGS: [], captureLyricOwner: () => () => true,
    useAuthStore: { getState: () => ({ auth: owner }) }, profileScopeId: () => 'profile-A', playQueue: (...args: any[]) => calls.push(args), element: React.createElement, Row }).Binding;
  const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' }; let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(React.createElement(Binding, { all: [a, b, c] })); });
    const [press, , removedPress] = root.root.findAllByType('Row' as any).map((element) => element.props.onPress);
    await act(async () => { root.update(React.createElement(Binding, { all: [a, c, b] })); });
    assert.equal(renders, 3, 'the real TrackRow comparator intentionally ignores callback identity');
    press(); assert.deepEqual(calls[0][0].map((song: any) => song.id), ['a', 'c', 'b']); assert.equal(calls[0][1], 0);
    await act(async () => { root.update(React.createElement(Binding, {
      all: [a, c, b], onlyFavorites: true, starred: { data: { songs: [b, a] } }, selectedIds: new Set(['a', 'c']),
    })); });
    const latest = root.root.findByType('Screen' as any).props;
    assert.deepEqual(root.root.findAllByType('Row' as any).map((element) => element.props.song.id), ['a', 'b']);
    latest.play(); latest.shuffle(); press(); latest.select((selection: unknown) => selections.push(selection));
    removedPress();
    assert.equal(calls.length, 4, 'a removed row cannot play through an old callback');
    assert.deepEqual(calls.slice(1).map((call) => Array.from(call[0], (song: any) => song.id)), [['a', 'b'], ['a', 'b'], ['a', 'b']]);
    assert.equal(calls[2][4].shuffled, true);
    assert.equal(calls[2][4].restrictToSource, true);
    assert.deepEqual(selections.map((selection) => Array.from(selection, (song: any) => song.id)), [['a']]);
    owner = { username: 'B' }; press(); latest.play(); latest.shuffle(); latest.select(() => assert.fail('stale selection'));
    assert.equal(calls.length, 4, 'old scope cannot start another queue');
  } finally { await act(async () => root?.unmount()); }
});
import { defaultCustomizationBoundary } from './helpers/defaultCustomizationBoundary';
