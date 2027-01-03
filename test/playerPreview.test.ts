import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';
import type { Song } from '../src/api/subsonic';
import * as audioQuality from '../src/lib/audioQuality';
import * as lyrics from '../src/lib/lyricAppearance';
import * as lyricMotion from '../src/lib/lyricMotion';
import * as artwork from '../src/lib/lyricArtworkTint';
import * as icons from '../src/lib/playerActionIcons';
import * as layout from '../src/lib/playerControlLayout';
import * as preview from '../src/lib/playerPreview';
import * as menu from '../src/lib/playerMenuActions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('the preview leaves room for controls on narrow phones, rotation, tablets and split screens', () => {
  for (const [w, h] of [[320, 382], [375, 505], [430, 740], [780, 265], [640, 440], [710, 1180]]) {
    for (const target of [-1, 110, 156, 1200]) {
      const size = preview.playerPreviewSize(w, h, target);
      assert.ok(size.width >= 105 && size.width <= 260);
      if (size.compact) continue;
      if (size.side) {
        assert.ok(size.width + 380 <= w);
        assert.ok(size.height + 70 <= h);
      } else assert.ok(size.height + 238 <= h);
    }
  }
  assert.equal(preview.playerPreviewSize(320, 320, 142).compact, true);
  assert.equal(preview.previewEdge(true, -4, 620), true);
  assert.equal(preview.previewEdge(true, -145, 620), false);
  assert.equal(preview.previewEdge(false, 200, 620), true);
});

function harness() {
  const settings = createStore<Record<string, any>>(() => ({
    playerPresentation: 'amll', playerLayout: layout.DEFAULT_PLAYER_LAYOUT, playerArtworkStyle: 'cover',
    showAudioQuality: true, showSystemVolume: true, seekBarStyle: 'normal', playerBackground: 'cover',
    audioQualityBadgeStyle: 'text', maxBitRate: 0, streamFormat: '',
    playerButtons: [{ key: 'lyrics', enabled: true }, { key: 'queue', enabled: false }], miniPlayerButtons: 'favorite',
    lyricAppearance: lyrics.LYRIC_DEFAULTS, lyricsAlign: 'center', lyricsSize: 28, lyricsWeight: '500',
    lyricsSpacing: 0, lyricsBackground: 'none', blurInactiveLyrics: true,
  }));
  const palette = { accent: '#449955', text: '#FFFFFF', surface: '#252525', background: '#111111' };
  const gesture = () => ({
    maxPointers() { return this; }, minDistance() { return this; }, onUpdate() { return this; }, onFinalize() { return this; },
    onEnd(fn: (event: unknown) => void) { return Object.assign(this, { finish: fn }); },
  });
  const history = createStore<{ songs: Song[] }>(() => ({ songs: [{ title: 'Cached song', artist: 'Sample', id: 'a', suffix: 'm4a' }] }));
  let owned = true;
  const owns = () => owned;
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'react-native': { Platform: { OS: 'android' }, StyleSheet: { create: (s: object) => s }, Text: 'Text', View: 'View',
      Modal: 'Modal', ScrollView: 'ScrollView', Pressable: 'Pressable', useWindowDimensions: () => ({ width: 390, height: 850 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 20, left: 0, right: 0, bottom: 32 }) },
    'react-native-gesture-handler': { GestureDetector: 'Gestures', Gesture: { Pinch: gesture, Pan: gesture, Simultaneous: (...args: any[]) => args } },
    'react-native-worklets': { scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args) },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView', Text: 'AnimatedText' },
      useSharedValue: (v: number) => ({ get: () => v, set: () => {} }), useAnimatedStyle: (fn: () => object) => fn(),
      interpolateColor: (index: number, _range: number[], colors: string[]) => colors[index ? 1 : 0], useReducedMotion: () => true },
    'expo-image': { Image: 'Image' }, 'expo-linear-gradient': { LinearGradient: 'Gradient' },
    '@/api/data': { COVER: { card: 320 }, songCoverUrl: (s: Song) => 'https://example.invalid/' + s.id },
    '@/components/Cover': { cachedCoverPath: async (url: string) => 'file:///cache/' + url.split('/').pop() },
    '@/components/Icon': { __esModule: true, default: 'Icon' }, '@/components/PlayerVinyl': { PlayerVinyl: 'Vinyl' },
    '@/components/SeekBarLook': { SeekBarLook: 'Seek' },
    '@/lib/audioQuality': audioQuality, '@/store/player': { localSourceFor: (s: Song) => s.localUri },
    '@/store/networkType': { useNetworkType: (read: (s: object) => unknown) => read({ cellular: false }) },
    '@/store/downloads': { useDownloads: (read: (s: object) => unknown) => read({ files: {}, dlBitRates: {} }) },
    '@/store/songCache': { useSongCache: (read: (s: object) => unknown) => read({ entries: {} }) },
    '@/components/LyricsTypography': { LyricFontText: 'Run' }, '@/hooks/useLyricDisplay': { useLyricDisplayMode: () => 'both' },
    '@/hooks/useForegroundEffect': { useForegroundEffect: () => {} }, '@/hooks/useScreenBottomPadding': { useScreenBottomPadding: () => 116 },
    '@/hooks/useAccent': { useAccent: () => palette.accent }, '@/hooks/useDominantColor': { useCoverTint: () => ({ known: false }), toneOf: (color: string) => color },
    '@/hooks/useRecentHomeSongs': { useRecentHomeSongs: () => ({ songs: history(s => s.songs), owns }) }, '@/i18n': { useT: () => (key: string) => key },
    '@/lib/lyricAppearance': lyrics, '@/lib/lyricMotion': lyricMotion, '@/lib/lyricArtworkTint': artwork,
    '@/lib/playerActionIcons': icons, '@/lib/playerControlLayout': layout, '@/lib/playerPreview': preview, '@/lib/playerMenuActions': menu,
    '@/store/settings': { useSettings: settings }, '@/store/auth': { useAuthStore: (read: (s: object) => unknown) => read({}) },
    '@/theme': { colors: palette, useTheme: () => palette, useThemeMode: () => 'dark', themed: (make: (p: object) => object) => make(palette), fontSize: {}, spacing: {}, radius: {} },
  };
  function load(file: string, group = 'components') {
    const path = group + '/' + file;
    const code = ts.transpileModule(readFileSync(new URL('../src/' + path + (group === 'hooks' ? '.ts' : '.tsx'), import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports: Record<string, any> = {};
    runInNewContext(code, { exports, require(name: string) { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } });
    modules['@/' + path] = exports;
    return exports;
  }
  load('usePlaybackQuality', 'hooks');
  const { AudioQualityBadgeFace } = load('AudioQualityBadge');
  load('LyricPreviewLines');
  load('PlayerPreview');
  const { PlayerPreviewStage } = load('PlayerPreviewStage');
  const extras = load('PlayerSettingsPreviews');
  let tree!: ReactTestRenderer;
  const nodes = (type: string) => tree.root.findAll(n => String(n.type) === type);
  return {
    nodes, disown: () => { owned = false; },
    badges: () => tree.root.findAllByType(AudioQualityBadgeFace).map(n => [n.props.label, n.props.tier]),
    recent: (...songs: Song[]) => act(async () => { history.setState({ songs }); }),
    mount: () => act(async () => { tree = create(React.createElement(PlayerPreviewStage, {}, React.createElement('Settings'))); }),
    showExtras: () => act(async () => {
      tree.update(React.createElement(React.Fragment, {}, React.createElement(extras.MiniPlayerPreview),
        React.createElement(extras.PlayerButtonsPreview), React.createElement(extras.LyricsCardPreview)));
    }),
    update: (patch: object) => act(async () => { settings.setState(patch); }),
    press: (label: string) => act(async () => {
      const target = nodes('Pressable').find(row => row.props.accessibilityLabel === label);
      assert.ok(target, label); target.props.onPress();
    }),
    close: () => act(async () => { tree.unmount(); }),
  };
}

test('rendered preview follows changes, gestures, full screen, visibility and cache ownership without a player or transport', async () => {
  const h = harness();
  await h.mount();
  try {
    assert.ok(h.nodes('Image').length);
    assert.ok(h.nodes('Image').every(image => image.props.source.uri.startsWith('file:')));
    assert.equal(h.nodes('Seek')[0].props.look, 'normal');
    assert.deepEqual(h.badges(), [['M4A', 'standard']]);
    await h.update({ playerArtworkStyle: 'coloredVinyl', seekBarStyle: 'dots', showAudioQuality: false });
    assert.equal(h.nodes('Vinyl')[0].props.colored, true);
    assert.equal(h.nodes('Vinyl')[0].props.playing, false);
    assert.equal(h.nodes('Seek')[0].props.look, 'dots');
    assert.equal(h.badges().length, 0);
    const stage = () => h.nodes('View').find(n => n.props.pointerEvents === 'none')!;
    const before = stage().props.style[1].width;
    await act(async () => { h.nodes('Gestures')[0].props.gesture[1].finish({ scale: 1.3 }); });
    assert.ok(stage().props.style[1].width > before);
    await h.press('Lyrics');
    assert.equal(h.nodes('AnimatedText').length, 6);
    await h.update({ lyricsSize: 42, lyricAppearance: { ...lyrics.LYRIC_DEFAULTS, readingOnly: true, colorMode: 'custom', color: '#FA9123' } });
    const line = h.nodes('AnimatedText')[0];
    assert.equal(line.props.style[1].color, '#FA9123');
    assert.equal(line.props.style[0].fontSize, 23);
    assert.equal(h.nodes('Run').some(node => node.props.text === 'Xīng'), true);
    await h.press('Full-screen preview');
    assert.equal(h.nodes('Modal').length, 1);
    await h.press('Close');
    assert.equal(h.nodes('Modal').length, 0);
    await h.press('Queue');
    assert.equal(h.nodes('Icon').filter(node => node.props.name === 'reorder-two').length, 2);
    await h.update({ queueKeepsOrder: true });
    assert.equal(h.nodes('Icon').filter(node => node.props.name === 'reorder-two').length, 3);
    await h.press('Hide preview');
    assert.equal(h.nodes('Image').length, 0);
    assert.equal(h.nodes('Settings').length, 1);
    h.disown();
    await h.press('Show preview');
    assert.equal(h.nodes('Image').length, 0);
    assert.equal(h.nodes('Text').some(node => node.props.children === 'Cached song'), false);
  } finally { await h.close(); }
});

test('fitting a cached album uses a square in both preview sizes and never exposes the sample landscape', async () => {
  const h = harness();
  await h.mount();
  try {
    const covers = () => h.nodes('Image').filter(n => !n.props.blurRadius);
    await h.update({ fitCoverArt: true });
    await h.press('Full-screen preview');
    assert.equal(covers().length, 2);
    for (const image of covers()) {
      const box = Object.assign({}, ...image.parent!.parent!.props.style);
      assert.ok(box.width > 0);
      assert.equal(box.width, box.height);
      assert.equal(image.props.contentFit, 'contain');
    }
    assert.equal(h.nodes('Gradient').length, 0);
    await h.press('Close');
    await h.update({ fitCoverArt: false });
    assert.equal(covers()[0].props.contentFit, 'cover');
    const failure = covers()[0].props.onError;
    await act(async () => { failure(); });
    assert.equal(covers().length, 0);
    assert.equal(h.nodes('Gradient').length, 1);
    await h.recent({ id: 'b', title: 'Replacement' });
    await act(async () => { failure(); });
    assert.equal(covers()[0].props.source.uri, 'file:///cache/b');
    assert.equal(h.nodes('Gradient').length, 0);
  } finally { await h.close(); }
});

test('the preview badge follows the displayed song, playback settings and account ownership', async () => {
  const h = harness();
  await h.mount();
  try {
    assert.ok(h.nodes('Text').some(n => n.props.children === 'M4A'));
    await h.recent({ id: 'b', title: 'Hi-res', suffix: 'flac', bitDepth: 24, samplingRate: 96000 });
    assert.deepEqual(h.badges(), [['FLAC · 24-bit / 96 kHz', 'hiRes']]);
    await h.update({ maxBitRate: 128, streamFormat: 'opus' });
    assert.deepEqual(h.badges(), [['FLAC → OPUS 128 kbps', 'standard']]);
    await h.update({ playerPresentation: 'classic' });
    await h.recent({ id: 'c', title: 'Unknown' });
    assert.deepEqual(h.badges(), [[null, 'standard']]);
    await h.recent();
    assert.equal(h.badges().length, 0);
    await h.recent({ id: 'd', title: 'Local', suffix: 'mp3', localUri: 'file:///local.mp3' });
    assert.deepEqual(h.badges(), [['MP3', 'standard']]);
    h.disown();
    await h.update({ fitCoverArt: true });
    assert.equal(h.badges().length, 0);
  } finally { await h.close(); }
});

test('the mini player, classic shortcuts and lyrics card reflect stored preferences', async () => {
  const h = harness();
  await h.mount();
  try {
    await h.showExtras();
    const names = () => h.nodes('Icon').map(n => n.props.name);
    assert.ok(names().includes('heart-outline') && names().includes('mic-outline'));
    assert.ok(!names().includes('layers-outline'));
    await h.update({ miniPlayerButtons: 'previousNext', playerButtons: [{ key: 'queue', enabled: true }] });
    assert.ok(names().includes('play-back') && names().includes('play-forward') && names().includes('layers-outline'));
    assert.ok(!names().includes('heart-outline') && !names().includes('mic-outline'));
    assert.equal(h.nodes('AnimatedText').length, 6);
  } finally { await h.close(); }
});
