import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function harness() {
  const writes: string[] = [];
  const initial = { playerPresentation: 'amll', fullScreenArtwork: false, playerArtworkPalette: true,
    playerBackground: 'cover', playerArtworkStyle: 'cover' };
  const store = createStore<Record<string, unknown>>(() => initial);
  for (const key in initial) store.setState({ ['set' + key[0].toUpperCase() + key.slice(1)]: (value: unknown) => {
    writes.push(key); store.setState({ [key]: value });
  } });
  let end: (() => void) | undefined;
  let blur: () => void;
  const imports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'react-native': { Pressable: 'Button', View: 'View', Text: 'Text', StyleSheet: { absoluteFill: {} } },
    'expo-linear-gradient': { LinearGradient: 'Gradient' }, 'expo-image': { Image: 'Image' },
    '@/components/Icon': { __esModule: true, default: 'Icon' }, '@/components/PlayerPreview': { SampleArt: 'Art', usePreviewMusic: () => ({}) },
    '@/components/PlayerVinyl': { PlayerVinyl: 'Vinyl' },
    '@/hooks/useDominantColor': { toneOf: () => '#000000', useCoverTint: () => ({ known: false }) },
    '@/hooks/useForegroundEffect': { useForegroundEffect: (start: () => () => void) => React.useEffect(() => {
      blur = start(); return blur;
    }, [start]) },
    '@/i18n': { useT: () => (key: string) => key }, '@/store/settings': { useSettings: store },
    '@/theme': { themed: () => ({}), useTheme: () => ({}) },
  };
  const source = ts.transpileModule(readFileSync(new URL('../src/components/PlayerEffectChoices.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(source, { exports, require: (name: string) => imports[name],
    setTimeout: (cb: () => void) => { end = cb; return 1; }, clearTimeout: () => { end = undefined; } });
  let root: ReactTestRenderer;
  const buttons = () => root.root.findAllByType('Button' as any);
  return { writes, store,
    mount: async (kind: string) => {
      await act(async () => { root = create(React.createElement(exports.PlayerEffectChoices, { kind })); });
      await act(async () => { root.root.find(node => !!node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 268 } } }); });
    },
    press: async (label: string) => { await act(async () => buttons().find(b => b.props.accessibilityLabel === label)!.props.onPress()); },
    selected: () => buttons().filter(b => b.props.accessibilityState.checked).map(b => b.props.accessibilityLabel),
    count: () => buttons().length,
    playing: () => root.root.findAllByType('Vinyl' as any).filter(node => node.props.playing).map(node => node.props.colored),
    expire: async () => { await act(async () => end!()); },
    blur: async () => { await act(async () => blur()); assert.equal(end, undefined); },
    close: async () => { await act(async () => root?.unmount()); },
  };
}

test('AMLL exposes only its native background and full artwork, Resonus resolves palette precedence', async () => {
  const h = harness();
  try {
    await h.mount('background');
    assert.equal(h.count(), 2);
    assert.deepEqual(h.selected(), ['AMLL background']);
    await h.press('AMLL background');
    assert.deepEqual(h.writes, []);
    await h.press('Full-screen artwork');
    assert.deepEqual(h.selected(), ['Full-screen artwork']);
    await h.press('AMLL background');
    assert.deepEqual(h.writes, ['fullScreenArtwork', 'fullScreenArtwork']);
    await act(async () => { h.store.setState({ playerPresentation: 'resonus' }); });
    assert.equal(h.count(), 4);
    assert.deepEqual(h.selected(), ['Cover color']);
    await h.press('Blurred cover');
    assert.deepEqual(h.selected(), ['Blurred cover']);
    assert.equal(h.store.getState().playerArtworkPalette, false);
    await h.press('Full-screen artwork');
    await h.press('Plain');
    assert.deepEqual(h.selected(), ['Plain']);
    assert.equal(h.store.getState().fullScreenArtwork, false);
    await h.press('Cover color');
    assert.equal(h.store.getState().playerBackground, 'color');
    assert.equal(h.store.getState().playerArtworkStyle, 'cover');
  } finally { await h.close(); }
});

test('only the selected vinyl spins briefly, leaving the route stops the preview without changing background', async () => {
  const h = harness();
  try {
    h.store.setState({ fullScreenArtwork: true });
    await h.mount('artwork');
    assert.deepEqual(h.playing(), []);
    await h.press('Black vinyl');
    assert.deepEqual(h.playing(), [false]);
    await h.press('Colored vinyl');
    assert.deepEqual(h.playing(), [true]);
    await h.expire();
    assert.deepEqual(h.playing(), []);
    await h.press('Colored vinyl');
    assert.deepEqual(h.playing(), [true]);
    await h.blur();
    assert.deepEqual(h.playing(), []);
    assert.deepEqual(h.writes, ['playerArtworkStyle', 'playerArtworkStyle']);
    assert.equal(h.store.getState().fullScreenArtwork, true);
  } finally { await h.close(); }
});
