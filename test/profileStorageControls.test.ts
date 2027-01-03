import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSXRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const translate = (key: string, values?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ''));

async function mount() {
  const account = { username: 'Alice', url: 'https://example.test' };
  const auth = createStore(() => ({ auth: account, offline: false, autoOffline: false, offlineSource: null }));
  const files = { track: 'cached' };
  const messages: string[] = [], cleared: unknown[] = [];
  let fragments = 0;
  const downloads = createStore(() => ({
    files, hydrated: true, catalogReady: true,
    clearAll: async (target: unknown) => { cleared.push(target); },
    usageBytes: async () => 2048,
  }));
  const imports: Record<string, any> = {
    react: React, 'react/jsx-runtime': JSXRuntime, 'react-native': { View: 'View', Text: 'Text' },
    'expo-router': { useIsFocused: () => true, useRouter: () => ({}) },
    'expo-file-system': { Paths: { totalDiskSpace: 10000, availableDiskSpace: 2000 } },
    '@/components/Dialog': { Dialog: 'Dialog' },
    '@/components/SettingsUI': { SettingRow: 'SettingRow', SettingsGroup: 'SettingsGroup' },
    '@/i18n': { useT: () => translate, songsLabel: String },
    '@/lib/format': { formatBytes: (n: number) => n + ' B' },
    '@/lib/serverUrls': { primaryUrl: (a: typeof account) => a.url },
    '@/lib/appStorage': { appStorageTotal: () => 3000, appStorageParts: async () => ({ shared: {} }) },
    './StorageBudgets': { StorageBudgets: 'StorageBudgets' },
    '@/lib/storage/libraryHealth': { inspectLibraryHealth: async () => ({ indexes: 2, skipped: 0, failed: 1, checked: 1, abnormal: 1, unreadable: 0, invalidRows: 0, shared: 0 }) },
    '@/lib/storage/coverAudit': { inspectMirrorArtwork: async () => ({ missing: 2, unindexed: 1 }) },
    '@/store/auth': { useAuthStore: auth, profileScopeId: () => auth.getState().auth.username },
    '@/store/songCache': { songCacheDir: () => 'songs/' },
    '@/store/downloads': { useDownloads: downloads, activeServerDir: () => 'music/',
      inspectDownloadFiles: async () => ({ checked: 1, missing: 0, unindexed: 4, temporary: 1, temporaryBytes: 1200, pendingDeletes: 0 }),
      cleanDownloadTemporaries: async (current: () => boolean) => { assert.ok(current()); fragments++; return 1; },
    },
    '@/store/settings': { useSettings: () => 'en' },
    '@/store/toast': { useToast: () => (message: string) => messages.push(message) },
    '@/theme': { useTheme: () => ({ accent: '#000000' }), colors: {}, themed: () => ({}) },
  };
  function load(path: string) {
    const exports: Record<string, any> = {};
    runInNewContext(ts.transpileModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, { exports, URL, require(key: string) {
      assert.ok(Object.hasOwn(imports, key), key); return imports[key];
    } });
    return exports;
  }
  imports['@/lib/lyricOwner'] = load('lib/lyricOwner.ts');
  const { ProfileStorage } = load('components/storage/ProfileStorage.tsx');
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(ProfileStorage, { removeLabel: 'Delete all downloads' })); });
  const row = (label: string) => renderer.root.findAll(node => String(node.type) === 'SettingRow' && node.props.label === label)[0]?.props;
  return { auth, account, downloads, files, messages, cleared, fragments: () => fragments, row,
    dialog: () => renderer.root.findByType('Dialog' as any).props,
    press: async (label: string) => { await act(async () => { row(label).onPress(); }); },
    unmount: async () => { await act(async () => { renderer.unmount(); }); },
  };
}

test('removing downloaded music requires a new confirmation after file changes and A/B/A account switches', async () => {
  const h = await mount();
  try {
    await h.press('Delete all downloads');
    assert.match(h.dialog().message, /Alice · example.test/);
    assert.match(h.dialog().message, /2048 B/);
    const stale = h.dialog().onConfirm;
    await act(async () => { h.auth.setState({ auth: { ...h.account, username: 'Bob' } }); h.auth.setState({ auth: h.account }); });
    assert.equal(h.dialog().visible, false);
    await act(async () => { stale(); });
    assert.equal(h.cleared.length, 0);
    await h.press('Delete all downloads');
    await act(async () => { h.downloads.setState({ files: { ...h.files } }); });
    await act(async () => { h.dialog().onConfirm(); });
    assert.equal(h.cleared.length, 0);
    assert.match(h.messages.at(-1)!, /Downloads changed/);
    await h.press('Delete all downloads');
    await act(async () => { h.dialog().onConfirm(); });
    assert.equal(h.cleared[0], h.downloads.getState().files);
  } finally { await h.unmount(); }
});

test('inspection does not delete anything, old-fragment cleanup is a separate action, unavailable index disables both', async () => {
  const h = await mount();
  try {
    await h.press('Check downloads and offline covers');
    assert.equal(h.row('Index checks').description, 'Checked 2 · Failed 1 · Skipped 0');
    assert.equal(h.row('Music files checked').description, 'Abnormal size or path 1 · Unverified 0');
    assert.equal(h.row('Missing files').description, 'Music 0 · Covers 2');
    assert.equal(h.row('Unindexed files').description, 'Music 4 · Covers 1');
    assert.equal(h.fragments(), 0);
    await h.press('Remove old download fragments');
    assert.equal(h.fragments(), 0);
    assert.match(h.dialog().message, /72 hours/);
    await act(async () => { h.dialog().onConfirm(); });
    assert.equal(h.fragments(), 1);
    assert.equal(h.cleared.length, 0);
    await act(async () => { h.downloads.setState({ catalogReady: false }); });
    assert.ok(h.row('Retry loading the download index'));
    assert.equal(h.row('Delete all downloads'), undefined);
    assert.equal(h.row('Check downloads and offline covers'), undefined);
  } finally { await h.unmount(); }
});
