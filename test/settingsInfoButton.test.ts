import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const compiled = ts.transpileModule(readFileSync(new URL('../src/components/SettingsInfoButton.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness() {
  const exits: (() => void)[] = [];
  const viewport = { width: 400, height: 800 };
  const origin = [40, 80, 44, 44, 22];
  const colors = { text: '#fff', accent: '#30ddae' };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'react-native': { Modal: 'Modal', View: 'View', ScrollView: 'Scroll', Text: 'Text', StyleSheet: { create: (styles: unknown) => styles } },
    'react-native-safe-area-context': { useSafeAreaFrame: () => viewport, useSafeAreaInsets: () => ({ top: 40, bottom: 20, left: 0, right: 0 }) },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/MenuGlassCard': { MENU_GLASS_RADIUS: 28, MenuGlassCardFrame: 'Card', MenuGlassCardHeader: 'Header' },
    '@/components/MenuTriggerPressable': { MenuTriggerPressable: 'Button' },
    '@/components/glass/StaticGlassBackdropContext': { DynamicGlassBackdrop: 'Dynamic' },
    '@/hooks/useBottomSheetAnim': { useBottomSheetAnim: (open: boolean, close: () => void) => ({
      dismiss: () => exits.push(close), motion: { open, sourceRect: origin },
    }) },
    '@/i18n': { useT: () => (s: string) => s === 'Description' ? '说明' : s },
    '@/theme': { useTheme: () => colors },
  };
  const exports: Record<string, any> = {};
  runInNewContext(compiled, { exports, require(id: string) { assert.ok(Object.hasOwn(dependencies, id), id); return dependencies[id]; } });
  return { Button: exports.SettingsInfoButton, origin, viewport, colors, exits };
}

test('settings help mounts only on press, isolates taps and closes after the menu animation', async () => {
  const h = harness();
  let root!: ReactTestRenderer;
  const nodes = (name: string) => root.root.findAllByType(name as any);
  const props = (name: string) => nodes(name)[0].props;
  const message = '长说明。'.repeat(200);
  try {
    await act(async () => { root = create(React.createElement(h.Button, { title: '播放', message })); });
    assert.equal(nodes('Modal').length, 0);
    assert.equal(props('Icon').color, h.colors.accent);
    assert.equal(props('Icon').size, 18);
    assert.equal(props('Button').accessibilityLabel, '播放, 说明');
    for (const [component, action] of [['Card', 'onClose'], ['Header', 'onClose'], ['Modal', 'onRequestClose'], ['Scroll', 'onAccessibilityEscape']]) {
      let stopped = 0;
      const event = { stopPropagation: () => { stopped++; } };
      await act(async () => { props('Button').onPressIn(event); props('Button').onPress(event); });
      assert.equal(stopped, 2);
      assert.equal(props('Button').accessibilityState.expanded, true);
      assert.equal(props('Card').menuDragEnabled, false);
      const text = nodes('Scroll')[0].findByType('Text' as any);
      assert.equal(text.props.children, message);
      assert.equal(text.props.numberOfLines, undefined);
      const anchor = props('Card').cardStyle[0];
      if (h.viewport.height === 300) assert.equal(anchor, undefined);
      else if (h.origin[1] === 80) assert.equal(anchor.top, 124);
      else assert.equal(anchor.bottom, 100);
      await act(async () => { props(component)[action](); });
      assert.equal(nodes('Modal').length, 1);
      await act(async () => h.exits.shift()!());
      assert.equal(nodes('Modal').length, 0);
      assert.equal(props('Button').accessibilityState.expanded, false);
      if (h.origin[1] === 700) { h.viewport.height = 300; h.origin[1] = 130; }
      else h.origin[1] = 700;
    }
    await act(async () => root.update(React.createElement(h.Button, { title: '播放', message: '  ' })));
    assert.equal(root.toJSON(), null);
  } finally { await act(async () => root?.unmount()); }
});
