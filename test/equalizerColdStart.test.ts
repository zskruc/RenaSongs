import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import { levelsFor } from '../src/lib/settingsExtras';
import type { useEqualizer } from '../src/store/equalizer';

const source = readFileSync(new URL('../src/store/equalizer.ts', import.meta.url), 'utf8');
const executable = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness(deviceAvailable = true) {
  const calls: unknown[][] = [];
  let restore!: (saved: string | null) => void;
  const saved = new Promise<string | null>((resolve) => { restore = resolve; });
  const device = {
    getInfo: () => {
      calls.push(['capabilities']);
      return {
        supported: true,
        bands: [{ index: 0, centerFreq: 60 }, { index: 1, centerFreq: 1000 }],
        minLevel: -1200,
        maxLevel: 1200,
      };
    },
    setBandLevels: (levels: number[]) => calls.push(['bands', Array.from(levels)]),
    prepareStartup: () => calls.push(['prewarm']),
    setEnabled: (on: boolean) => calls.push(['enabled', on]),
    attach: (sessionId: number) => calls.push(['attached', sessionId]),
  };
  const api: { useEqualizer?: typeof useEqualizer } = {};
  runInNewContext(executable, {
    exports: api,
    require: (name: string) => {
      switch (name) {
        case 'expo-modules-core': return { requireOptionalNativeModule: () => deviceAvailable ? device : null };
        case '@/lib/settingsExtras': return { levelsFor };
        case 'zustand': return { create: createStore };
        case '@/lib/storage': return {
          getItem: () => { calls.push(['read']); return saved; },
          setItem: (key: string, value: string) => calls.push(['saved', key, JSON.parse(value)]),
        };
        default: throw new Error(`Unexpected import: ${name}`);
      }
    },
  });
  const eq = api.useEqualizer!;
  eq.subscribe(({ supported, enabled }) => calls.push(['published', supported, enabled]));
  return { eq, calls, restore };
}

test('cold start restores EQ once before publishing it and reserving both native output sessions', async () => {
  const { eq, calls, restore } = harness();
  const appStart = eq.getState().hydrate();
  const playback = eq.getState().hydrate();
  assert.equal(playback, appStart);
  assert.deepEqual(calls.slice(), [['capabilities'], ['read']]);

  restore(JSON.stringify({ enabled: true, levels: [350, 900] }));
  await playback;
  for (const sessionId of [123, 144]) {
    eq.getState().attach({
      audioSessionId: 0,
      ensureAudioSessionId: () => { calls.push(['reserved', sessionId]); return sessionId; },
      configureEqualizerSoftStart: (enabled) => calls.push(['softStart', sessionId, enabled]),
    });
  }
  assert.deepEqual(calls, [
    ['capabilities'], ['read'], ['bands', [350, 900]], ['prewarm'], ['enabled', true], ['published', true, true],
    ['reserved', 123], ['attached', 123], ['softStart', 123, true],
    ['reserved', 144], ['attached', 144], ['softStart', 144, true],
  ]);
});

test('a disabled EQ registers real sessions without activating an effect and rejects an unavailable session ID', async () => {
  const { eq, calls, restore } = harness();
  const hydrate = eq.getState().hydrate();
  restore(JSON.stringify({ enabled: false, levels: [65000, -70000] }));
  await hydrate;
  eq.getState().attach({ audioSessionId: 0, ensureAudioSessionId: () => -1 });
  eq.getState().attach({
    audioSessionId: 6,
    configureEqualizerSoftStart: (enabled) => calls.push(['softStart', 6, enabled]),
  });
  assert.deepEqual(calls, [
    ['capabilities'], ['read'], ['bands', [1200, -1200]], ['enabled', false], ['published', true, false],
    ['attached', 6], ['softStart', 6, false],
  ]);
});

test('playback can proceed on platforms without a native equalizer', async () => {
  const { eq, calls } = harness(false);
  await eq.getState().hydrate();
  eq.getState().attach({ audioSessionId: 0, ensureAudioSessionId: () => { throw new Error('unused'); } });
  assert.equal(eq.getState().supported, false);
  assert.deepEqual(calls, []);
});

test('import applies a bounded frequency curve on the current output without restarting the player', async () => {
  const { eq, calls, restore } = harness();
  restore(null); await eq.getState().hydrate(); calls.length = 0;
  eq.getState().restore({ enabled: true, bands: [{ freq: 60, level: -2000 }, { freq: 1000, level: 210 }] });
  assert.deepEqual(calls, [
    ['bands', [-1200, 210]], ['enabled', true], ['published', true, true],
    ['saved', 'resonus.equalizer', { enabled: true, levels: [-1200, 210] }],
  ]);
});
