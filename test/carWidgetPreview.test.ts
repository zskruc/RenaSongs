import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as car from '../src/lib/carLayout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(name: 'car' | 'home-widgets') {
  const listeners = new Set<() => void>();
  const writes: string[] = [], pins: string[] = [], messages: string[] = [];
  const state = {
    carTabs: car.normalizeCarTabs(null),
    carHome: car.normalizeCarItems(null, car.DEFAULT_CAR_HOME),
    setCarTabs: (items: typeof car.DEFAULT_CAR_TABS) => {
      writes.push('tabs');
      state.carTabs = car.normalizeCarTabs(items);
      listeners.forEach(fn => fn());
    },
    setCarHome: (items: typeof car.DEFAULT_CAR_HOME) => {
      writes.push('home');
      state.carHome = car.normalizeCarItems(items, car.DEFAULT_CAR_HOME);
      listeners.forEach(fn => fn());
    },
  };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'expo-linear-gradient': { LinearGradient: 'Gradient' },
    'expo-modules-core': { requireOptionalNativeModule: () => ({
      pinExtraWidget: (kind: string) => { pins.push(kind); return kind !== 'lyrics'; },
    }) },
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (value: unknown) => value },
      useWindowDimensions: () => ({ width: 390, height: 820 }) },
    'react-native-reorderable-list': { ScrollViewContainer: 'Scroll', NestedReorderableList: (props: any) =>
      React.createElement('List', props, props.data.map((item: any, index: number) =>
        React.createElement(React.Fragment, { key: item.key }, props.renderItem({ item, index })))) },
    '@/components/SettingsUI': { SettingsPage: 'Settings', SettingsGroup: 'Group', SettingRow: 'Setting', settingsStyles: {} },
    '@/components/Icon': { __esModule: true, default: 'Icon' }, '@/components/glass': { GlassSwitch: 'Switch' },
    '@/components/SettingsReorderItem': { SettingsReorderItem: 'Item', SettingsReorderRow: 'Row' },
    '@/components/DockScrollView': { DockScrollView: 'Scroll' }, '@/hooks/useScreenBottomPadding': { useScreenBottomPadding: () => 140 },
    '@/lib/carLayout': car,
    '@/store/settings': { useSettings: (select: (s: typeof state) => any) => React.useSyncExternalStore(listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }, () => select(state)) },
    '@/store/toast': { useToast: (select: (s: object) => any) => select({ show: (text: string) => messages.push(text) }) },
    '@/theme': { useTheme: () => ({ accent: '#20c5aa' }), useThemeMode: () => 'dark', spacing: { sm: 8, lg: 16 } },
    '@/i18n': { useT: () => (text: string, vars: Record<string, string> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => vars[key]) },
  };
  const load = (path: string) => {
    const exports: Record<string, any> = {};
    const source = readFileSync(new URL(`../src/${path}.tsx`, import.meta.url), 'utf8');
    const output = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    } });
    runInNewContext(output.outputText, { exports, require(id: string) {
      assert.ok(Object.hasOwn(modules, id), 'unexpected preview dependency ' + id);
      return modules[id];
    } });
    return exports;
  };
  const component = name === 'car' ? 'components/CarSettingsPreview' : 'components/WidgetSettingsPreview';
  modules['@/' + component] = load(component);
  const Screen = load('app/settings/' + name).default;
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const nodes = (type: string) => tree.root.findAll(node => node.type === type);
  return { nodes, pins, writes, messages, state, unmount: () => act(async () => tree.unmount()) };
}

test('Android Auto preview follows the real tabs and Home switches, drag order, limits and empty state', async () => {
  const h = await mount('car');
  const tabs = () => h.nodes('Pressable');
  const labels = () => tabs().map(node => node.props.accessibilityLabel);
  const cells = () => h.nodes('View').filter(node => node.props.accessible).map(node => node.props.accessibilityLabel);
  const toggle = (list: number, label: string) => h.nodes('List')[list].findAll(node =>
    String(node.type) === 'Switch' && node.props.accessibilityLabel === label)[0];
  const flip = (list: number, label: string) => act(async () => {
    const row = toggle(list, label);
    assert.equal(row.props.disabled, false);
    row.props.onValueChange(!row.props.value);
  });
  assert.deepEqual(labels(), ['Preview Home', 'Preview Recents', 'Preview Library', 'Preview Podcasts']);
  assert.deepEqual(cells(), ['Shuffle', 'Favorites', 'Recently added', 'Most played']);
  assert.equal(toggle(0, 'Artists').props.disabled, true);
  await act(async () => { tabs()[2].props.onPress(); });
  assert.deepEqual(cells(), ['Playlists', 'Albums']);
  await act(async () => { tabs()[3].props.onPress(); });
  assert.deepEqual(cells(), ['Continue listening', 'Unplayed', 'Downloaded', 'Podcast smart lists', 'Subscribed podcasts']);
  assert.deepEqual(h.writes, []);
  await flip(0, 'Podcasts');
  assert.equal(tabs()[0].props.accessibilityState.selected, true);
  await flip(0, 'Artists');
  assert.equal(tabs()[3].props.accessibilityState.selected, true);
  await act(async () => { h.nodes('List')[0].props.onReorder({ from: 7, to: 0 }); });
  assert.deepEqual(labels(), ['Preview Artists', 'Preview Home', 'Preview Recents', 'Preview Library']);
  await act(async () => { h.nodes('List')[1].props.onReorder({ from: 3, to: 0 }); });
  assert.equal(tabs()[1].props.accessibilityState.selected, true);
  assert.deepEqual(cells(), ['Most played', 'Shuffle', 'Favorites', 'Recently added']);
  for (const label of cells()) await flip(1, label);
  assert.deepEqual(cells(), []);
  assert.ok(h.nodes('Text').some(node => node.props.children === 'No Home items selected'));
  assert.deepEqual(h.writes, ['tabs', 'tabs', 'tabs', 'home', 'home', 'home', 'home', 'home']);
  await h.unmount();
});

test('all three desktop widget samples switch theme locally. Only the actual add actions request pinning', async () => {
  const h = await mount('home-widgets');
  const previews = () => h.nodes('Gradient');
  assert.equal(previews().length, 3);
  assert.ok(previews().every(node => node.props.pointerEvents === 'none' && node.props.accessibilityLabel.startsWith('Sample content')));
  assert.match(previews()[0].props.accessibilityLabel, /Continue listening.*12 min remaining/s);
  assert.match(previews()[1].props.accessibilityLabel, /Last 30 days.*18.6 hours/);
  assert.match(previews()[2].props.accessibilityLabel, /Night ferry.*midnight/);
  const colors = () => previews().map(node => node.findAll(child => String(child.type) === 'View')[0].props.style[1].backgroundColor);
  assert.deepEqual(colors(), Array(3).fill('#181818f2'));
  await act(async () => { h.nodes('Pressable')[0].props.onPress(); });
  assert.deepEqual(colors(), Array(3).fill('#fffffff2'));
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.pins, []);
  for (const action of h.nodes('Setting')) action.props.onPress();
  assert.deepEqual(h.pins, ['podcast', 'stats', 'lyrics']);
  assert.equal(h.messages.length, 1, 'the unsupported launcher fallback is preserved');
  await h.unmount();
});
