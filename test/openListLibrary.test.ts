import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { untilAborted } from '../src/api/deadline';

function execute(file: string, imports: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(output, { exports, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    require(name: string) { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; },
  });
  return exports;
}

const row = (name: string, isDirectory = false) => ({ name, is_dir: isDirectory, size: 1024, modified: '2026-12-13T00:00:00Z', sign: 'transient-secret' });
const reply = (data: unknown, code = 200, status = 200) => new Response(JSON.stringify({ code, data, message: 'provider-private-message' }), { status });
const account = { name: 'Test OpenList', baseUrl: 'https://files.example.test/music-source/', root: '/资料库', username: 'test', password: 'test-secret' };

function harness(http: (url: string, init: RequestInit) => Promise<Response>) {
  const api = execute('api/openList.ts', { 'expo/fetch': { fetch: http }, './deadline': { untilAborted } });
  const database = new DatabaseSync(':memory:'), secrets = new Map<string, string>();
  const statement = (query: string, args: unknown[]) => ({ sql: database.prepare(query), args: (Array.isArray(args[0]) ? args[0] : args) as any[] });
  const handle = {
    execAsync: async (query: string) => { database.exec(query); },
    runAsync: async (query: string, ...args: unknown[]) => { const call = statement(query, args); return call.sql.run(...call.args); },
    getFirstAsync: async (query: string, ...args: unknown[]) => { const call = statement(query, args); return call.sql.get(...call.args); },
    getAllAsync: async (query: string, ...args: unknown[]) => { const call = statement(query, args); return call.sql.all(...call.args); },
    withExclusiveTransactionAsync: async (work: (db: unknown) => Promise<void>) => {
      database.exec('BEGIN');
      try { await work(handle); database.exec('COMMIT'); }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  };
  const library = execute('lib/openListLibrary.ts', {
    '@/api/openList': api, 'expo-sqlite': { openDatabaseAsync: async () => handle },
    'expo-crypto': { CryptoDigestAlgorithm: { SHA256: 'SHA256' },
      digestStringAsync: async (_: string, text: string) => createHash('sha256').update(text).digest('hex'), randomUUID },
    './storage': { getItem: async (key: string) => secrets.get(key) ?? null, setItemStrict: async (key: string, value: string) => { secrets.set(key, value); },
      deleteItem: async (key: string) => { secrets.delete(key); } },
  });
  return { api, library, secrets, database, close: () => database.close() };
}

test('OpenList authenticates without following redirects, renews expired tokens once, and omits provider errors and temporary URLs from listings', async () => {
  let login = 0, requests = 0, mode = 'renew';
  const h = harness(async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.match(url, /^https:\/\/files\.example\.test\/music-source\/api\//);
    if (url.endsWith('/auth/login')) {
      assert.deepEqual(JSON.parse(String(init.body)), { username: 'test', password: 'test-secret' });
      return reply({ token: `private-${++login}` });
    }
    requests++;
    if (mode === 'deny') return reply(null, 403, 403);
    if (mode === 'renew' && requests === 1) return reply(null, 401);
    assert.equal((init.headers as Record<string, string>).Authorization, `private-${login}`);
    assert.deepEqual(JSON.parse(String(init.body)), { path: '/资料库', password: '', page: 1, per_page: 100, refresh: false });
    return reply({ content: [row('Music.flac')], total: 1 });
  });
  try {
    const client = h.api.createOpenListClient(account.baseUrl, account.username, account.password);
    const result = await client.list(account.root, 1);
    assert.equal(result.items[0].path, '/资料库/Music.flac');
    assert.equal(result.hasMore, false);
    assert.doesNotMatch(JSON.stringify(result), /private|transient-secret/);
    assert.equal(login, 2);
    mode = 'deny';
    await assert.rejects(client.list(account.root, 1), (error: any) => error.code === 403 && !error.message.includes('private'));
    assert.equal(login, 2);
    assert.throws(() => h.api.createOpenListClient('https://user:pass@files.example.test/'), /Invalid OpenList address/);
    assert.throws(() => h.api.createOpenListClient('https://files.example.test/?token=hidden'), /Invalid OpenList address/);
  } finally { h.close(); }
});

test('OpenList pages directories, searches indexed audio by account and source, and resolves a fresh stream without persisting its signature', async () => {
  const rootRows = [row('演出', true), ...Array.from({ length: 104 }, (_unused, i) => row(`Track ${i}.flac`))];
  const calls: string[] = [];
  let stream = 0;
  const h = harness(async (url, init) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith('/auth/login')) return reply({ token: 'private-token' });
    if (url.endsWith('/fs/get')) {
      assert.equal(body.path, '/资料库/演出/录音.m4a');
      stream++;
      return reply(stream === 1
        ? { is_dir: false, raw_url: 'https://cdn.example.test/audio?token=provider-secret' }
        : { is_dir: false, raw_url: '', sign: 'demo+signature:2' });
    }
    calls.push(`${body.path}|${body.page}`);
    if (body.path === '/资料库/演出') return reply({ content: [row('录音.m4a'), row('video.mp4')], total: 2 });
    const start = (body.page - 1) * body.per_page;
    return reply({ content: rootRows.slice(start, start + body.per_page), total: rootRows.length });
  });
  try {
    const source = await h.library.saveOpenListSource('account-A', account);
    assert.equal(source.baseUrl, 'https://files.example.test/music-source');
    assert.equal(Object.hasOwn(source, 'password'), false);
    assert.deepEqual([...h.secrets.values()], ['test-secret']);
    const progress: number[] = [];
    assert.equal(await h.library.scanOpenListSource('account-A', source.id, undefined, (count: number) => progress.push(count)), 105);
    assert.deepEqual(calls, ['/资料库|1', '/资料库|1', '/资料库|2', '/资料库/演出|1']);
    assert.equal(progress.at(-1), 105);
    assert.equal((await h.library.searchOpenListTracks('account-A', 'video')).length, 0);
    assert.equal((await h.library.searchOpenListTracks('account-A', '%')).length, 0);
    assert.equal((await h.library.searchOpenListTracks('account-A', '录音', 10, 'another-source')).length, 0);
    assert.equal((await h.library.searchOpenListTracks('account-B', '录音')).length, 0);
    const [song] = await h.library.searchOpenListTracks('account-A', '演出', 10, source.id);
    assert.equal(song.title, '录音');
    assert.match(song.url, /^openlist:/);
    assert.equal(song.vod, true);
    await assert.rejects(h.library.resolveOpenListStream('account-B', song.url), /source is unavailable/);
    await assert.rejects(h.library.resolveOpenListStream('account-A', `openlist:${source.id}:${encodeURIComponent('/another/a.mp3')}`), /outside/);
    assert.equal(await h.library.resolveOpenListStream('account-A', song.url), 'https://cdn.example.test/audio?token=provider-secret');
    assert.equal(await h.library.resolveOpenListStream('account-A', song.url), 'https://files.example.test/music-source/d/%E8%B5%84%E6%96%99%E5%BA%93/%E6%BC%94%E5%87%BA/%E5%BD%95%E9%9F%B3.m4a?sign=demo%2Bsignature%3A2');
    for (const table of ['openlist_sources', 'openlist_tracks']) {
      assert.doesNotMatch(JSON.stringify(h.database.prepare(`SELECT * FROM ${table}`).all()), /secret|private-token/);
    }
    await h.library.removeOpenListSource('account-A', source.id);
    assert.equal(h.secrets.size, 0);
    assert.equal((await h.library.searchOpenListTracks('account-A', '录音')).length, 0);
    await assert.rejects(h.library.resolveOpenListStream('account-A', song.url), /source is unavailable/);
  } finally { h.close(); }
});

test('OpenList guest access skips login and failed, cancelled or incomplete rescans keep the last complete index', async () => {
  let mode = 'baseline';
  const h = harness(async (url, init) => {
    assert.equal((init.headers as Record<string, string>).Authorization, undefined);
    assert.match(url, /\/fs\/list$/);
    const body = JSON.parse(String(init.body));
    if (mode === 'baseline') return reply({ content: [row('Complete.mp3')], total: 1 });
    if (body.path === '/资料库/OfflineDir') return reply(null, 500);
    if (mode === 'incomplete') return reply({ content: body.page === 1 ? [row('Partial.mp3')] : [], total: 2 });
    return reply({ content: [row('Partial.mp3'), row('OfflineDir', true)], total: 2 });
  });
  try {
    const source = await h.library.saveOpenListSource('local', { ...account, username: undefined, password: undefined });
    assert.equal(h.secrets.size, 0);
    assert.equal(await h.library.scanOpenListSource('local', source.id), 1);
    mode = 'failed';
    await assert.rejects(h.library.scanOpenListSource('local', source.id), /request failed/);
    const controller = new AbortController();
    await assert.rejects(h.library.scanOpenListSource('local', source.id, controller.signal, () => controller.abort()), /cancelled/);
    mode = 'incomplete';
    await assert.rejects(h.library.scanOpenListSource('local', source.id), /Incomplete/);
    assert.equal((await h.library.searchOpenListTracks('local', 'Partial')).length, 0);
    assert.equal((await h.library.searchOpenListTracks('local', 'Complete')).length, 1);
    await h.library.clearOpenListProfile('local');
    assert.equal((await h.library.listOpenListSources('local')).length, 0);
  } finally { h.close(); }
});
