import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { MenuRequestScope } from '@/lib/menuRequest';
import { MenuMorphSession } from '@/lib/menuMorph';
import { MenuItemRegistry } from '@/lib/menuItems';
import { MAX_PITCH_SEMITONES } from '@/lib/trackTuning';

type Element = { type: any; key?: string; props: Record<string, any> };
type Scope = { slots: any[]; cursor: number };
const jsx = (type: unknown, props: object, key?: string) => ({ type, props, key });
const pressEvent = () => ({ nativeEvent: { timestamp: 123, target: 42 }, stopPropagation() {} });

// Mount the real speed card, shared frame/header, SheetModal and animation
// hook. Native presses deliberately deliver an event, then exit completion is
// delivered asynchronously, which reproduced the release-only X-button crash.
function harness(kind: 'speed' | 'actions' | 'hook' | 'edges' = 'actions') {
  let current!: Scope;
  const scopes = new Map<string, Scope>(), effects: (() => void)[] = [];
  const endings: ((finished: boolean) => void)[] = [], rn: (() => void)[] = [];
  const calls = { controllers: 0, closed: 0, after: 0, selected: 0, defaultClose: 0, speed: 1,
    tuning: null as { rate: number; semitones: number } | null };
  const edgeArgs: unknown[][] = [];
  const openRef = { current: () => {} };
  const hook: { current?: any } = {};
  const nativeStates = new Map<string, { sessionId: number; open: boolean }>();
  let dirty = false;
  const changed = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((value, index) => value !== b[index]);
  const slot = <T,>(create: () => T): T => current.slots[current.cursor++] ??= create();
  const memo = (create: () => unknown, deps: unknown[]) => {
    const state = slot(() => ({ deps: undefined as unknown[] | undefined, value: undefined as unknown }));
    if (changed(state.deps, deps)) { state.deps = deps; state.value = create(); }
    return state.value;
  };
  const react = {
    memo: (component: unknown) => component, forwardRef: (component: unknown) => component,
    useState: (initial: unknown) => {
      const state = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      return [state.value, (next: unknown) => {
        const value = typeof next === 'function' ? next(state.value) : next;
        if (!Object.is(state.value, value)) { state.value = value; dirty = true; }
      }];
    },
    useRef: (value: unknown) => slot(() => ({ current: value })),
    createContext: (value: unknown) => {
      const context = { current: value, Provider: null as any };
      context.Provider = ({ value: next, children }: any) => { context.current = next; return children; };
      return context;
    },
    useContext: (context: { current: unknown }) => context.current,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useMemo: memo,
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useEffect: (create: () => unknown, deps: unknown[]) => {
      const state = slot(() => ({ deps: undefined as unknown[] | undefined, cleanup: undefined as any }));
      if (!changed(state.deps, deps)) return;
      effects.push(() => { state.cleanup?.(); state.deps = deps; state.cleanup = create(); });
    },
  };
  const reactWithLayout = { ...react, useLayoutEffect: react.useEffect };
  const pan: Record<string, any> = {};
  for (const name of ['enabled', 'activeOffsetY', 'failOffsetY', 'onUpdate', 'onEnd']) pan[name] = () => pan;
  const colors = { text: '#FFF', textSecondary: '#CCC', accent: '#0F0', onAccent: '#000', surfaceHighlight: '#333' };
  const imports: Record<string, any> = {
    react: reactWithLayout, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': { Modal: 'Modal', ScrollView: 'ScrollView', Pressable: 'Pressable', View: 'View', Text: 'Text',
      Platform: { OS: 'android' },
      Dimensions: { get: () => ({ width: 400, height: 800 }) }, useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
      StyleSheet: { absoluteFill: {}, create: (styles: object) => styles } },
    'react-native-gesture-handler': { Gesture: { Pan: () => pan }, GestureHandlerRootView: 'GestureRoot' },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView', createAnimatedComponent: (component: unknown) => component },
      useSharedValue: (value: unknown) => slot(() => ({ value })), useAnimatedStyle: (read: () => unknown) => ({ read }),
      cancelAnimation() {}, withSpring: (target: number) => target,
      withTiming: (target: number, _options: unknown, done?: (finished: boolean) => void) => { if (done) endings.push(done); return target; } },
    'react-native-worklets': { scheduleOnRN: (callback: (...args: any[]) => void, ...args: any[]) => {
      assert.equal(typeof callback, 'function', 'never schedule a native event as a callback'); rn.push(() => callback(...args));
    } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 20, left: 0 }) },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/glass': { GlassPressable: 'GlassPressable' }, '@/components/MenuGlassBackdrop': { MenuGlassBackdrop: 'Glass' },
    '@/components/SettingsUI': { SwitchList: 'SwitchList', SliderRow: 'SliderRow' },
    '@/components/MenuMorphItem': { MenuMorphItem: 'Pressable', MenuItemsContext: react.createContext(null) },
    '@/lib/menuItems': { MenuItemRegistry },
    '@/lib/menuRequest': { MenuRequestScope }, '@/i18n': { useT: () => (value: string) => value },
    '@/lib/menuMorph': { MenuMorphSession: class extends MenuMorphSession { constructor() { super(); calls.controllers++; } } },
    '@/lib/frameDiagnostics': { recordMenuFramePhase() {} },
    '@/lib/menuOrigin': { takeMenuOrigin: () => null, captureMenuTouchStart() {}, captureMenuTouchMove() {} },
    '../../modules/liquid-glass': { isMenuMorphAvailable: true, MenuMorphView: 'MenuMorph' },
    '@/theme': { useTheme: () => colors, useThemeMode: () => 'dark', themed: (make: (value: object) => unknown) => make(colors),
      spacing: { sm: 8 }, radius: { lg: 14 }, fontSize: { md: 16 } },
    '@/theme/motion': { SHEET_IN: { duration: 240 }, SHEET_OUT: { duration: 160 }, motion: { reduceMotion: { essential: 0 } } },
    '@/lib/spokenPlayback': { SPOKEN_PLAYBACK_SPEEDS: [] },
    '@/lib/trackTuning': { MAX_PITCH_SEMITONES },
    '@/store/equalizer': { useEqualizer: () => false },
    '@/store/jukebox': { useJukebox: (select: (state: object) => unknown) => select({ active: false }) },
    '@/store/settings': { useSettings: (select: (state: object) => unknown) => select({}) },
    '@/store/podcastPreferences': { usePodcastPreferences: (selector: (value: object) => unknown) => selector({ values: {} }) },
    '@/store/toast': { useToast: () => () => {} },
    '@/store/upnp': { useUpnp: (select: (state: object) => unknown) => select({ connected: false }) },
    '@/store/player': { PLAYBACK_SPEEDS: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2],
      currentSong: () => ({ id: 'song' }), spokenSettingsKey: () => undefined,
      canTuneCurrentTrack: () => true, currentTrackTuning: () => calls.tuning,
      usePlayerStore: (select: (value: object) => unknown) => select({
        speed: calls.speed, setSpeed: (value: number) => { calls.speed = value; },
        setTrackTuning: (id: string, value: Partial<NonNullable<typeof calls.tuning>> | null) => {
          assert.equal(id, 'song');
          calls.tuning = value ? { rate: calls.speed, semitones: 0, ...calls.tuning, ...value } : null;
        },
      }) },
  };
  function load(file: string) {
    const output = ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const api: Record<string, any> = {};
    runInNewContext(output, { exports: api, require(name: string) {
      assert.ok(Object.hasOwn(imports, name), `Unexpected sheet dependency ${name}`); return imports[name];
    } });
    return api;
  }
  const animation = load('hooks/useBottomSheetAnim.ts'); imports['@/hooks/useBottomSheetAnim'] = animation;
  const glass = load('components/MenuGlassCard.tsx'); imports['@/components/MenuGlassCard'] = glass;
  const modal = load('components/SheetModal.tsx'); imports['@/components/SheetModal'] = modal;
  const speed = load('components/SpeedSheet.tsx');
  function HookOnly() {
    hook.current = animation.useBottomSheetAnim(true, () => { calls.defaultClose++; }, 'card');
    return jsx('MenuMorph', hook.current.motion);
  }
  const edgeClose = (...args: unknown[]) => { edgeArgs.push(args); };
  const root = () => kind === 'edges' ? jsx(glass.MenuGlassCardFrame, { onClose: edgeClose,
    children: jsx(glass.MenuGlassCardHeader, { title: 'Edges', onClose: edgeClose }) })
    : kind === 'hook' ? jsx(HookOnly, {}) : kind === 'speed' ? jsx(speed.SpeedSheet, { openRef }) : jsx(modal.SheetModal, {
    openRef, presentation: 'card', onClosed: () => { calls.closed++; },
    children: (close: ((after?: unknown) => void) & { select: (action: () => void) => void }) => jsx('View', { children: [
      jsx(glass.MenuGlassCardHeader, { title: 'Test', onClose: close }),
      jsx('Pressable', { testID: 'direct-option', onPress: close }),
      jsx('Pressable', { testID: 'plain-option', onPress: () => close() }),
      jsx('Pressable', { testID: 'after-option', onPress: () => close(() => { calls.after++; }) }),
      jsx('Pressable', { testID: 'select-option', onPress: () => close.select(() => { calls.selected++; }) }),
    ] }),
  });
  // An imperative toolbar open only updates the modal. Recreate its parent
  // render prop explicitly when simulating changed playlist data.
  let actionOwner = kind === 'actions' ? root() : undefined;
  let tree: any;
  const render = () => {
    function visit(node: any, path: string): any {
      if (Array.isArray(node)) return node.map((child, index) => visit(child, `${path}.${child?.key ?? index}`));
      if (!node?.props) return node;
      if (typeof node.type === 'function') {
        const key = `${path}:${node.type.name}`;
        current = scopes.get(key) ?? { slots: [], cursor: 0 }; scopes.set(key, current); current.cursor = 0;
        return visit(node.type(node.props), `${key}.result`);
      }
      if (node.type === 'MenuMorph' && node.props.sessionId) {
        const previous = nativeStates.get(path);
        nativeStates.set(path, { sessionId: node.props.sessionId, open: node.props.open });
        if (previous && previous.sessionId === node.props.sessionId && previous.open && !node.props.open) {
          const { sessionId, onMotionComplete } = node.props;
          node.props.onMotionStart?.({ nativeEvent: { sessionId, open: false } });
          endings.push(() => onMotionComplete({ nativeEvent: { sessionId, open: false } }));
        }
      }
      return { ...node, props: { ...node.props, children: visit(node.props.children, `${path}.children`) } };
    }
    do { dirty = false; tree = visit(actionOwner ?? root(), 'root'); while (effects.length) effects.shift()!(); } while (dirty);
    return tree;
  };
  const find = (type: string, predicate: (props: any) => boolean = () => true): Element[] => {
    function visit(node: any): Element[] {
      if (Array.isArray(node)) return node.flatMap(visit);
      if (!node?.props) return [];
      return [...(node.type === type && predicate(node.props) ? [node] : []), ...visit(node.props.children)];
    }
    return visit(tree);
  };
  render(); if (kind !== 'hook' && kind !== 'edges') { openRef.current(); render(); }
  return { refreshOwner: () => { actionOwner = root(); render(); }, hasPendingRender: () => dirty, calls, hook, find, render, openRef, endings, edgeArgs,
    press(type: string, predicate?: (props: any) => boolean) { const item = find(type, predicate)[0]; assert.ok(item); item.props.onPress(pressEvent()); render(); },
    finish() { render(); for (const done of endings.splice(0)) done(true); while (rn.length) rn.shift()!(); render(); },
    visible: () => find('Modal')[0]?.props.visible,
  };
}

test('a motion-only commit keeps menu row handlers but fresh data and a new session replace them', () => {
  const h = harness();
  const button = () => h.find('Pressable', (props) => props.testID === 'after-option')[0].props.onPress;
  const original = button();
  h.render();
  assert.equal(button(), original);
  h.refreshOwner();
  const updated = button();
  assert.notEqual(updated, original);
  h.press('Pressable', (props) => props.testID === 'plain-option');
  assert.equal(button(), updated, 'keep rendered rows during shrink and rebound');
  h.finish();
  assert.equal(h.find('Pressable', (props) => props.testID === 'after-option').length, 0);
  h.openRef.current(); h.render();
  assert.notEqual(button(), updated);
  updated(); h.finish();
  assert.equal(h.calls.after, 0, 'callbacks from a previous session must stay inert');
  assert.equal(h.visible(), true);
});

test('a controlled sheet and a standalone card each allocate just one motion controller', () => {
  for (const kind of ['actions', 'speed', 'edges'] as const) {
    const h = harness(kind);
    assert.equal(h.calls.controllers, 1);
    const resize = (width: number, height: number) =>
      h.find('GestureRoot')[0].props.onLayout({ nativeEvent: { layout: { width, height } } });
    resize(400, 800);
    assert.equal(h.hasPendingRender(), false, 'initial full-size layout must not trigger a second render');
    resize(400, 460);
    assert.equal(h.hasPendingRender(), true, 'keyboard resize must still update layout');
    h.render();
    resize(400, 460);
    assert.equal(h.hasPendingRender(), false);
    resize(400, 800);
    assert.equal(h.hasPendingRender(), true, 'restore full height after the keyboard closes');
    h.render();
    assert.equal(h.calls.controllers, 1);
  }
});

test('the actual SpeedSheet X accepts a native press event and closes without executing it', () => {
  const h = harness('speed'); assert.equal(h.visible(), true);
  assert.doesNotThrow(() => h.press('GlassPressable', (props) => props.accessibilityLabel === 'Close'));
  assert.doesNotThrow(() => h.finish()); assert.equal(h.visible(), false);
});

test('the real shared X and backdrop discard native arguments before calling the public close callback', () => {
  for (const type of ['GlassPressable', 'Pressable']) {
    const h = harness('edges');
    h.press(type, (props) => props.accessibilityLabel === 'Close');
    assert.deepEqual(h.edgeArgs, [], 'native exit must finish before notifying the owner');
    h.finish();
    assert.deepEqual(h.edgeArgs, [[]]);
  }
});

test('shared sheets close from backdrop, system Back, direct onPress and options without a callback', () => {
  for (const source of ['backdrop', 'back', 'direct-option', 'plain-option']) {
    const h = harness();
    if (source === 'back') h.find('Modal')[0].props.onRequestClose(pressEvent());
    else h.press('Pressable', (props) => source === 'backdrop' ? props.accessibilityLabel === 'Close' : props.testID === source);
    assert.equal(h.calls.closed, 0, 'keep the surface mounted until exit completes');
    assert.doesNotThrow(() => h.finish());
    assert.equal(h.calls.closed, 1, source); assert.equal(h.calls.after, 0, source); assert.equal(h.visible(), false);
  }
});

test('a valid after action runs once after exit, even with another close press during dismissal', () => {
  const h = harness(); h.press('Pressable', (props) => props.testID === 'after-option');
  h.press('GlassPressable', (props) => props.accessibilityLabel === 'Close');
  assert.equal(h.endings.length, 1);
  assert.equal(h.calls.after, 0); h.finish();
  assert.equal(h.calls.closed, 1); assert.equal(h.calls.after, 1); h.finish(); assert.equal(h.calls.after, 1);
});

test('an old exit completion cannot close a newly opened sheet or run its old action', () => {
  const h = harness(); h.press('Pressable', (props) => props.testID === 'after-option');
  h.openRef.current(); h.render(); h.finish();
  assert.equal(h.visible(), true); assert.equal(h.calls.closed, 0); assert.equal(h.calls.after, 0);
});

test('the common animation hook ignores event objects and uses its explicit default close', () => {
  for (const value of [undefined, pressEvent(), null, 'not-a-function']) {
    const h = harness('hook'); h.hook.current.dismiss(value); h.hook.current.dismiss(value); h.render();
    assert.equal(h.endings.length, 1); assert.doesNotThrow(() => h.finish()); assert.equal(h.calls.defaultClose, 1);
  }
});

test('changing actual playback speed retains the card until an explicit close', () => {
  const h = harness('speed'); h.press('Pressable', (props) => props.children?.props.children === '1.5×'); h.render();
  assert.equal(h.calls.speed, 1.5); assert.equal(h.visible(), true); assert.equal(h.endings.length, 0);
  h.press('GlassPressable', (props) => props.accessibilityLabel === 'Close'); h.finish(); assert.equal(h.visible(), false);
});

test('only-this-song directs rate and pitch changes to the current track while leaving the common speed alone', () => {
  const h = harness('speed');
  const temporary = () => h.find('SwitchList')[0].props.options[0];
  temporary().onChange(true); h.render();
  h.press('Pressable', (props) => props.children?.props.children === '0.75×'); h.render();
  h.find('SliderRow')[0].props.onChange(4); h.render();
  assert.deepEqual(h.calls.tuning, { rate: 0.75, semitones: 4 });
  assert.equal(h.calls.speed, 1);
  assert.equal(h.visible(), true);
  temporary().onChange(false); h.render();
  assert.equal(h.calls.tuning, null);
  assert.equal(h.find('SliderRow').length, 0);
});

test('SheetModal applies safe selections immediately once while retaining its native window for exit', () => {
  const h = harness();
  h.press('Pressable', (props) => props.testID === 'select-option');
  h.press('Pressable', (props) => props.testID === 'select-option');
  assert.equal(h.calls.selected, 1);
  assert.equal(h.calls.closed, 0);
  assert.equal(h.visible(), true);
  h.finish();
  assert.equal(h.calls.selected, 1);
  assert.equal(h.calls.closed, 1);
  assert.equal(h.visible(), false);
});

test('cancel and rapid reopen cannot apply an old SheetModal selection to the replacement', () => {
  const h = harness();
  const oldSelection = h.find('Pressable', (props) => props.testID === 'select-option')[0].props.onPress;
  h.press('Pressable', (props) => props.testID === 'plain-option');
  oldSelection(); assert.equal(h.calls.selected, 0);
  h.openRef.current(); h.render();
  oldSelection(); h.render(); h.finish();
  assert.equal(h.calls.selected, 0);
  assert.equal(h.calls.closed, 0);
  assert.equal(h.visible(), true);
  h.press('Pressable', (props) => props.testID === 'select-option');
  assert.equal(h.calls.selected, 1);
  h.finish(); assert.equal(h.calls.closed, 1);
});
