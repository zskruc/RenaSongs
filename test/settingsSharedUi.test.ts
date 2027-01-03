import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { GLASS_SWITCH_SIZE } from '../src/lib/glassSwitchSize';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
function flatten(style: any): any {
  return Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean).map(flatten)) : style ?? {};
}

function harness() {
  let version = 0;
  const exits: (() => void)[] = [];
  let timerId = 0;
  const timers = new Map<number, () => void>();
  const listeners = new Set<() => void>();
  const palette = { background: '#141619', surface: '#1e2026', surfaceHighlight: '#2a2c33', border: '#2b2d34',
    text: '#ffffff', textSecondary: '#a0a3ab', textMuted: '#72757d', accent: '#1db954', control: '#2b2d34', knob: '#ffffff', danger: '#e03131' };
  const useTheme = () => {
    React.useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => version);
    return palette;
  };
  const passthrough = ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  const dependencies: Record<string, any> = {
    react: React, 'react/jsx-runtime': JSX,
    'react-native': { Modal: ({ visible, children, ...props }: any) => visible ? React.createElement('Modal', props, children) : null,
      View: 'View', Text: 'Text', ScrollView: 'Scroll', Pressable: 'Pressable', StyleSheet: { hairlineWidth: 0.5, absoluteFill: { position: 'absolute' }, flatten } },
    'react-native-safe-area-context': { useSafeAreaFrame: () => ({ width: 400, height: 850 }), useSafeAreaInsets: () => ({ top: 28, bottom: 16 }) },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/glass': { GlassPressable: 'GlassButton', GlassSlider: 'GlassSlider', GlassSwitch: 'GlassSwitch', GlassTextInput: 'GlassInput',
      GlassBackdrop: () => { throw new Error('Settings rows must not sample their background separately'); },
      GlassSurface: () => { throw new Error('Settings panels must not allocate another glass renderer'); } },
    './SettingAnchor': { SettingAnchor: passthrough, SettingsAnchorProvider: passthrough },
    'expo-router': { useRoute: () => ({ name: 'settings/index' }) },
    '@/lib/glassSwitchSize': { GLASS_SWITCH_SIZE },
    './SettingsInfoButton': { SettingsInfoButton: 'InfoButton' },
    './BackChevron': { BackChevron: 'Back' },
    './MenuGlassCard': { MenuMorphSurface: 'GlassMenu', menuGlassScrimColor: () => '#00000044' },
    './MenuMorphItem': { MenuMorphItem: 'Pressable' },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' } },
    '@/lib/menuOrigin': { captureMenuTouchStart() {}, captureMenuTouchMove() {} },
    './useBottomSheetAnim': { useBottomSheetAnim: (open: boolean, _close: unknown, _kind: string, sessionId: number) => ({
      dismiss: (after: () => void) => exits.push(after), motion: { open, sessionId, ready: true },
      onModalShow() {}, onSheetLayout() {}, backdropStyle: {},
    }) },
    './glass/StaticGlassBackdropContext': { DynamicGlassBackdrop: passthrough, StaticGlassBackdropProvider: 'StaticSource' },
    './SettingsScrollPaddingContext': { SettingsScrollPaddingContext: React.createContext(0) },
    '@/hooks/useAccent': { useAccent: () => useTheme().accent },
    '@/hooks/useScreenBottomPadding': { useScreenBottomPadding: () => 160 }, '@/hooks/useScreenSize': { CONTENT_MAX_WIDTH: 720 },
    '@/theme': { colors: palette, themeMode: () => version ? 'light' : 'dark', useTheme, useThemeMode: () => { useTheme(); return version ? 'light' : 'dark'; },
      spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 }, radius: { sm: 6, lg: 16, pill: 999 },
      fontSize: { xs: 12, sm: 14, md: 16, lg: 20, xl: 24 }, tracking: { heading: -0.1, title: -0.3 }, SCREEN_BOTTOM_PADDING: 160,
      themed: (factory: (colors: typeof palette) => any) => new Proxy({}, { get: (_, key) => factory(palette)[key] }) },
  };
  function load(file: string) {
    const exports: Record<string, any> = {};
    runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, { exports,
      setTimeout: (callback: () => void) => { const id = ++timerId; timers.set(id, callback); return id; },
      clearTimeout: (id: number) => timers.delete(id),
      require(name: string) { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; },
    });
    return exports;
  }
  dependencies['@/hooks/usePopupMorphPresence'] = load('hooks/usePopupMorphPresence.ts');
  return { UI: load('components/SettingsUI.tsx'), palette, exits, timers,
    finish() { for (const done of exits.splice(0)) done(); },
    light() { Object.assign(palette, { surface: '#f2f3f5', text: '#111111', textSecondary: '#555555' }); version++; listeners.forEach((listener) => listener()); },
    createNodeMock: () => ({ measureInWindow: (done: (...values: number[]) => void) => done(16, 90, 368, 60) }),
  };
}

test('grouped settings keep one flat panel and aligned row boundaries, including fragments and conditional rows', async () => {
  const { UI } = harness(); let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(React.createElement(UI.SettingsGroup, { title: 'Sound', description: 'Playback processing' },
      React.createElement(React.Fragment, null, false, React.createElement(UI.SettingRow, { label: 'Equalizer', onPress() {} }),
        React.createElement(UI.SwitchList, { options: [{ label: 'Replay gain', value: false, onChange() {} }, { label: 'Crossfade', value: false, onChange() {} }] })))); });
    const views = root.root.findAllByType('View' as any);
    assert.equal(views.filter((view) => flatten(view.props.style).backgroundColor === '#1e2026').length, 1);
    assert.equal(views.filter((view) => flatten(view.props.style).height === 0.5).length, 2, 'one divider per actual boundary');
    const rows = root.root.findAllByType('Pressable' as any);
    const styles = rows.map((row) => flatten(row.props.style({ pressed: false })));
    for (const style of styles) {
      assert.equal(style.minHeight, 60);
      assert.equal(style.paddingHorizontal, 16);
      assert.equal(style.marginLeft, undefined, 'separators never shift the label');
      assert.equal(style.height, undefined, 'large text can grow instead of clipping');
    }
    assert.equal(styles[1].minHeight, GLASS_SWITCH_SIZE.touchHeight + styles[1].paddingVertical * 2);
    assert.equal(root.root.findAllByType('Text' as any).find((node) => node.props.children === 'Sound')?.props.accessibilityRole, 'header');
  } finally { await act(async () => root?.unmount()); }
});

test('disabled destinations remain readable and inaccessible actions remain disabled; full-row switch still toggles', async () => {
  const { UI } = harness(); let root!: ReactTestRenderer; const changes: boolean[] = [];
  try {
    await act(async () => { root = create(React.createElement(UI.SettingsGroup, null,
      React.createElement(UI.SettingRow, { label: 'Server', description: 'Unavailable while offline', disabled: true, onPress() {} }),
      React.createElement(UI.SwitchList, { options: [{ label: 'Normalize', value: false, onChange: (value: boolean) => changes.push(value) }] }))); });
    const rows = root.root.findAllByType('Pressable' as any);
    assert.equal(rows[0].props.disabled, true);
    assert.deepEqual(plain(rows[0].props.accessibilityState), { disabled: true });
    assert.equal(rows[0].props.accessibilityHint, 'Unavailable while offline');
    await act(async () => rows[1].props.onPress());
    assert.deepEqual(changes, [true]);
    assert.equal(root.root.findByType('GlassSwitch' as any).props.importantForAccessibility, 'no-hide-descendants');
  } finally { await act(async () => root?.unmount()); }
});

test('the settings screen uses one compact panel with right-aligned values and room for switches', async () => {
  const { UI, palette } = harness();
  let root!: ReactTestRenderer;
  try {
    await act(async () => {
      root = create(React.createElement(UI.SettingsPage, { title: 'Playback' },
        React.createElement(UI.SettingsGroup, null,
          React.createElement(UI.SettingRow, { label: 'Quality', description: 'Choose how music is streamed.', right: 'Original', onPress() {} }),
          React.createElement(UI.SwitchList, { options: [{ label: 'Normalize', value: true, onChange() {} }] }),
        )));
    });
    const views = root.root.findAllByType('View' as any);
    const panels = views.filter((view) => flatten(view.props.style).backgroundColor === palette.surface);
    assert.equal(panels.length, 1);
    assert.equal(flatten(panels[0].props.style).borderRadius, 22);
    assert.equal(views.filter((view) => flatten(view.props.style).height === 0.5).length, 1);
    const rows = root.root.findAllByType('Pressable' as any);
    for (const row of rows) {
      const style = flatten(row.props.style({ pressed: false }));
      assert.equal(style.minHeight, GLASS_SWITCH_SIZE.touchHeight + 8);
      assert.equal(style.paddingHorizontal, 16);
      assert.equal(style.height, undefined);
    }
    assert.equal(rows[0].props.accessibilityValue.text, 'Original');
    const text = (content: string) => root.root.findAllByType('Text' as any).find((node) => node.props.children === content);
    const title = flatten(text('Quality')?.props.style);
    const description = flatten(text('Choose how music is streamed.')?.props.style);
    const value = flatten(text('Original')?.props.style);
    assert.equal(title.color, palette.text);
    assert.equal(title.fontWeight, '400');
    assert.ok(title.fontSize > description.fontSize);
    assert.equal(description.color, palette.textSecondary);
    assert.equal(text('Choose how music is streamed.')?.props.numberOfLines, undefined);
    assert.ok(title.fontSize > value.fontSize && value.fontSize > description.fontSize);
    assert.equal(value.textAlign, 'right');
    assert.equal(root.root.findByType('GlassSwitch' as any).props.value, true);
  } finally { await act(async () => root?.unmount()); }
});

test('theme changes update panel and label together without changing glass controls or their saved values', async () => {
  const h = harness(), { UI } = h; let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(React.createElement(UI.SettingsGroup, { title: 'Appearance' },
      React.createElement(UI.SettingRow, { label: 'Colors', right: 'Automatic' }),
      React.createElement(UI.SwitchList, { options: [{ label: 'Glass', value: true, onChange() {} }] }))); });
    await act(async () => h.light());
    assert.equal(root.root.findAllByType('View' as any).filter((view) => flatten(view.props.style).backgroundColor === '#f2f3f5').length, 1);
    const label = root.root.findAllByType('Text' as any).find((node) => node.props.children === 'Colors')!;
    assert.equal(flatten(label.props.style).color, '#111111');
    assert.equal(root.root.findByType('GlassSwitch' as any).props.value, true);
  } finally { await act(async () => root?.unmount()); }
});

test('selectors still open their anchored glass menu and apply only the selected value', async () => {
  const h = harness(), { UI } = h; let root!: ReactTestRenderer; const changes: unknown[] = [];
  try {
    await act(async () => { root = create(React.createElement(UI.SelectList, { label: 'Theme', value: 'system',
      options: [{ value: 'system', label: 'Automatic' }, { value: 'dark', label: 'Dark' }], onChange: (value: unknown) => changes.push(value) }), { createNodeMock: h.createNodeMock }); });
    await act(async () => root.root.findByType('Pressable' as any).props.onPress());
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 1);
    const dark = root.root.findAllByType('Pressable' as any).find((node) => node.findAllByType('Text' as any).some((text) => text.props.children === 'Dark'))!;
    await act(async () => dark.props.onPress());
    assert.deepEqual(changes, ['dark'], 'a setting applies on the tap while its popup is still closing');
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 1);
    await act(async () => h.finish());
    assert.deepEqual(changes, ['dark']);
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 0);
  } finally { await act(async () => root?.unmount()); }
});

test('slider drag previews without saving every frame and text input preserves its commit boundary', async () => {
  const { UI } = harness(); let root!: ReactTestRenderer; const sliderChanges: number[] = [], edits: string[] = [], commits: string[] = [];
  try {
    await act(async () => { root = create(React.createElement(UI.SettingsGroup, null,
      React.createElement(UI.SliderRow, { label: 'Crossfade', value: 3, max: 10, formatValue: (value: number) => `${value}s`, onChange: (value: number) => sliderChanges.push(value) }),
      React.createElement(UI.TextRow, { label: 'Home title', value: 'Music', maxLength: 40, onChange: (value: string) => edits.push(value), onEndEditing: (value: string) => commits.push(value) }))); });
    await act(async () => root.root.findByType('GlassSlider' as any).props.onValueChange(5));
    assert.deepEqual(sliderChanges, []);
    assert.ok(root.root.findAllByType('Text' as any).some((node) => node.props.children === '5s'));
    await act(async () => root.root.findByType('GlassSlider' as any).props.onSlidingComplete(5));
    assert.deepEqual(sliderChanges, [5]);
    const input = root.root.findByType('GlassInput' as any);
    await act(async () => input.props.onChangeText('我的音乐'));
    assert.deepEqual(edits, ['我的音乐']); assert.deepEqual(commits, []);
    await act(async () => input.props.onEndEditing({ nativeEvent: { text: '我的音乐' } }));
    assert.deepEqual(commits, ['我的音乐']);
  } finally { await act(async () => root?.unmount()); }
});


test('anchored selector waits for natural height, keeps its target during exit and ignores repeated selections', async () => {
  const h = harness(); let root!: ReactTestRenderer; const changes: string[] = [];
  try {
    await act(async () => { root = create(React.createElement(h.UI.SelectList, { label: 'Theme', value: 'system',
      options: [{ value: 'system', label: 'Automatic' }, { value: 'dark', label: 'Dark' }], onChange: (value: string) => changes.push(value) }), { createNodeMock: h.createNodeMock }); });
    await act(async () => root.root.findByType('Pressable' as any).props.onPress());
    assert.equal(root.root.findByType('GlassMenu' as any).props.motion.ready, false);
    await act(async () => root.root.findByType('Scroll' as any).props.onContentSizeChange(180, 100));
    assert.equal(root.root.findByType('GlassMenu' as any).props.motion.ready, true);
    const option = root.root.findAllByType('Pressable' as any).find((node) => node.findAllByType('Text' as any).some((text) => text.props.children === 'Dark'))!;
    await act(async () => { option.props.onPress(); option.props.onPress(); root.root.findByType('Modal' as any).props.onRequestClose(); });
    assert.equal(h.exits.length, 1);
    assert.deepEqual(changes, ['dark']);
    assert.equal(flatten(root.root.findByType('GlassMenu' as any).props.style).top, 146);
    await act(async () => h.finish());
    assert.deepEqual(changes, ['dark']);
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 0);
  } finally { await act(async () => root?.unmount()); }
});

test('closing a fine-tune pad stops the hold timer immediately and commits once while its exit remains mounted', async () => {
  const h = harness(); let root!: ReactTestRenderer; const changes: number[] = [];
  try {
    await act(async () => { root = create(React.createElement(h.UI.SliderRow, { label: 'Gain', value: 3, max: 10,
      step: 1, fineTune: { step: 1, doneLabel: 'Done' }, formatValue: (value: number) => `${value}`, onChange: (value: number) => changes.push(value) })); });
    await act(async () => root.root.findByType('Pressable' as any).props.onPress());
    const up = root.root.findAllByType('GlassButton' as any).find((node) => typeof node.props.onPressIn === 'function')!;
    await act(async () => up.props.onPressIn());
    assert.equal(h.timers.size, 1);
    assert.equal(changes.length, 0);
    await act(async () => root.root.findByType('Modal' as any).props.onRequestClose());
    assert.deepEqual(changes, [4]);
    assert.equal(h.timers.size, 0);
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 1);
    await act(async () => up.props.onPressOut());
    assert.deepEqual(changes, [4]);
    await act(async () => h.finish());
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 0);
    // A slider change while the pad is closed must start the next draft
    // from the saved value and leave the old repeat handler inactive.
    await act(async () => root.update(React.createElement(h.UI.SliderRow, { label: 'Gain', value: 7, max: 10,
      step: 1, fineTune: { step: 1, doneLabel: 'Done' }, formatValue: (value: number) => String(value), onChange: (value: number) => changes.push(value) })));
    await act(async () => root.root.findByType('Pressable' as any).props.onPress());
    const nextUp = root.root.findAllByType('GlassButton' as any).find((node) => typeof node.props.onPressIn === 'function')!;
    await act(async () => nextUp.props.onPressIn());
    await act(async () => nextUp.props.onPressOut());
    assert.deepEqual(changes, [4, 8]);
    assert.equal(h.timers.size, 0);
  } finally { await act(async () => root?.unmount()); }
});

test('a real selector updates its displayed value immediately and rejects old option handlers after reopening', async () => {
  const h = harness(); let root!: ReactTestRenderer; const changes: string[] = [];
  function Screen() {
    const [value, setValue] = React.useState('system');
    return React.createElement(h.UI.SelectList, { label: 'Theme', value,
      options: [{ value: 'system', label: 'Automatic' }, { value: 'dark', label: 'Dark' }],
      onChange: (next: string) => { changes.push(next); setValue(next); } });
  }
  const option = (label: string) => root.root.findAllByType('Pressable' as any).find((node) =>
    node.props.accessibilityRole !== 'button' && node.findAllByType('Text' as any).some((text) => text.props.children === label))!;
  const open = () => root.root.findAllByType('Pressable' as any).find((node) => node.props.accessibilityRole === 'button')!.props.onPress();
  try {
    await act(async () => { root = create(React.createElement(Screen), { createNodeMock: h.createNodeMock }); });
    await act(async () => open());
    const oldAutomatic = option('Automatic').props.onPress;
    await act(async () => option('Dark').props.onPress());
    assert.deepEqual(changes, ['dark']);
    assert.ok(root.root.findAllByType('Text' as any).filter((node) => node.props.children === 'Dark').length >= 2,
      'the selected value and popup both reflect the setting before native exit completes');
    assert.equal(typeof root.root.findByType('Modal' as any).props.onRequestClose, 'function');
    await act(async () => h.finish());
    await act(async () => open());
    await act(async () => oldAutomatic());
    assert.deepEqual(changes, ['dark']);
    assert.equal(h.exits.length, 0);
    assert.equal(root.root.findAllByType('GlassMenu' as any).length, 1);
    await act(async () => root.root.findByType('Modal' as any).props.onRequestClose());
    await act(async () => h.finish());
    assert.deepEqual(changes, ['dark'], 'cancel only closes the reopened menu');
  } finally { await act(async () => root?.unmount()); }
});

test('changed options and disabled state cannot be selected through retained press callbacks', async () => {
  const h = harness(); let root!: ReactTestRenderer; const changes: string[] = [];
  const props = { label: 'Theme', value: 'system', options: [{ value: 'system', label: 'Automatic' }, { value: 'dark', label: 'Dark' }],
    onChange: (value: string) => changes.push(value) };
  try {
    await act(async () => { root = create(React.createElement(h.UI.SelectList, props), { createNodeMock: h.createNodeMock }); });
    await act(async () => root.root.findByType('Pressable' as any).props.onPress());
    const oldDark = root.root.findAllByType('Pressable' as any).find((node) =>
      node.findAllByType('Text' as any).some((text) => text.props.children === 'Dark'))!.props.onPress;
    await act(async () => root.update(React.createElement(h.UI.SelectList, { ...props, options: props.options.slice(0, 1) })));
    await act(async () => oldDark());
    await act(async () => root.update(React.createElement(h.UI.SelectList, { ...props, disabled: true })));
    await act(async () => oldDark());
    assert.deepEqual(changes, []);
    assert.equal(h.exits.length, 0);
    const scrim = root.root.findByType('AnimatedView' as any);
    assert.equal(scrim.props.nativeID, 'resonus-menu-scrim');
    assert.equal(flatten(scrim.props.style).backgroundColor, '#00000044');
  } finally { await act(async () => root?.unmount()); }
});

test('settings navigation uses one tint, aligns inset rules and renders help outside the switch target', async () => {
  const h = harness(), { UI } = h;
  let root!: ReactTestRenderer;
  const toggles: boolean[] = [];
  try {
    await act(async () => {
      root = create(React.createElement(UI.SettingsPage, { title: 'Settings' },
        React.createElement(UI.SettingsGroup, { title: 'Playback', description: 'Applies to this device' },
          React.createElement(UI.SettingRow, { icon: 'options-outline', label: 'Equalizer', chevron: true }),
          React.createElement(UI.SettingRow, { icon: 'tv-outline', label: 'Player' }),
          React.createElement(UI.SwitchList, { options: [{ label: 'Spectrum', value: false, help: 'Shows frequency bars.',
            onChange: (next: boolean) => toggles.push(next) }] }))));
    });
    const icons = root.root.findAllByType('Icon' as any).filter((node) => node.props.name.endsWith('-outline'));
    assert.equal(icons.length, 2);
    for (const icon of icons) {
      assert.equal(icon.props.color, h.palette.accent);
      assert.equal(flatten(icon.parent!.props.style).width, 24);
    }
    const rules = root.root.findAllByType('View' as any).map((node) => flatten(node.props.style)).filter((style) => style.height === 0.5);
    assert.deepEqual(rules.map((rule) => rule.marginStart), [52, 16]);
    const action = root.root.findByType('Pressable' as any);
    assert.equal(action.findAllByType('InfoButton' as any).length, 0);
    assert.equal(root.root.findByType('InfoButton' as any).props.message, 'Shows frequency bars.');
    assert.equal(action.props.accessibilityHint, 'Shows frequency bars.');
    assert.equal(root.root.findAllByType('Text' as any).at(-1)?.props.children, 'Applies to this device');
    await act(async () => action.props.onPress());
    assert.deepEqual(toggles, [true]);
  } finally { await act(async () => root?.unmount()); }
});

test('virtual settings rows retain the rounded ends but use a rectangular middle', async () => {
  const { UI, palette } = harness();
  let root!: ReactTestRenderer;
  try {
    await act(async () => {
      root = create(React.createElement(UI.SettingsPage, { title: 'Rows' },
        ...[[true, false], [false, false], [false, true], [true, true]].map(([first, last], key) =>
          React.createElement(UI.SettingsListItem, { first, last, key }, 'Row'))));
    });
    const cells = root.root.findAllByType(UI.SettingsListItem)
      .map(cell => flatten(cell.findAllByType('View' as any)[0].props.style));
    assert.equal(cells.length, 4);
    assert.ok(cells.every(c => c.backgroundColor === palette.surface && c.overflow === 'hidden'));
    assert.equal(cells[0].borderRadius, 22);
    assert.equal(cells[0].borderBottomRightRadius, 0);
    assert.equal(Object.keys(cells[1]).some(key => key.endsWith('Radius')), false);
    assert.equal(cells[2].borderTopLeftRadius, 0);
    assert.equal(cells[2].borderRadius, 22);
    assert.equal(cells[3].borderRadius, 22);
    assert.equal(cells[3].borderTopRightRadius, undefined);
    assert.equal(cells[3].borderBottomRightRadius, undefined);
  } finally { await act(async () => root?.unmount()); }
});
