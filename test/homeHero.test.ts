import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as hero from '../src/lib/homeHero';

const items: hero.HomeHeroItem[] = [
  { key: 'fav', href: '/favorites', favorites: true, name: 'Favorites' },
  { key: 'a', href: '/album/a', name: '专辑'.repeat(100), subtitle: 'artist'.repeat(80), cover: 'cached:a' },
  { key: 'p', href: '/playlist/p', name: 'Playlist' },
];

test('home styles preserve legacy profiles and resolve automatic card effects by format and content', () => {
  for (const value of [undefined, null, 'future', 1, ['wall'], { style: 'medium' }]) {
    assert.equal(hero.homeHeroStyle(value), 'classic');
    assert.equal(hero.homeHeroBackdrop(value), 'automatic');
  }
  for (const name of ['classic', 'carousel', 'medium', 'large', 'wall']) assert.equal(hero.homeHeroStyle(name), name);
  for (const name of ['automatic', 'gradient', 'glow', 'flow']) assert.equal(hero.homeHeroBackdrop(name), name);
  assert.equal(hero.cardBackdrop('automatic', true, items[2]), 'gradient');
  assert.equal(hero.cardBackdrop('automatic', false, items[1]), 'gradient');
  assert.equal(hero.cardBackdrop('automatic', false, items[2]), 'flow');
  assert.equal(hero.cardBackdrop('glow', true, items[1]), 'glow');
});

test('narrow editor, tablet and short landscape cards fit. The tilted wall covers the corners even at the loop boundary', () => {
  for (const width of [119, 287, 361, 960, 2048]) {
    for (const short of [undefined, 390]) {
      for (const medium of [true, false]) {
        const { art, card, compact } = hero.heroCardSize(width, medium, short);
        assert.ok(art <= card && card <= width);
        assert.equal(compact, !!short && width >= 240);
      }
      const w = hero.heroWall(width, 8, short);
      const angle = w.tilt * Math.PI / 180;
      assert.ok(w.step * 4 - w.gap >= w.card * Math.sin(angle) + w.height * Math.cos(angle));
      assert.ok((w.columns - w.perRow) * w.step - w.gap >= w.card * Math.cos(angle) + w.height * Math.sin(angle));
      assert.ok(w.columns <= 22);
    }
  }
  assert.equal(hero.heroDistance(7, -1, 8), 0);
  assert.equal(hero.heroDistance(0, 7.5, 8), 0.5);
  assert.equal(hero.heroDistance(0, 48.25, 8), -0.25);
  assert.equal(hero.heroDistance(0, 5, 1), 0);
});

// Mount the actual component. Simulate one UI-thread reaction pass on each
// update so we can drive scrolling and focus without an active device.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const source = ts.transpileModule(readFileSync(new URL('../src/components/HomeHero.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness() {
  const routes: string[] = [];
  const device = { active: true, reduced: false, ticking: false, scroll: 0 };
  const frame = { setActive: (next: boolean) => { device.ticking = next; } };
  const pan: Record<string, any> = {};
  for (const action of ['enabled', 'activeOffsetX', 'failOffsetY', 'onStart', 'onUpdate', 'onEnd']) {
    pan[action] = (callback: unknown) => { pan[action + 'Callback'] = callback; return pan; };
  }
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX, '@/lib/homeHero': hero,
    'expo-router': { router: { push: (href: string) => routes.push(href) } },
    'expo-linear-gradient': { LinearGradient: 'Gradient' },
    'react-native': { Pressable: 'Pressable', View: 'View', Text: 'Text', Switch: 'Switch', StyleSheet: { create: (s: unknown) => s },
      FlatList: ({ data, renderItem, ...props }: any) => React.createElement('List', props,
        ...data.map((item: hero.HomeHeroItem, index: number) => renderItem({ item, index }))) },
    'react-native-gesture-handler': { Gesture: { Pan: () => pan }, GestureDetector: 'Detector' },
    'react-native-reanimated': { __esModule: true, default: { View: 'Animated' },
      useFrameCallback: () => frame, useReducedMotion: () => device.reduced,
      useSharedValue: (initial: number) => React.useState(() => {
        let value = initial;
        return { get: () => value, set: (v: number) => { value = v; } };
      })[0],
      useAnimatedStyle: (read: () => unknown) => read(), interpolate: () => 1, withTiming: (v: number) => v, cancelAnimation() {},
      useAnimatedReaction: (read: () => unknown, apply: (value: unknown) => void) => {
        const value = read();
        React.useEffect(() => { apply(value); }, [value, apply]);
      } },
    'react-native-worklets': { scheduleOnRN: (fn: (value: unknown) => void, value: unknown) => fn(value) },
    '@/components/Cover': { Cover: 'Cover' }, '@/components/FavoritesArt': { FavoritesArt: 'FavoritesArt' },
    '@/hooks/useDominantColor': { cachedArtworkAccent: () => null, toneOf: (hex: string) => hex },
    '@/hooks/useForegroundEffect': { useForegroundEffect: (cb: () => () => void) => {
      const active = device.active;
      React.useEffect(() => active ? cb() : undefined, [active, cb]);
    } },
    '@/hooks/useScreenSize': { useScreenSize: () => ({ short: false, height: 760 }) },
    '@/i18n': { useT: () => (key: string) => key },
    '@/theme': { spacing: { lg: 16, xl: 24 }, useTheme: () => ({ text: '#fff', textSecondary: '#ddd' }) },
  };
  const exported: Record<string, any> = {};
  let sample: (() => void) | undefined;
  runInNewContext(source, { exports: exported, setTimeout: (fn: () => void) => { sample = fn; return 1; }, clearTimeout: () => { sample = undefined; }, require(id: string) { assert.ok(Object.hasOwn(modules, id), id); return modules[id]; } });
  let tree: ReactTestRenderer;
  const nodes = (type: string) => tree.root.findAll(node => node.type === type);
  const render = async (style: string, preview = false, data = items, backdrop = 'automatic',
    cards?: hero.HomeHeroCards, onCardChange?: hero.HomeHeroCardChange) => act(async () => {
    const ui = React.createElement(exported.HomeHero, { items: data, style, preview, backdrop, cards, onCardChange, scrollY: { get: () => device.scroll } });
    if (tree) tree.update(ui); else tree = create(ui);
  });
  const measure = () => act(async () => { nodes('View')[0].props.onLayout({ nativeEvent: { layout: { width: 390, y: 216, height: 204 } } }); });
  return { nodes, routes, device, render, measure, pan, finishSample: () => sample?.(), unmount: () => act(async () => { tree.unmount(); }) };
}

test('all layouts open real item routes and render the same art in a gesture-free editor, with no empty shelf', async () => {
  const h = harness();
  await h.render('wall', false, []);
  assert.equal(h.nodes('View').length, 0);
  for (const style of ['carousel', 'medium', 'large', 'wall']) {
    await h.render(style);
    await h.measure();
    assert.ok(h.nodes('FavoritesArt').length);
    assert.ok(h.nodes('Cover').some(node => node.props.uri === 'cached:a'));
    assert.ok(h.nodes('Text').every(node => node.props.numberOfLines <= 2));
    for (const item of items) {
      const target = h.nodes('Pressable').find(node => node.props.accessible && node.props.accessibilityLabel.startsWith(item.name));
      assert.ok(target, style + ' ' + item.href);
      target.props.onPress();
      assert.equal(h.routes.at(-1), item.href);
    }
    if (style === 'carousel') {
      h.pan.onStartCallback();
      h.pan.onUpdateCallback({ translationX: 100 });
      h.pan.onEndCallback({ velocityX: 0 }, true);
      await h.render(style);
      assert.equal(h.nodes('Text')[0].props.children, items[2].name);
      h.nodes('Pressable').at(-1)!.props.onPress();
      assert.equal(h.routes.at(-1), items[2].href);
    }
    await h.render(style, true);
    assert.equal(h.nodes('View')[0].props.pointerEvents, 'none');
    assert.equal(h.nodes('Pressable').length, 0);
    if (style === 'wall') assert.equal(h.device.ticking, true);
    h.finishSample();
    assert.equal(h.device.ticking, false);
    if (style === 'carousel') assert.equal(h.pan.enabledCallback, false);
  }
  await h.unmount();
});

test('animation follows actual shelf position, route focus, motion preference and centered card', async () => {
  const h = harness();
  await h.render('wall');
  await h.measure();
  assert.equal(h.device.ticking, true);
  for (const [scroll, visible] of [[419, true], [420, false], [2000, false], [0, true]] as const) {
    h.device.scroll = scroll;
    await h.render('wall');
    assert.equal(h.device.ticking, visible);
  }
  h.device.active = false;
  await h.render('wall');
  assert.equal(h.device.ticking, false);
  h.device.active = true;
  h.device.reduced = true;
  await h.render('wall');
  assert.equal(h.device.ticking, false);
  h.device.reduced = false;
  await h.render('medium');
  assert.equal(h.device.ticking, false);
  await h.render('large');
  assert.equal(h.device.ticking, true);
  await act(async () => { h.nodes('List')[0].props.onScroll({ nativeEvent: { contentOffset: { x: 286 } } }); });
  assert.equal(h.device.ticking, false, 'centered album chooses a static gradient');
  await h.render('large', false, items, 'glow');
  assert.equal(h.device.ticking, true);
  await h.unmount();
  assert.equal(h.device.ticking, false);
});

test('editor selects actual media, previews per-card effects and titles, and never opens a route', async () => {
  const h = harness();
  let cards: hero.HomeHeroCards | undefined;
  const apply: hero.HomeHeroCardChange = (key, patch) => { cards = hero.updateHeroCards(cards, key, patch); };
  const button = (label: string) => h.nodes('Pressable').find(node => node.props.accessibilityLabel === label)!;
  const data = [items[1], items[0], items[2]];
  const preview = () => h.render('large', true, data, 'gradient', cards, apply);
  await preview();
  await h.measure();
  assert.equal(h.nodes('View')[0].props.pointerEvents, 'auto');
  assert.equal(h.device.ticking, false);
  assert.ok(button('Follow layout').props.accessibilityState.selected);
  await act(async () => { button('Next card').props.onPress(); });
  assert.equal(h.nodes('FavoritesArt').length, 1);
  button('Automatic').props.onPress();
  await preview();
  assert.equal(h.device.ticking, true);
  h.nodes('Switch')[0].props.onValueChange(false);
  await preview();
  assert.equal(h.nodes('Text').some(node => node.props.children === items[0].name), false);
  assert.deepEqual(cards, { '/favorites': { backdrop: 'automatic', hideTitle: true } });
  await h.render('medium', true, items, 'gradient', cards, apply);
  assert.equal(h.nodes('FavoritesArt').length, 1);
  assert.equal(h.device.ticking, false);
  button('Glow').props.onPress();
  await h.render('medium', true, items, 'gradient', cards, apply);
  assert.equal(h.device.ticking, true);
  assert.equal(h.nodes('Switch')[0].props.value, false);
  await h.render('medium', false, items, 'gradient', cards, apply);
  assert.equal(h.nodes('Switch').length, 0);
  assert.ok(h.nodes('Pressable').every(node => node.props.accessibilityRole === 'link'));
  assert.ok(h.nodes('Pressable').some(node => node.props.accessibilityLabel === items[0].name));
  assert.equal(h.nodes('Text').some(node => node.props.children === items[0].name), false);
  assert.ok(h.nodes('Text').some(node => node.props.children === items[1].name));
  await preview();
  button('Follow layout').props.onPress();
  h.nodes('Switch')[0].props.onValueChange(true);
  assert.equal(cards, undefined);
  for (const style of ['wall', 'carousel']) {
    await h.render(style, true, items, 'gradient', cards, apply);
    assert.equal(h.nodes('View')[0].props.pointerEvents, 'none');
    assert.equal(h.nodes('Pressable').length, 0);
    assert.equal(h.nodes('Switch').length, 0);
  }
  assert.equal(h.routes.length, 0);
  await h.unmount();
});
