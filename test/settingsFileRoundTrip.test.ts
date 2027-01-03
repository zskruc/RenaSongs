import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as extras from '../src/lib/settingsExtras';

function harness() {
  let profile = 'listener', raw = '';
  const restored: string[] = [];
  const eq = { supported: true, enabled: true, bands: [{ centerFreq: 80 }], levels: [400],
    hydrate: async () => {}, restore: () => restored.push('equalizer') };
  const authorities: Record<string, unknown> = {
    'expo-constants': { default: { expoConfig: { version: 'test' } } },
    'expo-document-picker': { getDocumentAsync: async () => ({ assets: [{ uri: 'cache' }] }) },
    'expo-file-system': { Paths: { cache: 'cache' }, File: class {
      uri = 'cache'; size = raw.length;
      create() {} write(body: string) { raw = body; } text() { return Promise.resolve(raw); }
    } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async () => {} },
    '@/lib/settingsExtras': extras,
    '@/lib/lyricOwner': { captureLyricOwner: (id: string) => () => id === profile },
    '@/store/auth': { profileScopeId: () => profile, useAuthStore: { getState: () => ({
      auth: profile === 'local' ? null : { username: profile, serverUrl: 'https://radio.example', password: 'secret' },
    }) } },
    '@/store/settings': { exportedSettings: () => ({ themeMode: 'dark' }),
      useSettings: { getState: () => ({ importSettings: () => restored.push('settings') }) } },
    '@/store/equalizer': { useEqualizer: { getState: () => eq } },
    '@/store/pins': { exportPins: async () => ({ 'folder:one': 1, 'playlist:tmp_pending': 2 }),
      importPins: async () => restored.push('pins') },
    '@/store/playlistOrganization': {
      exportPlaylistOrganization: async () => ({ groups: [{ id: 'one', name: 'Group' }],
        assignments: { a: 'one', tmp_pending: 'one' }, hidden: ['a'] }),
      mergePlaylistOrganization: async (_: string, value: extras.SavedLibrary) => {
        restored.push('folders'); return value.pins;
      },
    },
  };
  const api = {} as typeof import('../src/lib/settingsFile');
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/settingsFile.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: api, require: (name: string) => { assert.ok(Object.hasOwn(authorities, name), name); return authorities[name]; } });
  return { api, restored, read: () => raw, change: (id: string) => { profile = id; }, load: (body: object) => { raw = JSON.stringify(body); } };
}

test('sharing and preview keep credentials and unsynced IDs out, and recheck library ownership at confirmation', async () => {
  const h = harness();
  assert.ok(await h.api.shareSettingsFile());
  assert.doesNotMatch(h.read(), /listener|radio\.example|secret|tmp_pending/);
  const picked = await h.api.pickSettingsFile();
  assert.ok(picked?.library && picked?.equalizer);
  assert.equal(picked.library.folders[0].playlists.join(), 'a');
  assert.equal(picked.equalizer.bands[0].level, 400);
  assert.deepEqual(h.restored, []);
  h.change('other'); await h.api.applySettingsFile(picked);
  assert.deepEqual(h.restored, ['equalizer', 'settings']);
  h.restored.length = 0;
  h.change('listener'); await h.api.applySettingsFile(picked);
  assert.deepEqual(h.restored, ['folders', 'pins', 'equalizer', 'settings']);
  h.change('local'); await h.api.shareSettingsFile();
  assert.equal(JSON.parse(h.read()).library, undefined);
});

test('older preference-only files leave the equalizer and library untouched and newer formats are rejected', async () => {
  const h = harness();
  const old = { app: 'resonus-settings', format: 1, settings: { themeMode: 'system' } };
  h.load(old);
  await h.api.applySettingsFile((await h.api.pickSettingsFile())!);
  assert.deepEqual(h.restored, ['settings']);
  h.load({ ...old, format: 2 });
  await assert.rejects(h.api.pickSettingsFile());
});
