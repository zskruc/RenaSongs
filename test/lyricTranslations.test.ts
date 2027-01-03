import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';
import type { LyricLine } from '../src/api/subsonic';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const compile = (name: string) => ts.transpileModule(readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const service = compile('lib/lyricTranslation'), hook = compile('hooks/useLyricTranslations');
function harness() {
  const auth = createStore(() => ({ profile: 'A', source: 'server' }));
  const player = createStore(() => ({ id: 'one' }));
  const route = createStore(() => ({ focused: true }));
  const display = createStore(() => ({ mode: 'both', ready: true, profile: 'A' }));
  const settings = createStore(() => ({ autoLyricTranslation: true, lyricTranslationFrom: 'en', lyricTranslationTo: 'zh' }));
  const cache = new Map<string, string[]>();
  const cancelled: string[] = [], models = ['zh'];
  const calls: { id: string; from: string; to: string; values: string[]; finish: (value: string[]) => void }[] = [];
  let queries = 0;
  const native = {
    models: async () => { queries++; return models; },
    translate: (id: string, from: string, to: string, values: string[]) =>
      new Promise<string[]>(finish => calls.push({ id, from, to, values, finish })),
    cancel: (id: string) => cancelled.push(id), // Allow late completion to exercise the ownership guard.
  };
  const owner = {
    customizationScope: auth.getState,
    captureCustomizationOwner: ({ profile, source }: ReturnType<typeof auth.getState>, extra: () => boolean) =>
      () => profile === auth.getState().profile && source === auth.getState().source && extra(),
  };
  const key = (id: string) => JSON.stringify([auth.getState(), id]);
  const deps: Record<string, unknown> = {
    react: React,
    '@/hooks/useForegroundEffect': { useForegroundEffect: (effect: React.EffectCallback) => {
      const focused = route(s => s.focused);
      React.useEffect(() => focused ? effect() : undefined, [focused, effect]);
    } },
    '@/store/settings': { useSettings: settings }, '@/store/lyricDisplay': { useLyricDisplay: display },
    '@/store/auth': { useAuthStore: auth, profileScopeId: () => auth.getState().profile },
    '@/store/player': { usePlayerStore: player, currentSong: (s: unknown) => s },
    '@/lib/localCustomizations': owner, './localCustomizations': owner,
    '../../modules/offline-translation': { offlineTranslation: native },
    './localLibrary': { hashKey: (id: string) => id },
    './listeningExtras': {
      readListeningExtra: async (id: string) => cache.get(key(id)),
      writeListeningExtra: async (id: string, values: string[]) => cache.set(key(id), values),
      pruneListeningCache: async () => {},
    },
  };
  const load = (script: string) => {
    const exports = {};
    runInNewContext(script, { exports, require: (id: string) => { assert.ok(id in deps, id); return deps[id]; } });
    return exports;
  };
  deps['@/lib/lyricTranslation'] = load(service);
  const { useLyricTranslations } = load(hook) as typeof import('../src/hooks/useLyricTranslations');
  let rendered: LyricLine[], root: ReactTestRenderer | undefined;
  function Screen({ lines, active }: { lines: LyricLine[]; active: boolean }) {
    rendered = useLyricTranslations(lines, active);
    return null;
  }
  return {
    auth, display, player, route, settings, queries: () => queries, models, calls, cancelled, cache,
    lines: () => rendered,
    render: async (lines: LyricLine[], active = true) => act(async () => {
      const element = React.createElement(Screen, { lines, active });
      if (root) root.update(element); else root = create(element);
    }),
    close: async () => act(async () => { root?.unmount(); }),
  };
}

test('automatic translation shares cached text with untimed lyrics while preserving source timings and readings', async () => {
  const h = harness();
  const timed = [{ value: 'A song', start: 0, romanization: 'reading' }, { value: '', start: 2000 }];
  await h.render(timed);
  assert.equal(h.lines(), timed);
  assert.deepEqual(h.calls[0].values, ['A song', '']);
  await act(async () => h.calls[0].finish(['一首歌', '']));
  assert.notEqual(h.lines(), timed);
  assert.equal(h.lines().length, timed.length);
  assert.equal(h.lines()[0].start, 0);
  assert.equal(h.lines()[0].romanization, 'reading');
  assert.equal(h.lines()[0].translation, '一首歌');
  assert.ok(!('translation' in timed[0]));
  const plain = timed.map(({ value }) => ({ value }));
  await h.render(plain);
  assert.equal(h.calls.length, 1);
  assert.equal(h.lines()[0].translation, '一首歌');
  assert.equal(h.lines()[0].start, undefined);
  await act(async () => h.route.setState({ focused: false }));
  h.models.length = 0;
  await act(async () => h.route.setState({ focused: true }));
  assert.equal(h.lines(), plain, 'deleting a model invalidates the automatic display on return');
  await h.close();
});

test('hidden, disabled, unhydrated, existing and same-language translations do not consult the native module', async () => {
  const h = harness(), lines = [{ value: 'Hello' }];
  await h.render(lines, false);
  await h.render([...lines, { value: 'World', translation: '世界' }]);
  await act(async () => h.settings.setState({ autoLyricTranslation: false }));
  await h.render(lines);
  await act(async () => { h.display.setState({ ready: false }); h.settings.setState({ autoLyricTranslation: true }); });
  await act(async () => h.display.setState({ ready: true, mode: 'romanization' }));
  await act(async () => { h.display.setState({ mode: 'translation' }); h.settings.setState({ lyricTranslationTo: 'en' }); });
  assert.equal(h.queries(), 0);
  await act(async () => h.settings.setState({ lyricTranslationTo: 'ja' }));
  assert.equal(h.queries(), 1);
  assert.equal(h.calls.length, 0);
  assert.equal(h.lines(), lines);
  await h.close();
});

test('language and downloaded-model gates cover Chinese, English, Japanese and Korean', async () => {
  for (const [from, text, mismatch] of [['ja', '夜に駆ける', '下雨了'], ['zh', '下雨了', '夜に駆ける'], ['en', 'Hello', '안녕하세요'], ['ko', '안녕하세요', 'Hello']]) {
    const h = harness();
    h.models.push('ko', 'ja');
    const to = from === 'en' ? 'zh' : 'en';
    h.settings.setState({ lyricTranslationFrom: from, lyricTranslationTo: to });
    await h.render([{ value: mismatch }]);
    assert.equal(h.queries(), 0);
    await h.render([{ value: text }]);
    assert.equal(h.calls[0].from, from);
    assert.equal(h.calls[0].to, to);
    await h.close();
    assert.equal(h.cancelled[0], h.calls[0].id);
  }
});

test('late work cannot publish a translation or write the cache across song, background or account changes', async () => {
  const h = harness(), lines = [{ value: 'Hello' }];
  await h.render(lines);
  await act(async () => h.player.setState({ id: 'two' }));
  await act(async () => h.route.setState({ focused: false }));
  await act(async () => h.route.setState({ focused: true }));
  await act(async () => h.auth.setState({ profile: 'B' }));
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.cancelled, h.calls.map(call => call.id));
  await act(async () => h.calls.forEach(call => call.finish(['过期'])));
  assert.equal(h.lines(), lines);
  assert.equal(h.cache.size, 0);
  await act(async () => h.display.setState({ profile: 'B' }));
  await act(async () => h.calls[3].finish(['新账户']));
  assert.equal(h.lines()[0].translation, '新账户');
  await h.render(lines, false);
  assert.equal(h.lines()[0].translation, '新账户', 'keep the same line height through the exit animation');
  await act(async () => h.player.setState({ id: 'three' }));
  assert.equal(h.lines(), lines, 'a different song must not retain the prior translation');
  assert.equal(h.calls.length, 4, 'a hidden view cannot start a new translation');
  await h.close();
});
