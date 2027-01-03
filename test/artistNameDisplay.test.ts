import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as display from '../src/lib/artistNameDisplay';

const { DEFAULT_ARTIST_NAME_DISPLAY: defaults, artistNameLabel, normalizeArtistNameDisplay: normalize } = display;
const enabled = { ...defaults, enabled: true, joiner: ' · ' };

test('artist display preserves source spelling, structured artist boundaries and previously resolved labels', () => {
  const text = ' AC/DC； 海岸 / Ｂ 、海岸 ';
  assert.equal(artistNameLabel(text, defaults), text);
  assert.equal(artistNameLabel(text, enabled), 'AC/DC · 海岸 · Ｂ');
  assert.equal(artistNameLabel('ＡＣ／ＤＣ／Guest', enabled), 'ＡＣ／ＤＣ · Guest');
  assert.equal(artistNameLabel('A; B', { ...enabled, separators: [] }), 'A; B');
  assert.equal(artistNameLabel('A ; ; b feat. C', { ...enabled, separators: [';', 'feat', 'feat.'] }), 'A · b · C');
  assert.equal(artistNameLabel('🥁; A+B / 海岸', { ...enabled, separators: [';', '+', '/'], protectedNames: ['A+B'] }), '🥁 · A+B · 海岸');
  assert.equal(artistNameLabel('Cafe\u0301/Bar; C', { ...enabled, protectedNames: ['Café/Bar'] }), 'Cafe\u0301/Bar · C');
  assert.equal(artistNameLabel(';;', enabled), ';;');
  const original = { artist: 'One/Two; Three', artists: [{ name: 'One/Two' }, { name: 'Three' }] };
  assert.equal(artistNameLabel(original.artist, enabled, original), 'One/Two · Three');
  assert.equal(artistNameLabel('Alias/One', enabled, original), 'Alias/One');
  assert.equal(artistNameLabel(undefined, enabled, original), undefined);
});

test('invalid imports retain original labels and normalized rules round-trip without hidden whitespace changes', () => {
  for (const item of [null, [], 'on', { enabled: true }, { ...enabled, joiner: ' ' }, { ...enabled, separators: ['a'.repeat(33)] },
    { ...enabled, protectedNames: Array(257).fill('guest') }, { ...enabled, protectedNames: [42] }]) {
    assert.equal(normalize(item), defaults);
  }
  const clean = normalize({ ...enabled, separators: [' ; ', '；', '', '/'], protectedNames: ['AC/DC', 'ac/dc', ''] });
  assert.deepEqual(clean, { ...enabled, separators: [';', '/'] });
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(clean))), clean);
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
test('mounted editor previews unsaved text, handles invalid rules and refuses stale saves and reset confirmations', async () => {
  let current = true;
  let confirm!: () => void;
  const values: display.ArtistNameDisplay[] = [];
  const state = { hydrated: true, artistNameDisplay: defaults, setArtistNameDisplay(next: display.ArtistNameDisplay) {
    values.push(next);
    state.artistNameDisplay = normalize(next);
  } };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX, '@/lib/artistNameDisplay': display,
    'react-native': { Text: 'Text', View: 'View', Pressable: 'Press', TextInput: 'Input', StyleSheet: { create: (v: unknown) => v },
      Alert: { alert(_title: string, _body: string, buttons: any[]) { confirm = buttons[1].onPress; } } },
    '@/components/SettingsUI': { SwitchList: 'Switch' }, '@/theme': { useTheme: () => ({}) }, '@/i18n': { useT: () => (key: string) => key },
    '@/lib/localCustomizations': { captureCustomizationOwner: () => () => current },
    '@/store/settings': { useSettings: Object.assign((select: (value: typeof state) => unknown) => select(state), { getState: () => state }) },
  };
  const exports: Record<string, any> = {};
  const source = readFileSync(new URL('../src/components/ArtistNameSettings.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, require(id: string) { assert.ok(Object.hasOwn(modules, id), id); return modules[id]; } });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(exports.ArtistNameSettings)); });
  const nodes = (type: string) => tree.root.findAll(node => node.type === type);
  const edit = (index: number, value: string) => act(async () => { nodes('Input')[index].props.onChangeText(value); });
  await act(async () => { nodes('Switch')[0].props.options[0].onChange(true); });
  await edit(0, '&\n/');
  await edit(1, 'A/B');
  await edit(2, ' + ');
  await edit(3, 'A/B & C');
  assert.ok(nodes('Text').some(node => node.props.children === 'A/B + C'));
  assert.equal(values.length, 0);
  await edit(2, '  ');
  assert.equal(nodes('Press')[1].props.disabled, true);
  await edit(2, ' + ');
  const apply = nodes('Press')[1].props.onPress;
  current = false;
  await act(async () => { apply(); });
  assert.equal(values.length, 0);
  current = true;
  await act(async () => { apply(); });
  assert.deepEqual(values[0], { enabled: true, separators: ['&', '/'], protectedNames: ['A/B'], joiner: ' + ' });
  await edit(2, '');
  await act(async () => { nodes('Switch')[0].props.options[0].onChange(false); });
  assert.equal(nodes('Press')[1].props.disabled, false);
  await act(async () => { nodes('Press')[1].props.onPress(); });
  assert.deepEqual({ ...values[1] }, { ...values[0], enabled: false });
  nodes('Press')[0].props.onPress();
  current = false;
  await act(async () => { confirm(); });
  assert.equal(values.length, 2);
  current = true;
  await act(async () => { confirm(); });
  assert.equal(values.at(-1), defaults);
  await act(async () => { tree.unmount(); });
});
