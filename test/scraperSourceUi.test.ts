import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as config from '../src/lib/metadata/config';
import * as models from '../src/lib/metadata/models';
import * as helpers from '../src/components/metadata/scraperSourceConfig';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const compiled = ts.transpileModule(readFileSync(new URL('../src/app/metadata/sources.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

test('sourceId opens the intended source, shares only its saved public configuration, and requires a review before saving', async () => {
  const source = (id: string) => config.validateScraperProfile({ version: 1, id, name: id, capabilities: ['lyrics'],
    lyrics: { url: 'https://music.example.test/lyrics', headers: { Authorization: 'private-key' } } });
  const profiles = [source('a'), source('b')];
  const state = { scope: 'test', ready: true, error: false, settings: models.DEFAULT_METADATA_SETTINGS, profiles,
    saveSettings: async (next: models.MetadataSettings) => { state.settings = next; }, hydrate: async () => {} };
  const store = Object.assign((selector: (value: typeof state) => unknown) => selector(state), { getState: () => state });
  let content = '', shared = '', saved = '', current = true;
  const imports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { View: 'View', Text: 'Text', TextInput: 'Input', ScrollView: 'Scroll', Platform: { OS: 'android' }, Modal: 'Modal', ActivityIndicator: 'Spinner' },
    'expo-document-picker': {}, 'expo-router': { useLocalSearchParams: () => ({ sourceId: 'b' }) },
    'expo-file-system': { Paths: { cache: 'cache' }, Directory: class { create() {} list() { return []; } },
      File: class { uri = 'appcache'; create() {} write(text: string) { content = text; } } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async (uri: string) => { shared = uri; } },
    '@/components/Dialog': { Dialog: 'Dialog' }, '@/components/DockScrollView': { DockScrollView: 'Dock' },
    '@/components/glass': { GlassPressable: 'Button' }, '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/SettingsUI': { ScreenHeader: 'Header', SettingsSafeArea: 'Safe', SettingsGroup: 'Group',
      SettingRow: 'Row', SwitchList: 'Switch', settingsStyles: {} },
    '@/components/metadata/scraperSourceConfig': helpers, '@/lib/metadata/config': config, '@/lib/metadata/models': models,
    '@/lib/metadata/request': {}, '@/lib/recentlyDeleted': {},
    '@/lib/metadata/repository': {
      metadataOperation: (_: unknown, signal: AbortSignal, owns?: () => boolean) => ({ signal, scope: 'test', current: () => current && (!owns || owns()) }),
      exportScraperProfileSafe: async (id: string) => profiles.find((profile) => profile.id === id),
      saveScraperProfile: async (raw: config.ScraperProfile) => { saved = raw.id; },
    },
    '@/store/metadataScraping': { useMetadataScraping: store },
    '@/i18n': { useT: () => (label: string) => label }, '@/theme': { useTheme: () => ({}), spacing: {}, themed: (read: any) => read({}) },
  };
  const exported: Record<string, any> = {};
  runInNewContext(compiled, { exports: exported, AbortController, Error, require: (id: string) => {
    assert.ok(Object.hasOwn(imports, id), id); return imports[id];
  } });
  let tree!: ReactTestRenderer;
  const press = (label: string) => act(async () => {
    const row = tree.root.findAllByType('Row' as any).find((node) => node.props.label === label);
    assert.ok(row && !row.props.disabled, label);
    row.props.onPress();
  });
  try {
    await act(async () => { tree = create(React.createElement(exported.default)); });
    await press('Share configuration');
    assert.equal(shared, 'appcache');
    assert.equal(JSON.parse(content).id, 'b');
    assert.doesNotMatch(content, /private-key/);
    await press('Edit configuration');
    assert.equal(tree.root.findByType('Input' as any).props.value, content);
    await press('Preview configuration');
    assert.equal(saved, '');
    await press('Save reviewed scraping sources');
    assert.equal(saved, 'b');
    assert.equal(tree.root.findAllByType('Modal' as any).length, 0);
    current = false;
    shared = '';
    await press('Share configuration');
    assert.equal(shared, '');
  } finally { await act(async () => tree?.unmount()); }
});
