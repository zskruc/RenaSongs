import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';

const script = ts.transpileModule(readFileSync(new URL('../src/store/songCache.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function pending() {
  let resolve!: () => void;
  return { promise: new Promise<void>(r => { resolve = r; }), resolve };
}

function cache() {
  const started = pending(), write = pending(), rows = new Map<string, { id: string; uri: string }>();
  const auth = createStore(() => ({ auth: { username: 'owner' }, offline: false }));
  const imports: Record<string, unknown> = {
    'expo-file-system': { Paths: { availableDiskSpace: 2 ** 40 } },
    'expo-file-system/legacy': {
      documentDirectory: 'file:///test/', getInfoAsync: async () => ({ exists: true }),
      makeDirectoryAsync: async () => {}, downloadAsync: async () => ({ status: 200, headers: {} }),
    },
    zustand: { create: createStore },
    '@/lib/localLibrary': { hashKey: (v: string) => v }, '@/lib/idle': { whenIdle: () => {} },
    '@/lib/perfLog': { bump: () => {}, netTally: () => {} }, '@/lib/serverUrls': { primaryUrl: () => '' },
    '@/lib/songCacheDb': {
      allRows: async () => [...rows.values()],
      remove: async (_: string, arr: { id: string; uri: string }[]) =>
        arr.forEach(({ id, uri }) => { if (rows.get(id)?.uri === uri) rows.delete(id); }),
      reclaim: async () => 0, beginDraft: async () => {},
      insert: async (_: string, row: { id: string; uri: string }) => {
        started.resolve(); await write.promise; rows.set(row.id, row);
      },
    },
    './auth': { useAuthStore: auth },
    './settings': { useSettings: createStore(() => ({ songCache: true, songCacheLimitGb: 1 })) },
    './networkType': { useNetworkType: createStore(() => ({ cellular: false })) },
    './downloads': { fileSize: async () => 100, fileUrlFor: () => ({ url: 'noop', ext: 'mp3' }),
      header: () => '', isErrorBody: () => false, useDownloads: createStore(() => ({ files: {} })) },
  };
  const out: Record<string, any> = {};
  runInNewContext(script, { exports: out, require: (id: string) => imports[id] });
  return { auth, rows, write, started, state: out.useSongCache.getState };
}

test('clear drains the outstanding cache commit before confirming, even when the visible snapshot is empty', async () => {
  for (const previous of [true, false]) {
    const h = cache();
    if (previous) h.rows.set('old', { id: 'old', uri: 'file:///test/previous' });
    await h.state().hydrate();
    h.state().want([{ id: 'next', title: 'next' }], () => ({ bitRate: 0, format: '' }));
    await h.started.promise;
    const clearing = h.state().clear();
    h.write.resolve(); await clearing;
    await h.state().hydrate();
    assert.equal(h.rows.size, 0);
    assert.deepEqual(Object.keys(h.state().entries), []);
  }
});

test('a profile switch while draining a cache write never clears the next account', async () => {
  const h = cache(); await h.state().hydrate();
  h.state().want([{ id: 'next', title: 'next' }], () => ({ bitRate: 0, format: '' }));
  await h.started.promise;
  const clearing = h.state().clear();
  h.auth.setState({ auth: { username: 'new' } });
  h.write.resolve(); await assert.rejects(clearing, /owner changed/);
  assert.equal(h.rows.size, 1);
  assert.deepEqual(Object.keys(h.state().entries), []);
});

test('cache trim evicts the least recently played copy and preserves the current playback window', async () => {
  const h = cache();
  for (const [playedAt, id] of ['playing', 'old', 'new'].entries()) {
    const row = { id, uri: 'file:///test/' + id, bytes: 500 * 1024 ** 2, playedAt };
    h.rows.set(id, row);
  }
  await h.state().hydrate();
  h.state().want([{ id: 'playing', title: 'playing' }], () => ({ bitRate: 0, format: '' }));
  await h.state().trim(); await h.state().hydrate();
  assert.deepEqual(Object.keys(h.state().entries).sort(), ['new', 'playing']);
  assert.deepEqual([...h.rows.keys()].sort(), ['new', 'playing']);
});
