import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import * as controls from '../src/lib/mediaControls';

function compile(source: string) {
  return ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
}

const player = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8');
const gain = compile(player.slice(player.indexOf('let applicationVolumePreview:'), player.indexOf('// ── Playback speed'))
  + '\nexports.effectiveVolume = effectiveVolume;');
const component = compile(readFileSync(new URL('../src/components/PlayerSystemVolume.tsx', import.meta.url), 'utf8'));

function harness(app = true, remote?: 'upnp' | 'jukebox') {
  const writes: number[] = [], hardware: number[] = [], cast: number[] = [];
  const settings = createStore(() => ({
    applicationVolumeEnabled: app, applicationVolume: 0.6, hydrated: true,
    setApplicationVolume: (value: number) => { writes.push(value); settings.setState({ applicationVolume: value }); },
  }));
  const hook = <T>(value: { getState(): T }) => Object.assign((selector: (s: T) => unknown) => selector(value.getState()), value);
  const output = { volume: 0.3 }, state = { volume: 0.05, setVolume: (v: number) => cast.push(v) };
  const upnp = { connected: remote === 'upnp', deviceId: 'speaker' }, jukebox = { active: remote === 'jukebox' };
  const route = { routeKind: 'speaker', routeName: '', routeId: '1', minimum: 0, maximum: 15, level: 7, supported: true, fixed: false };
  let profile = 'A';
  const engine: Record<string, any> = {};
  runInNewContext(gain, {
    exports: engine, useSettings: settings, activePlayer: () => output, currentSong: () => null,
    usePlayerStore: { getState: () => state }, remoteKind: () => upnp.connected || jukebox.active,
    fadingOut: null, pauseFadeTimer: null, sleepFadeTimer: null, gainFactor: () => 0.5,
  });
  const jsx = (type: string, props: any) => ({ type, props });
  const modules: Record<string, unknown> = {
    '@/components/glass': { GlassSlider: 'slider' }, '@/components/Icon': { default: 'icon' },
    '@/hooks/useMediaControls': { useMediaControls: () => route, getMediaControlsState: () => route,
      setSystemMusicVolume: (value: number) => hardware.push(value), systemMediaControlsAvailable: true },
    '@/i18n': { useT: () => (s: string) => s }, '@/lib/mediaControls': controls,
    '@/store/auth': { profileScopeId: () => profile }, '@/store/player': { ...engine, usePlayerStore: hook({ getState: () => state }) },
    '@/store/settings': { useSettings: hook(settings) }, '@/store/upnp': { useUpnp: hook({ getState: () => upnp }) },
    '@/store/jukebox': { useJukebox: hook({ getState: () => jukebox }) },
    react: { useRef: (current: unknown) => ({ current }), useState: () => [null, () => {}], useEffect() {}, useLayoutEffect() {} },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { View: 'view', Text: 'text', AppState: { currentState: 'active' } },
  };
  let timer: (() => void) | undefined;
  const ui: Record<string, any> = {};
  runInNewContext(component, {
    exports: ui, require(key: string) { assert.ok(key in modules, key); return modules[key]; },
    setTimeout(work: () => void) { timer = work; return 1; }, clearTimeout() { timer = undefined; },
  });
  return { settings, output, writes, hardware, cast, state, engine, route, upnp,
    changeProfile() { profile = 'B'; }, tick() { timer?.(); },
    slider() { return ui.PlayerSystemVolume({ tint: '#ffffff' }).props.children[0].props.children[1].props; } };
}

test('local slider previews relative gain under ReplayGain, saves once on release and leaves system and cast untouched', () => {
  const h = harness(); h.route.fixed = true;
  const slider = h.slider();
  assert.equal(slider.disabled, false); assert.equal(slider.maximumValue, 1); assert.equal(slider.value, 0.6);
  slider.onSlidingStart(); slider.onValueChange(0.264); h.tick();
  assert.equal(h.output.volume, 0.13); assert.deepEqual(h.writes, []);
  slider.onSlidingComplete(0.264);
  assert.deepEqual(h.writes, [0.26]); assert.equal(h.output.volume, 0.13);
  h.settings.setState({ applicationVolumeEnabled: false });
  assert.equal(h.output.volume, 0.5);
  h.settings.setState({ applicationVolumeEnabled: true });
  assert.equal(h.output.volume, 0.13);
  assert.equal(h.state.volume, 0.05); assert.deepEqual(h.cast, []); assert.deepEqual(h.hardware, []);
});

test('system mode, UPnP and Jukebox operate only their own output and never write local gain', () => {
  for (const remote of [undefined, 'upnp', 'jukebox'] as const) {
    const h = harness(!!remote, remote), slider = h.slider();
    assert.equal(slider.value, remote ? 0.05 : 7);
    slider.onSlidingStart(); slider.onSlidingComplete(remote ? 0.537 : 12.2);
    assert.deepEqual(h.cast, remote ? [0.54] : []);
    assert.deepEqual(h.hardware, remote ? [] : [12]);
    assert.deepEqual(h.writes, []);
    h.upnp.connected = false;
    assert.equal(h.engine.effectiveVolume(null), remote ? 0.3 : 0.5);
  }
});

test('cancelled or superseded drags never carry gain across profile, mode, route or renderer changes', () => {
  for (const reason of ['profile', 'mode', 'route', 'renderer', 'cancel']) {
    const h = harness(), slider = h.slider();
    slider.onSlidingStart(); slider.onValueChange(0); h.tick();
    assert.equal(h.output.volume, 0);
    if (reason === 'profile') h.changeProfile();
    if (reason === 'mode') h.settings.setState({ applicationVolumeEnabled: false });
    if (reason === 'route') h.route.routeId = '2';
    if (reason === 'renderer') h.upnp.connected = true;
    if (reason === 'cancel') slider.onSlidingCancel();
    slider.onSlidingComplete(1);
    assert.deepEqual(h.writes, []); assert.deepEqual(h.hardware, []); assert.deepEqual(h.cast, []);
    assert.equal(h.engine.effectiveVolume(null), reason === 'mode' ? 0.5 : 0.3);
  }
});
