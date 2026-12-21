import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';

function load(file: string, imports: Record<string, unknown>) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(js, { exports, require: (name: string) => imports[name] });
  return exports;
}

function localeHarness(locales: string[], language?: string) {
  let override: string | null = null;
  const writes: string[] = [];
  const system = load('../src/i18n/systemLanguage.ts', {
    './languages': { LANGUAGES: ['en', 'ro', 'de', 'zh-CN', 'pt-BR', 'cs'].map((code) => ({ code })) },
    'expo-modules-core': { requireOptionalNativeModule: () => ({
      getSystemLocales: () => locales,
      get: () => override,
      set: (value: string) => { writes.push(value); override = value; return true; },
    }) },
  });
  const settings = createStore<{ hydrated: boolean; language: string; languageSelected: boolean; setLanguage: (value: string) => void }>((set) => ({
    hydrated: true,
    language: language ?? system.preferredSystemLanguage(),
    languageSelected: !!language,
    setLanguage: (value) => set({ language: value, languageSelected: true }),
  }));
  let appState: (state: string) => void = () => {};
  const lifecycle = load('../src/lib/appLocale.ts', {
    '@/i18n/systemLanguage': system,
    '@/store/settings': { useSettings: settings },
    'react-native': { AppState: { addEventListener: (_: string, listener: typeof appState) => { appState = listener; } } },
  });
  lifecycle.initAppLocale();
  return { settings, writes, sendForeground: () => appState('active'), setOverride: (value: string) => { override = value; } };
}

test('an inherited language follows the first supported phone locale without pinning a system override', () => {
  const locales = ['zh-Hant-TW', 'ro_RO', 'en-US'];
  const h = localeHarness(locales);
  assert.equal(h.settings.getState().language, 'ro');
  assert.deepEqual(h.writes, []);

  locales.splice(0, locales.length, 'pt-PT');
  h.sendForeground();
  assert.equal(h.settings.getState().language, 'pt-BR');
  assert.deepEqual(h.writes, []);

  h.settings.getState().setLanguage('pt-BR');
  locales[0] = 'de-DE';
  h.sendForeground();
  assert.equal(h.settings.getState().language, 'pt-BR');
  assert.deepEqual(h.writes, ['pt-BR']);
});

test('a saved picker choice survives startup and a new Android per-app choice takes priority', () => {
  const h = localeHarness(['ro-RO'], 'en');
  assert.equal(h.settings.getState().language, 'en');
  assert.deepEqual(h.writes, ['en']);
  h.setOverride('zh-Hans-CN');
  h.sendForeground();
  assert.equal(h.settings.getState().language, 'zh-CN');
  assert.deepEqual(h.writes, ['en']);
});

test('Czech follows the phone locale and uses the correct count forms', () => {
  const app = localeHarness(['cs-CZ', 'en']);
  assert.equal(app.settings.getState().language, 'cs');
  assert.deepEqual(app.writes, []);
  const formats = load('../src/i18n/index.ts', { react: {}, '@/store/settings': {}, './languages': {} });
  assert.deepEqual([1, 3, 5, 1.5].map((count) => formats.songsLabel(count, 'cs')),
    ['1 skladba', '3 skladby', '5 skladeb', '1,5 skladby']);
});
