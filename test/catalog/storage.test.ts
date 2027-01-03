import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { maintainCatalog, maintainOpenDb } from '../../src/lib/catalog/maintenance';
import * as paths from '../../src/lib/downloadFiles';

type Handle = Parameters<typeof maintainOpenDb>[0];
test('maintenance skips transactions, a busy checkpoint and old databases, and limits page reclamation', async () => {
  let transaction = true, busy = 0, mode = 2, free = 800, owner = true;
  const calls: string[] = [];
  const db = {
    isInTransactionAsync: async () => transaction,
    getFirstAsync: async (sql: string) => {
      calls.push(sql);
      return { busy, log: 7, checkpointed: 7, auto_vacuum: mode, freelist_count: free };
    },
    execAsync: async (sql: string) => { calls.push(sql); },
  } as unknown as Handle;
  const run = () => maintainOpenDb(db, () => owner);
  await run(); assert.equal(calls.length, 0);
  transaction = false; busy = 1;
  await run(); assert.deepEqual(calls, ['PRAGMA wal_checkpoint(PASSIVE)']);
  busy = 0; mode = 0;
  await run(); assert.equal(calls.some(c => c.includes('incremental_vacuum')), false);
  mode = 2; free = 128; await run();
  assert.equal(calls.some(c => c.includes('incremental_vacuum')), false);
  free = 512; await run(); owner = false; await run();
  assert.deepEqual(calls.filter(c => c.includes('incremental_vacuum')), ['PRAGMA incremental_vacuum(128)']);
});

test('same-day startup and foreground deduplicate across launches; failure or owner change is not persisted', async () => {
  let time = 1234567, tasks = 0, active = true;
  const timestamps = new Map<string, string>();
  const db = { isInTransactionAsync: async () => true } as Handle;
  const run = (profile: string, operation?: () => void) => maintainCatalog({
    profile, current: () => active, now: () => time, opened: () => [Promise.resolve(db)],
    read: async key => timestamps.get(key) ?? null,
    write: async (key, value) => { timestamps.set(key, value); },
    tidy: async () => { tasks++; operation?.(); },
  });
  await Promise.all([run('A'), run('A')]); await run('A');
  assert.equal(tasks, 1);
  await run('B', () => { active = false; }); active = true;
  await assert.rejects(run('B', () => { throw new Error('inaccessible'); }));
  assert.equal(timestamps.size, 1);
  await run('B'); assert.equal(timestamps.size, 2);
  time += 86_400_000; await run('A'); assert.equal(tasks, 5);
});

test('cache journal retries failed unlinks, never follows foreign paths, and protects committed or replaced songs', async t => {
  const raw = new DatabaseSync(':memory:'); t.after(() => raw.close());
  const dir = 'file:///cache/A/', old = dir + 'files/abc.mp3', fresh = dir + 'files/abc-2.mp3';
  const deletes: string[] = []; let fail = true;
  const sqlite = {
    execAsync: async (sql: string) => raw.exec(sql),
    getAllAsync: async (sql: string, params: SQLInputValue[] = []) => raw.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, params: SQLInputValue[] = []) => raw.prepare(sql).get(...params) ?? null,
    runAsync: async (sql: string, params: SQLInputValue[] = []) => raw.prepare(sql).run(...params),
    closeAsync: async () => {},
  };
  const imports: Record<string, unknown> = {
    'expo-file-system/legacy': { makeDirectoryAsync: async () => {}, deleteAsync: async (file: string) => {
      if (fail) throw new Error('busy');
      deletes.push(file);
    } },
    './downloadFiles': paths,
    'expo-sqlite': { openDatabaseAsync: async () => sqlite },
  };
  const db = {} as typeof import('../../src/lib/songCacheDb');
  runInNewContext(ts.transpileModule(readFileSync(new URL('../../src/lib/songCacheDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: db, require: (id: string) => imports[id] });
  const put = async (uri: string) => {
    await db.beginDraft(dir, uri);
    await db.insert(dir, { id: 'song', uri, bytes: 42, playedAt: 1, cachedAt: 0,
      song: { id: 'song', title: 'song' } });
  };
  await put(old); await put(fresh);
  await db.remove(dir, [{ id: 'song', uri: old }], () => true);
  assert.equal((await db.allRows(dir))[0].uri, fresh);
  assert.equal(await db.reclaim(dir, () => true), 1);
  await db.closeCacheDb(dir);
  await db.allRows(dir);
  fail = false;
  await db.reclaim(dir, () => true);
  assert.deepEqual(deletes, [old]);
  const draft = dir + 'files/abc-3.mp3';
  await db.beginDraft(dir, draft);
  const mark = raw.prepare('INSERT INTO cache_reclaim(uri) VALUES(?)');
  mark.run(fresh); mark.run('file:///downloads/B/files/abc.mp3'); mark.run(dir + 'files/../abc.mp3');
  await db.reclaim(dir, uri => uri !== draft); assert.deepEqual(deletes, [old]);
  assert.equal(await db.reclaim(dir, () => true), 2);
  assert.deepEqual(deletes, [old, draft]);
  await assert.rejects(db.remove(dir, [{ id: 'song', uri: fresh }], () => false));
  assert.equal((await db.allRows(dir)).length, 1);
});

test('overlapping multi-library counts keep the old account out of the new account', async () => {
  const { libraryPages } = await import('../helpers/libraryPages');
  const saved = new Map<string, string>();
  let enter!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { enter = resolve; });
  const old = new Promise<void>(resolve => { release = resolve; });
  const api = libraryPages({
    '@/lib/localLibrary': { hashKey: (name: string) => name },
    '@/store/libraries': { profileKeyOf: (a: { username: string }) => a.username },
    '@/lib/storage': { getItem: async () => null, setItem: async (k: string, v: string) => saved.set(k, v) },
    './backend': { getArtists: async (a: { username: string }) => {
      if (a.username === 'A') { enter(); await old; return [{ albumCount: 6 }]; }
      return [{ albumCount: 13 }];
    } },
  });
  const auth = (username: string) => ({ username }) as Parameters<typeof api.randomDepths>[0];
  const pending = api.randomDepths(auth('A'), ['music'], 10);
  await started;
  await api.randomDepths(auth('B'), ['music'], 10);
  release(); await pending;
  await api.randomDepths(auth('B'), ['music'], 10);
  assert.equal(JSON.parse(saved.get('resonus.librarySizes.B')!).music.count, 13);
  assert.equal(saved.has('resonus.librarySizes.A'), false);
});
