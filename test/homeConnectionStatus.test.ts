import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { create as createStore } from 'zustand';
import ts from 'typescript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const code = ts.transpileModule(
  readFileSync(new URL('../src/components/HomeConnectionStatus.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
).outputText;

test('Home shows server state and exposes downloaded songs and mode changes for the current account', async () => {
  const routes: unknown[] = [];
  const changes: string[] = [];
  const account = { username: 'demo' };
  const auth = createStore(() => ({
    auth: account as typeof account | null,
    offline: true,
    autoOffline: true,
    goOffline: async (automatic: boolean) => { changes.push(automatic ? 'automatic' : 'manual'); },
    goOnline: async () => { changes.push('online'); },
  }));
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'expo-router': { router: { push: (route: unknown) => routes.push(JSON.parse(JSON.stringify(route))) } },
    '@/components/Dialog': { Dialog: 'Dialog' },
    '@/components/glass': { GlassPressable: 'GlassPressable' },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/i18n': { useT: () => (key: string, vars?: { status: string }) => vars ? key.replace('{status}', vars.status) : key },
    '@/store/auth': { useAuthStore: auth },
    '@/store/toast': { useToast: { getState: () => ({ show: () => {} }) } },
    '@/theme': { colors: {} },
  };
  const exports: Record<string, React.ComponentType<{ ready: boolean; unreachable: boolean }>> = {};
  runInNewContext(code, { exports, require: (name: string) => dependencies[name] });
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(exports.HomeConnectionStatus, { ready: false, unreachable: false }));
  });
  const get = (type: string) => renderer.root.find((node) => node.type === type).props;
  try {
    assert.equal(get('GlassPressable').accessibilityLabel, 'Server status: Automatic offline mode');
    await act(async () => { get('GlassPressable').onPress(); });
    assert.equal(get('Dialog').visible, true);
    await act(async () => { get('Dialog').onConfirm(); });
    assert.deepEqual(routes, [{ pathname: '/browse/songs', params: { downloaded: '1' } }]);

    await act(async () => { get('GlassPressable').onPress(); });
    await act(async () => { get('Dialog').neutral.onPress(); });
    assert.deepEqual(changes, ['online']);

    await act(async () => { auth.setState({ offline: false, autoOffline: false }); });
    await act(async () => { get('GlassPressable').onPress(); });
    const acceptForOldAccount = get('Dialog').onConfirm;
    await act(async () => { auth.setState({ auth: { username: 'other' } }); });
    await act(async () => { acceptForOldAccount(); });
    assert.equal(routes.length, 1);
    await act(async () => { get('GlassPressable').onPress(); });
    await act(async () => { get('Dialog').neutral.onPress(); });
    assert.deepEqual(changes, ['online', 'manual']);

    await act(async () => { auth.setState({ auth: null, offline: true }); });
    assert.equal(renderer.toJSON(), null);
  } finally {
    await act(async () => { renderer.unmount(); });
  }
});
