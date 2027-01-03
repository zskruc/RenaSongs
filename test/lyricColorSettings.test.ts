import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { create as createStore } from 'zustand';
import ts from 'typescript';
import { LYRIC_DEFAULTS, normalizeLyricAppearance, type LyricAppearance } from '../src/lib/lyricAppearance';
import * as tint from '../src/lib/lyricArtworkTint';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function load(path: string, imports: Record<string, unknown>) {
  const modules: Record<string, unknown> = { react: React, 'react/jsx-runtime': jsx, '@/lib/lyricArtworkTint': tint, ...imports };
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require(name: string) {
    assert.ok(Object.hasOwn(modules, name), name); return modules[name];
  } });
  return exports;
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

test('neutral covers default to the lyric foreground and colorful covers keep Primuse contrast bounds on either backdrop', () => {
  for (const color of ['#000000', '#FFFFFF', '#F7F7F6', '#847F7F', '#777777', '#123', null, undefined]) {
    for (const dark of [true, false]) assert.equal(tint.lyricArtworkTint(color, dark), undefined);
  }
  for (const r of [0, 5, 30, 60, 127, 255]) for (const g of [0, 20, 40, 66, 100, 255]) for (const b of [0, 40, 127, 192, 255]) {
    const max = Math.max(r, g, b);
    if (!max || (max - Math.min(r, g, b)) / max < 0.08) continue;
    const color = '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
    const light = tint.lyricArtworkTint(color, false)!, dark = tint.lyricArtworkTint(color, true)!;
    assert.ok(luminance(light) <= 0.12, color);
    assert.ok(luminance(dark) >= 0.4, color);
    for (const value of [light, dark]) {
      const out = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
      assert.equal(out[[r, g, b].indexOf(max)], Math.max(...out), 'dominant channel remains dominant');
    }
  }
  assert.equal(tint.lyricPreviewTint('#ffffff', false), '#171719');
  assert.equal(tint.lyricPreviewTint('#000000', true), '#FFFFFF');
  for (const dark of [true, false]) {
    for (const color of [LYRIC_DEFAULTS.color, LYRIC_DEFAULTS.gradientStart, LYRIC_DEFAULTS.gradientEnd]) {
      assert.equal(tint.lyricPreviewTint(color, dark), color);
    }
  }
});

test('color selection and picker commits change only the requested field and mode, while cancel is a no-op', async () => {
  const writes: Partial<LyricAppearance>[] = [];
  const settings = createStore<{ lyricAppearance: LyricAppearance; setLyricAppearance: (patch: Partial<LyricAppearance>) => void }>((set) => ({
    lyricAppearance: { ...LYRIC_DEFAULTS, wave: true },
    setLyricAppearance: (patch) => {
      writes.push({ ...patch });
      set((s) => ({ lyricAppearance: normalizeLyricAppearance({ ...s.lyricAppearance, ...patch }) }));
    },
  }));
  const { LyricColorSettings } = load('../src/components/LyricColorSettings.tsx', {
    'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', StyleSheet: { create: (value: unknown) => value }, I18nManager: { isRTL: false } },
    '@react-native-masked-view/masked-view': { __esModule: true, default: 'Mask' },
    'expo-linear-gradient': { LinearGradient: 'Gradient' },
    '@/components/ColorPickerDialog': { ColorPickerDialog: 'Picker' },
    '@/components/Icon': { __esModule: true, default: 'Icon' }, '@/components/SettingAnchor': { SettingAnchor: 'Anchor' },
    '@/components/SettingsUI': { SettingsGroup: 'Group', settingsStyles: { groupedPanel: { backgroundColor: '#191919' } } },
    '@/hooks/useLyricArtworkTint': { useLyricArtworkTint: () => '#123456' },
    '@/i18n': { useT: () => (key: string) => key }, '@/store/settings': { useSettings: settings },
    '@/theme': { useTheme: () => ({ text: '#fff' }), useThemeMode: () => 'dark', spacing: { md: 12 } },
  });
  let tree!: ReactTestRenderer;
  const buttons = () => tree.root.findAllByType('Pressable' as any);
  const selected = () => buttons().filter((node) => node.props.accessibilityState?.checked).map((node) => node.props.accessibilityLabel);
  const press = (label: string) => act(async () => { buttons().find((node) => node.props.accessibilityLabel === label)!.props.onPress(); });
  const picker = () => tree.root.findByType('Picker' as any);
  try {
    await act(async () => { tree = create(React.createElement(LyricColorSettings)); });
    assert.equal(buttons().filter((button) => button.props.accessibilityRole === 'radio').length, 4);
    assert.deepEqual(selected(), ['Default']);
    await press('From artwork');
    assert.deepEqual(writes, [{ colorMode: 'artwork' }]);
    assert.deepEqual(selected(), ['From artwork']);
    await press('Custom color');
    assert.equal(picker().props.initialColor, LYRIC_DEFAULTS.color);
    await act(async () => { picker().props.onCancel(); });
    assert.equal(writes.length, 1);
    await press('Custom color');
    await act(async () => { picker().props.onSave('#2CCF61'); });
    assert.deepEqual(selected(), ['Custom']);
    assert.deepEqual(writes.at(-1), { colorMode: 'custom', color: '#2CCF61' });
    await press('Gradient start color');
    await act(async () => { picker().props.onSave('#DABB34'); });
    assert.deepEqual(selected(), ['Gradient']);
    assert.deepEqual(writes.at(-1), { colorMode: 'gradient', gradientStart: '#DABB34' });
    await press('Gradient end color');
    await act(async () => { picker().props.onSave('#209BF0'); });
    assert.deepEqual(writes.at(-1), { colorMode: 'gradient', gradientEnd: '#209BF0' });
    assert.deepEqual([...tree.root.findByType('Mask' as any).findByType('Gradient' as any).props.colors], ['#DABB34', '#209BF0']);
    await press('Default');
    assert.deepEqual(settings.getState().lyricAppearance, { ...LYRIC_DEFAULTS, wave: true, color: '#2CCF61', gradientStart: '#DABB34', gradientEnd: '#209BF0' });
  } finally { await act(async () => tree?.unmount()); }
});

test('a fast song switch ignores stale color reads, uses a warm sample immediately, and respects offline and disabled states', async () => {
  const player = createStore(() => ({ song: 'https://art/one' }));
  const auth = createStore(() => ({ hydrating: false, offline: false, auth: {} }));
  const reads: string[] = [];
  let finish!: (color: string) => void;
  const { useLyricArtworkTint } = load('../src/hooks/useLyricArtworkTint.ts', {
    '@/api/data': { CACHED_COVER: 'cached:', COVER: { thumb: 200 }, songCoverUrl: (song: string) => song },
    '@/hooks/useDominantColor': {
      cachedArtworkAccent: (uri: string) => uri.endsWith('/two') ? '#FF8800' : uri.endsWith('/gray') ? null : undefined,
      readArtworkAccent: (uri: string) => { reads.push(uri); return new Promise<string>((resolve) => { finish = resolve; }); },
    },
    '@/hooks/useForegroundEffect': { useForegroundEffect: (fn: React.EffectCallback) => React.useEffect(fn, [fn]) },
    '@/lib/metadata/artworkRegistry': { metadataArtworkRevision: () => 0, subscribeMetadataArtwork: () => () => {} },
    '@/store/player': { currentSong: (state: { song: string }) => state.song, usePlayerStore: player },
    '@/store/auth': { useAuthStore: auth, profileScopeId: () => 'profile' },
  });
  function Probe({ enabled }: { enabled: boolean }) {
    return React.createElement('Tint', { color: useLyricArtworkTint(enabled, true) });
  }
  let tree!: ReactTestRenderer;
  const color = () => tree.root.findByType('Tint' as any).props.color;
  try {
    await act(async () => { tree = create(React.createElement(Probe, { enabled: false })); });
    assert.deepEqual(reads, []);
    await act(async () => { tree.update(React.createElement(Probe, { enabled: true })); });
    assert.deepEqual(reads, ['https://art/one']);
    await act(async () => { player.setState({ song: 'https://art/two' }); });
    assert.equal(color(), tint.lyricArtworkTint('#FF8800', true));
    await act(async () => { finish('#00FF00'); });
    assert.equal(color(), tint.lyricArtworkTint('#FF8800', true));
    await act(async () => { player.setState({ song: 'https://art/gray' }); });
    assert.equal(color(), undefined);
    await act(async () => { auth.setState({ offline: true }); player.setState({ song: 'https://art/three' }); });
    assert.equal(reads.at(-1), 'cached:https://art/three');
    await act(async () => { finish('#206DFC'); });
    assert.equal(color(), tint.lyricArtworkTint('#206DFC', true));
    await act(async () => { tree.update(React.createElement(Probe, { enabled: false })); });
    assert.equal(color(), undefined);
  } finally { await act(async () => tree?.unmount()); }
});
