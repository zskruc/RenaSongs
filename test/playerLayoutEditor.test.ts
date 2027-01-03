import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as icons from '../src/lib/playerActionIcons';
import * as layout from '../src/lib/playerControlLayout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const code = ts.transpileModule(readFileSync(new URL('../src/components/PlayerLayoutEditor.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

async function mount(initialPage: 'player' | 'lyrics', height = 832, width = 384) {
  const colors = { accent: '#abcdef' };
  let profile = 'one';
  let confirm: (() => void) | undefined;
  let root!: ReactTestRenderer;
  const state = {
    hydrated: true, showSystemVolume: true, playerLayout: layout.normalizePlayerLayout({}),
    setPlayerLayout: (next: layout.PlayerLayoutConfig) => {
      state.playerLayout = layout.normalizePlayerLayout(next);
      root.update(draw());
    },
  };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'expo-linear-gradient': { LinearGradient: 'Gradient' },
    'react-native': {
      Alert: { alert: (_title: string, _body: string, options: { onPress?: () => void }[]) => {
        confirm = options[1].onPress;
      } },
      Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
      useWindowDimensions: () => ({ width, height, fontScale: 1 }),
    },
    '@/api/data': { COVER: { thumb: 120 }, songCoverUrl: () => undefined },
    '@/components/Cover': { Cover: 'Cover' },
    '@/components/DockScrollView': { DockScrollView: 'DockScrollView' },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/PlayerPreviewStage': { ExpandPlayerPreview: 'ExpandPlayerPreview' },
    '@/components/MenuGlassCard': { MenuGlassCardHeader: 'Header' },
    '@/components/MenuMorphItem': { MenuMorphItem: 'Option' },
    '@/components/SettingsUI': { SettingRow: 'Row', SelectList: 'Select', SettingsGroup: 'Group', SwitchList: 'SwitchList', settingsStyles: {} },
    '@/components/SheetModal': {
      SheetModal: ({ openRef, children }: any) => {
        const [open, setOpen] = React.useState(false);
        React.useLayoutEffect(() => { openRef.current = () => setOpen(true); }, [openRef]);
        const close = () => setOpen(false);
        return open ? children(Object.assign(close, { select: (apply: () => void) => { apply(); close(); } })) : null;
      },
    },
    '@/hooks/useDominantColor': { toneOf: (color: string) => color },
    '@/i18n': { useT: () => (text: string, vars: Record<string, unknown> = {}) =>
      text.split('::')[0].replace(/\{([^}]+)\}/g, (_, key: string) => String(vars[key])) },
    '@/lib/playerActionIcons': icons, '@/lib/playerControlLayout': layout,
    '@/store/auth': { profileScopeId: () => profile },
    '@/store/player': { usePlayerStore: () => ({ title: 'Song', artist: 'Artist', album: 'Album' }) },
    '@/store/settings': { useSettings: Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state }) },
    '@/theme': { useTheme: () => colors, themed: (factory: (value: typeof colors) => unknown) => factory(colors),
      fontSize: {}, spacing: {}, radius: {} },
  };
  const exported = {} as typeof import('../src/components/PlayerLayoutEditor');
  runInNewContext(code, { exports: exported, require(id: string) {
    assert.ok(Object.hasOwn(modules, id), id);
    return modules[id];
  } });
  function draw() { return React.createElement(exported.PlayerLayoutEditor, { initialPage }); }
  await act(async () => { root = create(draw()); });
  const nodes = (type: string) => root.root.findAll(n => String(n.type) === type);
  return {
    read: () => state.playerLayout, nodes,
    pickKind: (kind: layout.PlayerLayoutKind) => act(async () => { nodes('Select')[0].props.onChange(kind); }),
    press: (label: string) => act(async () => {
      const target = nodes('Pressable').find(n => n.props.accessibilityLabel === label || (
        n.props.accessibilityRole === 'tab' && n.findAll(child => child.props.children === label).length
      )) ?? nodes('Row').find(n => n.props.label === label);
      assert.ok(target && !target.props.disabled, label);
      target.props.onPress();
    }),
    toggle: (label: string) => act(async () => {
      const option = nodes('SwitchList').flatMap(n => n.props.options).find(o => o.label === label);
      assert.ok(option && !option.disabled, label);
      option.onChange(!option.value);
    }),
    choose: (button?: layout.PlayerAction) => act(async () => {
      const option = nodes('Option').find(n => n.props.menuItemId === button);
      assert.ok(option);
      option.props.onPress();
    }),
    texts: () => nodes('Text').map(n => n.props.children),
    confirm: () => act(async () => { assert.ok(confirm); confirm(); confirm = undefined; }),
    switchProfile: () => { profile = 'two'; },
    unmount: () => act(async () => root.unmount()),
  };
}

test('layout preview edits the correct slot, swaps, reorders, removes and restores without changing playback', async () => {
  const h = await mount('player');
  try {
    await h.press('Primuse');
    assert.deepEqual(h.read().cover, layout.PLAYER_LAYOUT_PRESETS.primuse);
    await h.press('By the title');
    await h.choose('shuffle');
    assert.equal(h.read().cover.header, 'shuffle');
    assert.equal(h.read().cover.leading, 'favorite');
    await h.press('Add button');
    await h.choose('comments');
    await h.press('Move View comments left');
    assert.deepEqual(h.read().cover.bar, ['lyrics', 'output', 'comments', 'queue']);
    await h.press('Bottom button 2');
    await h.choose();
    assert.deepEqual(h.read().cover.bar, ['lyrics', 'comments', 'queue']);
    await h.toggle('Show album next to artist');
    assert.ok(h.texts().includes('Artist · Album'));
    await h.toggle('Volume below playback controls');
    assert.equal(h.read().volumeBelow, true);
    await h.press('Restore player layout');
    await h.confirm();
    assert.deepEqual(h.read(), layout.DEFAULT_PLAYER_LAYOUT);
  } finally { await h.unmount(); }
});

test('lyrics controls can follow the cover, diverge, then relink; a stale reset cannot cross profiles', async () => {
  const h = await mount('lyrics');
  try {
    await h.toggle('Show playback controls on lyrics');
    assert.equal(h.read().showLyricBar, true);
    assert.equal(h.read().lyrics, null);
    await h.toggle('Use separate lyrics buttons');
    await h.press('Extended');
    await h.press('Cover art');
    await h.press('Minimal');
    assert.deepEqual(h.read().lyrics, layout.PLAYER_LAYOUT_PRESETS.extended);
    assert.deepEqual(h.read().cover, layout.PLAYER_LAYOUT_PRESETS.minimal);
    await h.press('Lyrics');
    await h.toggle('Use separate lyrics buttons');
    await h.confirm();
    assert.equal(h.read().lyrics, null);
    await h.press('Restore player layout');
    h.switchProfile();
    await h.confirm();
    assert.deepEqual(h.read().cover, layout.PLAYER_LAYOUT_PRESETS.minimal);
  } finally { await h.unmount(); }
});

test('short screens scroll the preview with the list and an open picker cannot write into a new profile', async () => {
  const h = await mount('player', 360, 290);
  try {
    const scroll = h.nodes('DockScrollView')[0];
    assert.ok(scroll.find(n => n.props.accessibilityLabel === 'By the title'));
    await h.press('Extended');
    await h.press('Add button');
    await h.choose('speed');
    assert.equal(h.read().cover.bar.length, layout.MAX_BAR_ACTIONS);
    const preview = h.nodes('Gradient')[0];
    const bar = preview.find(n => n.props.style?.[1]?.flexWrap === 'wrap');
    assert.equal(bar.findAll(n => n.props.accessibilityRole === 'button').length, layout.MAX_BAR_ACTIONS);
    assert.ok(!h.nodes('Row').some(n => n.props.label === 'Add button'));
    await h.press('By the title');
    h.switchProfile();
    await h.choose('comments');
    assert.equal(h.read().cover.header, 'favorite');
  } finally { await h.unmount(); }
});

test('editing one media type forks its layout, restoring music preserves independent overrides, and relinking removes one', async () => {
  const h = await mount('player');
  try {
    const menu = () => h.nodes('Select')[0].props;
    assert.equal(menu().value, 'music');
    assert.deepEqual(Array.from(menu().options, (o: any) => o.label), ['Music', 'Podcasts', 'Audiobooks', 'Radio']);
    await h.press('Primuse');
    await h.pickKind('podcast');
    assert.equal(menu().description, 'Follows music until edited.');
    await h.press('Primuse');
    assert.equal(h.read().overrides?.podcast, undefined);
    await h.toggle('Show album next to artist');
    assert.equal(menu().description, 'Uses a separate layout.');
    assert.deepEqual(h.read().overrides?.podcast?.cover, layout.PLAYER_LAYOUT_PRESETS.primuse);
    assert.equal(h.read().overrides?.podcast?.showAlbum, true);
    assert.equal(h.read().showAlbum, false);
    await h.pickKind('radio');
    await h.press('Minimal');
    await h.pickKind('audiobook');
    await h.press('By the title');
    await h.pickKind('music');
    assert.equal(h.nodes('Option').length, 0);
    await h.press('Restore player layout');
    await h.confirm();
    assert.deepEqual(h.read().cover, layout.DEFAULT_PLAYER_LAYOUT.cover);
    assert.deepEqual(h.read().overrides?.radio?.cover, layout.PLAYER_LAYOUT_PRESETS.minimal);
    assert.equal(h.read().overrides?.podcast?.showAlbum, true);
    assert.equal(h.read().overrides?.audiobook, undefined);
    await h.pickKind('podcast');
    await h.press('Follow music layout');
    await h.confirm();
    assert.equal(h.read().overrides?.podcast, undefined);
    assert.deepEqual(h.read().overrides?.radio?.cover, layout.PLAYER_LAYOUT_PRESETS.minimal);
    assert.equal(menu().description, 'Follows music until edited.');
  } finally { await h.unmount(); }
});
