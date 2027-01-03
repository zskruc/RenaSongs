import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

type Element = { type: unknown; props: Record<string, any> };
type Binding = { moduleName: string; viewName: string | undefined };
const jsx = (type: unknown, props: Record<string, unknown>): Element => ({ type, props });
const compiled = ts.transpileModule(readFileSync(new URL('../modules/liquid-glass/index.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

// Run the actual production module and wrappers. Only Expo/native lookup and
// JSX are mocked; binding and availability policy come from index.tsx itself.
function load({ platform = 'android', clipApi = true, glassSupported = true, traceApi = clipApi }: {
  platform?: string; clipApi?: boolean; glassSupported?: boolean; traceApi?: boolean;
} = {}) {
  const requested: Binding[] = [];
  const bindings = new Map<string | undefined, Binding>();
  const updatePlayerSurfaceClip = () => {};
  const traceCalls: boolean[] = [];
  const setPlayerTransitionTrace = (enabled: boolean) => { traceCalls.push(enabled); };
  let lookups = 0;
  const native = { isSupported: glassSupported, ...(clipApi ? { updatePlayerSurfaceClip } : {}),
    ...(traceApi ? { setPlayerTransitionTrace } : {}) };
  const react = { forwardRef: (render: (props: object, ref: unknown) => Element) =>
    (props: object) => render(props, null) };
  const exports: Record<string, any> = {};
  runInNewContext(compiled, { exports, require(name: string) {
    if (name === 'react') return { __esModule: true, default: react };
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === 'react-native') return { Platform: { OS: platform }, View: 'FallbackView',
      processColor: (value: unknown) => typeof value === 'number' ? value : value === 'transparent' ? 0 : 0xff123456 };
    if (name === 'expo') return {
      requireOptionalNativeModule(moduleName: string) {
        assert.equal(moduleName, 'ResonusLiquidGlass'); lookups++; return native;
      },
      requireNativeView(moduleName: string, viewName?: string) {
        const value = { moduleName, viewName }; requested.push(value); bindings.set(viewName, value); return value;
      },
    };
    assert.fail(`Unexpected surface-clip runtime import: ${name}`);
  } });
  return { api: exports, bindings, requested, updatePlayerSurfaceClip, setPlayerTransitionTrace, traceCalls,
    lookups: () => lookups };
}

describe('player clip binding and explicit input admission', () => {
  it('exports trace opt-in without enabling it at module load, retaining compatibility with earlier APKs', () => {
    const h = load();
    assert.equal(h.api.setPlayerTransitionTrace, h.setPlayerTransitionTrace);
    assert.deepEqual(h.traceCalls, [], 'loading player/glass must never enable diagnostic logging');
    h.api.setPlayerTransitionTrace(true); h.api.setPlayerTransitionTrace(false);
    assert.deepEqual(h.traceCalls, [true, false]);
    const older = load({ traceApi: false });
    assert.equal(older.api.setPlayerTransitionTrace, null);
    assert.equal(older.api.isNativePlayerSurfaceClipAvailable, true);
    assert.equal(older.api.LiquidGlassView({}).type, older.bindings.get(undefined));
    assert.equal(load({ platform: 'web' }).api.setPlayerTransitionTrace, null);
  });
  it('keeps Glass/tabs on the original default binding and existing controls on their named views', () => {
    const h = load();
    const glass = h.api.LiquidGlassView({ materialPreset: 'amPlus', dark: true, refraction: 24 }) as Element;
    const tabs = h.api.LiquidGlassTabsView({ tabsCount: 3, tabHorizontalInset: 4, tabVerticalInset: 4 }) as Element;
    assert.equal(glass.type, h.bindings.get(undefined));
    assert.equal(tabs.type, glass.type);
    assert.notEqual(glass.type, h.bindings.get('PlayerSurfaceClip'));
    assert.equal(glass.props.materialPreset, 'amPlus');
    assert.equal(glass.props.refraction, 24);
    assert.equal(glass.props.dark, true);
    assert.equal(h.api.LiquidGlassToggle({ value: true }).type, h.bindings.get('LiquidGlassToggle'));
    assert.equal(h.api.LiquidGlassSlider({ value: .5 }).type, h.bindings.get('LiquidGlassSlider'));
  });

  it('converts interactive glass color overrides to native values and retains null for catalog defaults', () => {
    const h = load();
    for (const control of [h.api.LiquidGlassToggle, h.api.LiquidGlassSlider]) {
      assert.equal(control({ activeTrackTintColor: '#123456' }).props.activeTrackTintColor, 0xff123456);
      assert.equal(control({ activeTrackTintColor: 'transparent' }).props.activeTrackTintColor, 0);
      assert.equal(control({ activeTrackTintColor: null }).props.activeTrackTintColor, null);
      assert.equal(control({}).props.activeTrackTintColor, null);
    }
    const fallback = load({ glassSupported: false });
    assert.equal('activeTrackTintColor' in fallback.api.LiquidGlassToggle({ activeTrackTintColor: '#123456' }).props, false);
  });

  it('uses the explicitly named decorative host and unique event while preserving the raw HostFunction', () => {
    const h = load();
    const child = { testID: 'background-only' };
    const ready = () => {};
    const style = { width: 400, height: 800 };
    const clip = h.api.PlayerSurfaceClipView({ children: child, style, onClipHostReady: ready,
      pointerEvents: 'auto', accessible: true, importantForAccessibility: 'yes' }) as Element;
    assert.equal(clip.type, h.bindings.get('PlayerSurfaceClip'));
    assert.equal(clip.props.children, child);
    assert.equal(clip.props.style, style);
    assert.equal(clip.props.onClipHostReady, ready);
    assert.equal('onMotionHostReady' in clip.props, false);
    assert.equal(clip.props.initialOpacity, 0);
    assert.equal(clip.props.collapsable, false);
    assert.equal(clip.props.pointerEvents, 'none');
    assert.equal(clip.props.accessible, false);
    assert.equal(clip.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(h.api.updateNativePlayerSurfaceClip, h.updatePlayerSurfaceClip);
  });

  it('opts player content into child input and accessibility without making the host a target', () => {
    const h = load();
    const child = { testID: 'player-controls' };
    const ready = () => {};
    const clip = h.api.PlayerSurfaceClipView({ children: child, interactive: true, onClipHostReady: ready,
      pointerEvents: 'auto', accessible: true, importantForAccessibility: 'no-hide-descendants' }) as Element;
    assert.equal(clip.type, h.bindings.get('PlayerSurfaceClip'));
    assert.equal(clip.props.children, child);
    assert.equal(clip.props.interactive, true);
    assert.equal(clip.props.pointerEvents, 'box-none');
    assert.equal(clip.props.accessible, false);
    assert.equal(clip.props.importantForAccessibility, 'auto');
    assert.equal(clip.props.onClipHostReady, ready);
    assert.equal(clip.props.collapsable, false);
  });

  it('does not tie the background clip API to Android 12 glass availability', () => {
    const h = load({ glassSupported: false });
    assert.equal(h.api.isLiquidGlassAvailable, false);
    assert.equal(h.api.isNativePlayerSurfaceClipAvailable, true);
    assert.equal(h.api.PlayerSurfaceClipView({}).type, h.bindings.get('PlayerSurfaceClip'));
    assert.equal(h.api.LiquidGlassView({}).type, 'FallbackView');
  });

  it('retains Glass with an older APK and strips unsupported native clip props from its fallback', () => {
    const h = load({ clipApi: false });
    assert.equal(h.api.updateNativePlayerSurfaceClip, null);
    assert.equal(h.api.isNativePlayerSurfaceClipAvailable, false);
    assert.equal(h.api.LiquidGlassView({}).type, h.bindings.get(undefined));
    const child = { testID: 'background' };
    const fallback = h.api.PlayerSurfaceClipView({ children: child, initialOpacity: 0, onClipHostReady() {} }) as Element;
    assert.equal(fallback.type, 'FallbackView');
    assert.equal(fallback.props.children, child);
    assert.equal(fallback.props.pointerEvents, 'none');
    assert.equal('initialOpacity' in fallback.props, false);
    assert.equal('onClipHostReady' in fallback.props, false);
    assert.equal(h.bindings.has('PlayerSurfaceClip'), false);
  });

  it('never loads Android native bindings for other platforms', () => {
    for (const platform of ['ios', 'web']) {
      const h = load({ platform });
      assert.equal(h.lookups(), 0);
      assert.equal(h.requested.length, 0);
      assert.equal(h.api.PlayerSurfaceClipView({}).props.pointerEvents, 'none');
    }
  });

  it('keeps inputs usable in an older or non-Android fallback without leaking native-only props', () => {
    for (const options of [{ clipApi: false }, { platform: 'ios' }, { platform: 'web' }]) {
      const h = load(options);
      const child = { testID: 'controls' };
      const fallback = h.api.PlayerSurfaceClipView({ children: child, interactive: true,
        initialOpacity: 0, onClipHostReady() {} }) as Element;
      assert.equal(fallback.type, 'FallbackView');
      assert.equal(fallback.props.children, child);
      assert.equal(fallback.props.pointerEvents, 'box-none');
      assert.equal(fallback.props.importantForAccessibility, 'auto');
      assert.equal('interactive' in fallback.props, false);
      assert.equal('initialOpacity' in fallback.props, false);
      assert.equal('onClipHostReady' in fallback.props, false);
    }
  });

  it('clips the settled player as a float rectangle and reserves the path for the rounded morph', () => {
    const view = readFileSync(new URL('../modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/PlayerSurfaceClipView.kt', import.meta.url), 'utf8');
    assert.match(view, /clipRect\.set\(bounds\.left, bounds\.top, bounds\.right, bounds\.bottom\)/);
    assert.match(view, /if \(bounds\.radius > 0f\) \{\s*clipPath\.rewind\(\)\s*clipPath\.addRoundRect\(clipRect, bounds\.radius, bounds\.radius,/);
    assert.match(view, /if \(bounds\.radius > 0f\) canvas\.clipPath\(clipPath\) else canvas\.clipRect\(clipRect\)/);
    assert.match(view, /if \(visible\) super\.draw\(canvas\)/);
  });

  it('samples only the public display corner on attachment, with an older-device zero fallback', () => {
    const view = readFileSync(new URL('../modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/PlayerSurfaceClipView.kt', import.meta.url), 'utf8');
    assert.match(view, /onClipHostReady\(mapOf\("hostId" to hostToken, "cornerRadius" to attachmentCornerRadiusDp\(\)\)\)/);
    assert.match(view, /if \(Build\.VERSION\.SDK_INT < 31\) return 0f/);
    assert.match(view, /rootWindowInsets\?\.getRoundedCorner\(RoundedCorner\.POSITION_TOP_LEFT\)\?\.radius \?: 0/);
    assert.match(view, /return radius \/ density/);
    assert.equal([...view.matchAll(/attachmentCornerRadiusDp\(\)/g)].length, 2,
      'the helper is called only when publishing attachment readiness, never on a frame update');
    assert.doesNotMatch(view, /getDeclared|reflect\.|displayCornerRadius/);
  });

  it('stops RN hit testing at the interactive host while Android still delivers touches to Compose', () => {
    const source = readFileSync(new URL('../modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/LiquidGlassControls.kt', import.meta.url), 'utf8');
    const host = source.slice(source.indexOf('abstract class LiquidGlassInteractiveControl'), source.indexOf('class LiquidGlassToggleView'));
    assert.match(host, /final override val pointerEvents: PointerEvents = PointerEvents\.BOX_ONLY/);
    assert.match(host, /return composeView\.dispatchTouchEvent\(event\)/);
    for (const type of ['Toggle', 'Slider']) {
      assert.ok(source.includes('class LiquidGlass' + type + 'View(context: Context, appContext: AppContext) : LiquidGlassInteractiveControl'));
    }
  });

  it('protects the installed Expo first-View alias and native RN/RNGH touch contract', () => {
    const module = readFileSync(new URL('../modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/LiquidGlassModule.kt', import.meta.url), 'utf8');
    const registrations = [...module.matchAll(/\bView\((\w+)::class\)\s*\{/g)].map((match) => match[1]);
    assert.equal(registrations[0], 'LiquidGlassView');
    assert.ok(registrations.indexOf('PlayerSurfaceClipView') > 0);
    assert.match(module, /View\(PlayerSurfaceClipView::class\)\s*\{\s*Name\("PlayerSurfaceClip"\)\s*Events\("onClipHostReady"\)/);
    const expo = readFileSync(new URL('../node_modules/expo-modules-core/android/src/main/java/expo/modules/kotlin/modules/ModuleDefinitionBuilder.kt', import.meta.url), 'utf8');
    assert.match(expo, /if \(!viewManagerDefinitions\.contains\(DEFAULT_MODULE_VIEW\)\)\s*\{\s*viewManagerDefinitions\[DEFAULT_MODULE_VIEW\] = definition/);
    const view = readFileSync(new URL('../modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/PlayerSurfaceClipView.kt', import.meta.url), 'utf8');
    assert.match(view, /class PlayerSurfaceClipView[^\n]*ReactPointerEventsView/);
    assert.match(view, /override val pointerEvents:\s*PointerEvents\s+get\(\)\s*=\s*if \(interactive\) PointerEvents\.BOX_NONE else PointerEvents\.NONE/);
    assert.match(view, /if \(!interactive\) return false/);
    assert.match(view, /MotionEvent\.ACTION_DOWN && !bounds\.contains\(event\.x, event\.y\)/);
    assert.match(view, /return super\.dispatchTouchEvent\(event\)/);
    const rn = readFileSync(new URL('../node_modules/react-native/ReactAndroid/src/main/java/com/facebook/react/uimanager/TouchTargetHelper.kt', import.meta.url), 'utf8');
    assert.match(rn, /if \(view is ReactPointerEventsView\)\s*\{\s*view\.pointerEvents/);
    const rngh = readFileSync(new URL('../node_modules/react-native-gesture-handler/android/src/main/java/com/swmansion/gesturehandler/react/RNViewConfigurationHelper.kt', import.meta.url), 'utf8');
    assert.match(rngh, /if \(view is ReactPointerEventsView\)\s*\{\s*\(view as ReactPointerEventsView\)\.pointerEvents/);
  });
});
