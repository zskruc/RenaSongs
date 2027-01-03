import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { metadataJobSummary } from '../src/lib/metadata/jobs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const source = readFileSync(new URL('../src/components/metadata/MetadataTaskHistory.tsx', import.meta.url), 'utf8');
const script = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const task = (title: string, updatedAt: number, status: string) => ({ id: title, title, updatedAt, createdAt: 1, status });

async function history() {
  const events: string[] = [];
  let finish!: () => void;
  const worker = new Promise<void>((resolve) => { finish = resolve; });
  function store(source: string) {
    const state = {
      jobs: [] as ReturnType<typeof task>[], ready: true, error: '',
      stop: async (id: string) => { events.push(source + ':stop:' + id); },
      resume: async (id: string) => { events.push(source + ':resume:' + id); await worker; },
      hydrate: async () => { events.push(source + ':hydrate'); },
    };
    return Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state });
  }
  const bulk = store('bulk'), single = store('single');
  const exports: Record<string, any> = {};
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX,
    'react-native': { ActivityIndicator: 'Spinner', Pressable: 'Press', Text: 'Text', View: 'View', StyleSheet: { create: (s: any) => s } },
    'expo-router': { router: { push: ({ pathname, params }: any) => events.push(pathname + ':' + params.id) } },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/SettingsUI': { SettingRow: 'Row', SettingsGroup: 'Group', settingsStyles: {} },
    '@/theme': { useTheme: () => ({}) },
    '@/i18n': { useT: () => (s: string, vars: any) => s.replace('{n}', String(vars?.n)) },
    '@/store/metadataBulk': { useMetadataBulk: bulk }, '@/store/metadataScraping': { useMetadataScraping: single },
    '@/lib/metadata/repository': { metadataOperation: () => ({ current: () => true }) },
    '@/lib/metadata/jobs': { metadataJobSummary }, '@/lib/metadata/runLock': { metadataRunIsBusy: () => false },
    '@/store/toast': { useToast: { getState: () => ({ show: (text: string) => events.push(text) }) } },
  };
  runInNewContext(script, { exports, require: (name: string) => deps[name] });
  const draw = () => React.createElement(exports.MetadataTaskHistory.type);
  let root!: ReactTestRenderer;
  await act(async () => { root = create(draw()); });
  const props = (type: string) => root.root.findAllByType(type as any).map((n) => n.props);
  return { bulk: bulk.getState(), single: single.getState(), props, events,
    rerender: () => act(async () => root.update(draw())), dispose: () => act(async () => { finish(); root.unmount(); }) };
}

test('combines both histories by recency, keeps all tasks reachable and never auto-starts work', async () => {
  const h = await history();
  try {
    assert.equal(h.props('Row')[0].label, 'No metadata tasks yet');
    const scan = { ...task('catalog', 8, 'running'), counts: { scanned: 152 }, enumerationDone: false };
    const done = { ...task('manual', 9, 'completed'), items: [{ status: 'review' }] };
    h.bulk.jobs = [scan, { ...scan, ...task('old', 1, 'cancelled') }];
    h.single.jobs = [done, { ...done, ...task('other', 2, 'completed') }];
    await h.rerender();
    const links = () => h.props('Press').filter(p => p.accessibilityValue);
    assert.deepEqual(links().map(p => p.accessibilityLabel), ['manual', 'catalog', 'other']);
    assert.match(links()[0].accessibilityValue.text, /1\/1.*1 need review/);
    assert.match(links()[1].accessibilityValue.text, /Scanned 152 songs/);
    await act(async () => h.props('Row')[0].onPress());
    assert.equal(links().length, 4);
    assert.deepEqual(h.events, []);
    links()[0].onPress(); links()[1].onPress();
    assert.deepEqual(h.events, ['/metadata/task:manual', '/metadata/bulk-task:catalog']);
    h.bulk.jobs = [];
    links()[1].onPress();
    assert.equal(h.events.length, 2, 'a task from a retired profile cannot open');
  } finally { await h.dispose(); }
});

test('resuming once immediately permits pause when running even while the resume promise is unsettled', async () => {
  const h = await history();
  try {
    const job = { ...task('mix', 3, 'paused'), items: [{ status: 'pending' }] };
    h.single.jobs = [job];
    await h.rerender();
    const resume = h.props('Press').find(p => p.accessibilityLabel === 'Resume task')!.onPress;
    await act(async () => { resume(); resume(); });
    assert.deepEqual(h.events, ['single:resume:mix']);
    h.single.jobs = [{ ...job, status: 'running' }];
    await h.rerender();
    await act(async () => h.props('Press').find(p => p.accessibilityLabel === 'Pause task')!.onPress());
    assert.deepEqual(h.events, ['single:resume:mix', 'single:stop:mix']);
  } finally { await h.dispose(); }
});
