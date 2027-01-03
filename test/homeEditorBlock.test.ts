import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import type { HomeLayout, HomeLayoutSectionKey, ShelfPreference } from '../src/lib/discoveryPreferences';
import * as home from '../src/lib/homeEditor';
import * as limits from '../src/lib/homeShelfLimits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const code = ts.transpileModule(readFileSync(new URL('../src/components/HomeEditorBlock.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

async function mount(key: HomeLayoutSectionKey | 'fixed', initial?: ShelfPreference, width = 390) {
  const colors = { accent: '#338877', surface: '#111111', text: '#ffffff' };
  const modules: Record<string, unknown> = {
    'react/jsx-runtime': JSX,
    'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', useWindowDimensions: () => ({ width, fontScale: 1 }) },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/lib/homeEditor': home, '@/lib/homeShelfLimits': limits,
    '@/i18n': { useT: () => (text: string, vars: Record<string, string> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, name: string) => vars[name]) },
    '@/theme': { colors, useTheme: () => colors, themed: (factory: (palette: typeof colors) => unknown) => factory(colors) },
  };
  const exported = {} as typeof import('../src/components/HomeEditorBlock');
  runInNewContext(code, { exports: exported, require(id: string) { assert.ok(Object.hasOwn(modules, id), id); return modules[id]; } });
  let tree!: ReactTestRenderer;
  let preference = initial;
  let enabled = true;
  let artistCards: HomeLayout['artistCards'] = 'circles';
  const events = { arrange: 0, edit: 0 };
  const onEdit = () => { events.edit++; };
  function draw() {
    const shared = {
      children: React.createElement('Preview'),
      onToggle: (value: boolean) => { enabled = value; tree.update(draw()); },
    };
    if (key === 'fixed') return React.createElement(exported.HomeEditorFrame, { title: 'Hero', visible: enabled, onEdit, ...shared });
    return React.createElement(exported.HomeEditorBlock, {
      section: { key, enabled }, preference, artistCards, ...shared, onPlaylists: onEdit,
      onArrange: () => { events.arrange++; },
      onPatch: (patch) => { preference = { ...(preference ?? home.defaultPreference(key)), ...patch }; tree.update(draw()); },
      onArtistCards: (value) => { artistCards = value; tree.update(draw()); },
    });
  }
  await act(async () => { tree = create(draw()); });
  const nodes = (name: string) => tree.root.findAll((node) => node.type === name);
  const button = (label: string) => nodes('Pressable').find((node) => node.props.accessibilityLabel === label);
  return {
    nodes, button, events, read: () => preference,
    value: (label: string) => button(label)?.props.accessibilityValue?.text,
    press: (label: string) => act(async () => {
      const target = button(label);
      assert.ok(target && !target.props.disabled, label);
      target.props.onPress();
    }),
    unmount: () => act(async () => { tree.unmount(); }),
  };
}

test('only the editor can interact with previews, and hiding a block unmounts it without losing access to its editor', async () => {
  for (const key of ['fixed', 'playlists'] as const) {
    const h = await mount(key);
    const fixed = key === 'fixed';
    const title = fixed ? 'Hero' : 'Playlists';
    const preview = h.nodes('Preview')[0].parent!;
    assert.equal(preview.props.pointerEvents, 'none');
    assert.equal(preview.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(preview.props.accessibilityElementsHidden, true);
    const holds = h.nodes('Pressable').filter((node) => node.props.onLongPress);
    if (fixed) assert.equal(holds.length, 0);
    else {
      const frame = holds.find((node) => node.props.accessible === false)!;
      assert.equal(frame.props.delayLongPress, 400);
      frame.props.onLongPress();
      await h.press('Reorder Playlists');
      assert.equal(h.events.arrange, 2);
    }
    await h.press('Hide ' + title);
    assert.equal(h.nodes('Preview').length, 0);
    assert.equal(h.button('Layout'), undefined);
    await h.press(fixed ? 'Edit Hero' : 'Home playlist groups');
    assert.equal(h.events.edit, 1);
    await h.press('Show ' + title);
    assert.equal(h.nodes('Preview').length, 1);
    await h.unmount();
  }
});

test('shelf capabilities match Home and steppers respect each real limit', async () => {
  for (const key of Object.keys(home.HOME_SECTION_LABEL) as HomeLayoutSectionKey[]) {
    const h = await mount(key);
    const fixed = ['dailyRecommendations', 'listeningStats', 'listeningNow'].includes(key);
    const songs = ['recentSongs', 'randomSongs', 'mostPlayedSongs'].includes(key);
    assert.equal(!!h.button('Layout'), !fixed && !songs, key);
    assert.equal(!!h.button('Cover size'), !fixed && !songs && key !== 'nextPodcastEpisode' && key !== 'savedQueues', key);
    assert.equal(!!h.button('Card width'), key === 'savedQueues', key);
    assert.equal(!!h.button('Rows per column'), songs, key);
    assert.equal(!!h.button('Decrease item count'), !fixed, key);
    if (!fixed) {
      const count = home.defaultPreference(key).limit;
      assert.equal(h.button('Increase item count')?.props.disabled, count === limits.maximumHomeShelfItems(key), key);
      await h.press('Decrease item count');
      assert.equal(h.read()?.limit, key === 'playlists' ? limits.maximumHomeShelfItems(key) : count - 1, key);
      if (songs) {
        await h.press('Rows per column');
        assert.equal(h.read()?.rows, 1);
      }
    }
    await h.unmount();
  }
});

test('cycle only distinct layouts, preserve row choice and expose the shared artist style only on cards', async () => {
  const h = await mount('randomArtists', { layout: 'compact', size: 'small', limit: 3 }, 320);
  assert.equal(h.button('Decrease item count')?.props.disabled, true);
  assert.equal(h.value('Layout'), 'Rows');
  assert.equal(h.button('Cover size'), undefined);
  assert.equal(h.button('Circular artwork'), undefined);
  await h.press('Layout');
  assert.equal(h.value('Layout'), 'Cards');
  await h.press('Portrait and album covers');
  assert.equal(h.button('Portrait and album covers')?.props.accessibilityState.selected, true);
  await h.press('Cover size');
  assert.equal(h.read()?.size, 'default');
  await h.press('Layout');
  assert.equal(h.value('Layout'), 'Grid');
  assert.equal(h.button('Layout')?.findAll((node) => String(node.type) === 'Text').length, 0);
  assert.equal(h.value('Rows per column'), '2 rows');
  await h.press('Rows per column');
  assert.equal(h.value('Rows per column'), '3 rows');
  await h.press('Layout');
  await h.press('Layout');
  await h.press('Layout');
  assert.equal(h.read()?.rows, 3);
  await h.unmount();
});
