import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import * as listeningTools from '@/lib/listeningTools';
import * as savedQueue from '@/lib/savedQueue';

test('SQLite history survives index changes, can undo deletion and stays scoped to the active account', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).run(...args),
    getFirstAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).all(...args),
    withTransactionAsync: async (work: () => Promise<void>) => {
      sqlite.exec('BEGIN');
      try { await work(); sqlite.exec('COMMIT'); } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  const auth = createStore(() => ({ auth: { account: 'first-account' }, offline: false, offlineSource: null }));
  const modules: Record<string, unknown> = {
    'expo-sqlite': { openDatabaseAsync: async () => db },
    'expo-crypto': { CryptoDigestAlgorithm: { SHA256: 'sha256' },
      digestStringAsync: async (_algorithm: string, value: string) => createHash('sha256').update(value).digest('hex') },
    zustand: { create: createStore }, '@/lib/listeningTools': listeningTools, '@/lib/savedQueue': savedQueue,
    './auth': { useAuthStore: auth, profileScopeId: () => auth.getState().auth.account },
  };
  const source = readFileSync(new URL('../src/store/savedQueues.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const store = {} as typeof import('@/store/savedQueues');
  runInNewContext(code, { exports: store, require: (name: string) => modules[name] });
  const scope = store.savedQueueScope()!;
  const base = { queue: [{ id: 'first', title: 'First' }, { id: 'other', title: 'Other' }], space: 'music' as const,
    shuffle: false, repeat: 'off' as const, speed: 1, queueDealt: false, source: 'Album', sourceHref: '/album/1' };
  const snapshot = savedQueue.savedQueueSnapshot({ ...base, index: 0, positionSec: 10 })!;
  const next = savedQueue.savedQueueSnapshot({ ...base, index: 1, positionSec: 25 })!;
  assert.equal(await store.writeSavedQueue(scope, 'id', '/album/1', snapshot), true);
  assert.equal(store.useSavedQueues.getState().entries[0].currentSong.id, 'first');
  const undo = store.useSavedQueues.getState().remove('id');
  assert.ok(undo);
  assert.equal(await store.writeSavedQueue(scope, 'id', '/album/1', next), false);
  await store.writeSavedQueuePosition(scope, 'id', 30);
  assert.equal(await store.readSavedQueue('id'), undefined);
  undo();
  assert.equal((await store.readSavedQueue('id'))?.position, 10);
  assert.equal(await store.writeSavedQueue(scope, 'id', '/album/1', next), true);
  assert.equal((await store.readSavedQueue('id'))?.index, 1);
  await store.writeSavedQueuePosition(scope, 'id', 46);
  assert.equal((await store.readSavedQueue('id'))?.position, 46);
  assert.equal(store.useSavedQueues.getState().entries[0].songCount, 2);

  const mix = savedQueue.savedQueueSnapshot({ ...base, index: 0, positionSec: 52, source: 'Mix of First',
    sourceHref: null, radioMode: true, radioSeed: { ...base.queue[0], localUri: 'file:///private/seed' },
    queue: [base.queue[0], { ...base.queue[1], queued: true }], queuedCount: 1 })!;
  assert.equal(await store.writeSavedQueue(scope, 'mix', 'mix', mix, true), true);
  const restoredMix = await store.readSavedQueue('mix');
  assert.equal(restoredMix?.radioMode, true);
  assert.equal(restoredMix?.radioSeed?.id, 'first');
  assert.equal(restoredMix?.source, 'Mix of First');
  assert.equal(restoredMix?.nextCount, 1);
  assert.deepEqual(Array.from(restoredMix?.trackOrigins ?? []), [null, 'queued']);
  assert.doesNotMatch(JSON.stringify(restoredMix), /file:\/\/\/private/);

  const pending = store.useSavedQueues.getState().load();
  auth.setState({ auth: { account: 'second-account' } });
  assert.equal(store.useSavedQueues.getState().entries.length, 0);
  await pending;
  assert.equal(await store.readSavedQueue('id'), undefined);
  assert.equal(await store.writeSavedQueue(scope, 'id', '/album/1', snapshot), false);
  const storedScopes = sqlite.prepare('SELECT scope FROM saved_queues').all() as { scope: string }[];
  assert.match(storedScopes[0].scope, /^[0-9a-f]{64}$/);
  await store.clearSavedQueuesProfile('first-account');
  auth.setState({ auth: { account: 'first-account' } });
  assert.equal(await store.readSavedQueue('id'), undefined);
  sqlite.close();
});
