import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import type { HomeLayoutSection, HomeLayoutSectionKey } from '../src/lib/discoveryPreferences';
import { moveHomeSection } from '../src/lib/homeArrange';
import { HOME_SECTION_LABEL } from '../src/lib/homeEditor';

function section(key: HomeLayoutSectionKey, enabled = true): HomeLayoutSection {
  return { key, enabled };
}

test('moves use final visible indices and retain hidden slots in both directions', () => {
  const rows = [
    section('randomSongs', false), section('recentSongs'), section('listeningStats', false),
    section('listeningNow'), section('discover'), section('recentlyAdded', false),
  ];
  const original = rows.slice();
  const next = moveHomeSection(rows, 'recentSongs', 2, false);
  assert.deepEqual(next, [rows[0], rows[3], rows[2], rows[4], rows[1], rows[5]]);
  assert.deepEqual(rows, original);
  assert.deepEqual(moveHomeSection(next, 'recentSongs', 0, false), original);
  assert.deepEqual(moveHomeSection(rows, 'discover', 1, false), [rows[0], rows[1], rows[2], rows[4], rows[3], rows[5]]);
});

test('offline moves leave discover, listening now and disabled rows in their original slots', () => {
  const rows = [
    section('recentSongs'), section('discover'), section('randomAlbums', false),
    section('playlists'), section('listeningNow'), section('mostPlayedArtists'),
  ];
  const next = moveHomeSection(rows, 'mostPlayedArtists', -1, true);
  assert.deepEqual(next, [rows[5], rows[1], rows[2], rows[0], rows[4], rows[3]]);
  assert.deepEqual(moveHomeSection(next, 'mostPlayedArtists', 100, true), rows);
  for (const index of [1, 2, 4]) {
    assert.equal(next[index], rows[index]);
    assert.equal(moveHomeSection(rows, rows[index].key, 1, true), rows);
  }
});

test('empty, missing, hidden and invalid moves are no-ops', () => {
  const empty: HomeLayoutSection[] = [];
  const hidden = [section('savedQueues', false), section('discover')];
  const rows = [section('playlists'), ...hidden];
  assert.equal(moveHomeSection(empty, 'savedQueues', 0, false), empty);
  assert.equal(moveHomeSection(hidden, 'savedQueues', 1, true), hidden);
  assert.equal(moveHomeSection(rows, 'savedQueues', 0, false), rows);
  assert.equal(moveHomeSection(rows, 'mostPlayed', 1, false), rows);
  assert.equal(moveHomeSection(rows, 'playlists', 0, false), rows);
  for (const target of [0.25, NaN, Infinity]) {
    assert.equal(moveHomeSection(rows, 'discover', target, false), rows);
  }
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function sheetHarness() {
  const scrolls: number[] = [];
  const events: string[] = [];
  const exits: (() => void)[] = [];
  const colors = { text: '#fff', textSecondary: '#aaa', accent: '#0f0', surface: '#222', surfaceHighlight: '#333' };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'react-native': { Modal: 'Modal', View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { absoluteFill: {} },
      useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 12, left: 0, right: 0 }) },
    'react-native-reorderable-list': { __esModule: true, useReorderableDrag: () => () => events.push('drag'),
      default: function Reorderable(props: any) {
        React.useImperativeHandle(props.ref, () => ({ scrollToOffset: ({ offset }: { offset: number }) => scrolls.push(offset) }));
        return React.createElement('List', { ...props, ref: undefined }, props.ListHeaderComponent,
          props.data.map((item: HomeLayoutSection, index: number) =>
            React.createElement(React.Fragment, { key: item.key }, props.renderItem({ item, index }))),
          props.ListFooterComponent);
      } },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/MenuGlassCard': { MenuGlassCardFrame: 'Card' },
    '@/components/SettingsReorderItem': { SettingsReorderItem: 'Cell' },
    '@/components/glass/StaticGlassBackdropContext': { DynamicGlassBackdrop: 'Dynamic' },
    '@/hooks/useBottomSheetAnim': { useBottomSheetAnim: (open: boolean, close: () => void) => ({
      dismiss: () => exits.push(close), motion: { open },
    }) },
    '@/lib/haptics': { haptic() {} },
    '@/lib/homeEditor': { HOME_SECTION_LABEL },
    '@/i18n': { useT: () => (text: string, vars?: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key) => vars![key]) },
    '@/theme': { themed: (styles: (value: object) => unknown) => styles(colors), useTheme: () => colors,
      spacing: { sm: 8 }, radius: {}, fontSize: {} },
  };
  const compiled = ts.transpileModule(readFileSync(new URL('../src/components/HomeArrangeSheet.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const api: Record<string, any> = {};
  runInNewContext(compiled, { exports: api, require(name: string) { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; } });
  function Screen({ initial, focusedKey }: { initial: HomeLayoutSection[]; focusedKey?: HomeLayoutSectionKey }) {
    const [sections, setSections] = React.useState(initial);
    return React.createElement(api.HomeArrangeSheet, {
      sections, focusedKey, shelves: { playlists: { layout: 'grid', rows: 1 } },
      onMove: (key: HomeLayoutSectionKey, to: number) => setSections((rows) => moveHomeSection(rows, key, to, false)),
      onToggle: (key: HomeLayoutSectionKey, enabled: boolean) =>
        setSections((rows) => rows.map((row) => row.key === key ? { ...row, enabled } : row)),
      onClose: () => events.push('close'),
    });
  }
  return { Screen, scrolls, events, exits };
}

test('the focused sheet drags visible rows, supports accessible moves, and scrolls only after measurement', async () => {
  const h = sheetHarness();
  const initial = [section('recentSongs'), section('randomSongs', false), section('discover'), section('playlists')];
  let tree!: ReactTestRenderer;
  const list = () => tree.root.findByType('List' as any).props;
  const keys = () => Array.from(list().data, (row: HomeLayoutSection) => row.key);
  const buttons = () => tree.root.findAllByType('Pressable' as any);
  const handles = () => buttons().filter((node) => node.props.accessibilityRole === 'adjustable');
  const action = (label: string) => buttons().find((node) => node.props.accessibilityLabel === label)!.props;
  try {
    await act(async () => { tree = create(React.createElement(h.Screen, { initial, focusedKey: 'playlists' })); });
    assert.equal(tree.root.findByType('Modal' as any).props.visible, true);
    assert.equal(tree.root.findByType('Card' as any).props.menuDragEnabled, false);
    assert.deepEqual(keys(), ['recentSongs', 'discover', 'playlists']);
    assert.equal(action('Reorder Playlists').accessibilityState.selected, true);
    assert.equal(action('Reorder Playlists').accessibilityHint, 'Grid · 1 row');
    assert.equal(handles().length, 3);
    await act(async () => list().onLayout({ nativeEvent: { layout: { height: 130 } } }));
    assert.deepEqual(h.scrolls, []);
    await act(async () => list().onContentSizeChange(250, 380));
    assert.ok(h.scrolls[0] > 0);
    assert.equal(action('Move to bottom').disabled, true);
    await act(async () => action('Move to top').onPress());
    assert.deepEqual(keys(), ['playlists', 'recentSongs', 'discover']);
    assert.equal(h.scrolls.at(-1), 0);
    assert.equal(action('Move to top').disabled, true);
    await act(async () => handles()[0].props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    assert.deepEqual(keys(), ['recentSongs', 'playlists', 'discover']);
    await act(async () => { handles()[0].props.onPressIn(); list().onReorder({ from: 0, to: 2 }); });
    assert.deepEqual(keys(), ['playlists', 'discover', 'recentSongs']);
    assert.deepEqual(h.events, ['drag']);
    await act(async () => action('Move to bottom').onPress());
    assert.deepEqual(keys(), ['discover', 'recentSongs', 'playlists']);
    await act(async () => action('Hide Playlists').onPress());
    assert.equal(handles().length, 2);
    assert.deepEqual(keys(), ['discover', 'recentSongs']);
    await act(async () => action('Show Playlists').onPress());
    assert.deepEqual(keys(), ['discover', 'recentSongs', 'playlists']);
    await act(async () => { tree.root.findByType('Modal' as any).props.onRequestClose({ nativeEvent: {} }); });
    assert.deepEqual(h.events, ['drag']);
    h.exits.shift()!();
    assert.deepEqual(h.events, ['drag', 'close']);
  } finally { await act(async () => tree?.unmount()); }
});

test('all-hidden layouts keep the Show action and the Done button available', async () => {
  const h = sheetHarness();
  let tree!: ReactTestRenderer;
  try {
    await act(async () => { tree = create(React.createElement(h.Screen, { initial: [section('podcasts', false)], focusedKey: 'podcasts' })); });
    const list = () => tree.root.findByType('List' as any).props;
    assert.equal(list().data.length, 0);
    assert.equal(list().dragEnabled, false);
    assert.ok(tree.root.findAllByType('Text' as any).some((node) => node.props.children === 'No visible sections'));
    const show = tree.root.findAllByType('Pressable' as any).find((node) =>
      node.props.accessibilityLabel === 'Show Recent episodes' && node.props.accessible !== false);
    await act(async () => show!.props.onPress());
    assert.equal(list().data[0].key, 'podcasts');
    assert.equal(list().dragEnabled, false);
    await act(async () => { tree.root.findByProps({ testID: 'home.arrange.done' }).props.onPress({ nativeEvent: {} }); });
    h.exits.shift()!();
    assert.deepEqual(h.events, ['close']);
  } finally { await act(async () => tree?.unmount()); }
});
