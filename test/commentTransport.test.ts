import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { untilAborted } from '../src/api/deadline';
import * as policy from '../src/lib/songComments';

type Api = typeof import('../src/api/comments');
type Request = { method: string; credentials: string; redirect: string; headers: Record<string, string>; signal: AbortSignal };
type ResponseFactory = () => unknown;
const source = ts.transpileModule(readFileSync(new URL('../src/api/comments.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const MAX_BYTES = 2 * 1024 * 1024;
const first: policy.CommentServer = { id: 'one', name: 'One', enabled: true,
  url: 'https://one.example/comments?token=fake-query', authorization: 'Bearer fake-auth', headers: { 'X-Token': 'fake-header' } };
const second: policy.CommentServer = { id: 'two', name: 'Two', enabled: true, url: 'https://two.example/comments' };
const query = { title: '模拟曲目', artist: 'Example', duration: 123 };
const page = (content = 'hello') => JSON.stringify({ comments: [{ id: '1', content }], hasMore: false });
const pending = () => new Promise<never>(() => {});
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const bytes = (text: string) => new TextEncoder().encode(text);
const fakeResponse = (body: string, status = 200, length?: number) => ({
  ok: status >= 200 && status < 300,
  status,
  redirected: false,
  headers: { get: (name: string) => name.toLowerCase() === 'content-length' && length !== undefined ? String(length) : null },
  text: async () => body,
});

function stream(chunks: Uint8Array[], stall = false) {
  let index = 0, cancelled = false;
  const reader = {
    read: async () => {
      if (index < chunks.length) return { done: false, value: chunks[index++] };
      return stall ? pending() : { done: true };
    },
    cancel: async () => { cancelled = true; },
  };
  return {
    response: { ...fakeResponse(''), body: { getReader: () => reader } },
    cancelled: () => cancelled,
    consumed: () => index,
  };
}

// Only the clock, offline switch and native transport are mocked. Each VM has
// a fresh instance of the production cache, parsing and deadline code.
function harness(...responses: ResponseFactory[]) {
  const calls: { url: string; options: Request }[] = [];
  let offline = false, now = 0, serial = 0;
  const timers = new Map<number, { run: () => void; ms: number }>();
  const deps: Record<string, unknown> = {
    'expo/fetch': { fetch: async (url: string, options: Request) => {
      calls.push({ url, options });
      const reply = responses.shift();
      if (!reply) throw new Error('Unplanned network call');
      return reply();
    } },
    '@/api/netGate': { isManualOffline: () => offline },
    '@/api/deadline': { untilAborted },
    '@/lib/songComments': policy,
  };
  const exports = {} as Api;
  runInNewContext(source, {
    exports, AbortController, TextEncoder, TextDecoder, Date: { now: () => now },
    require(name: string) { assert.ok(Object.hasOwn(deps, name), name); return deps[name]; },
    setTimeout(run: () => void, ms: number) { timers.set(++serial, { run, ms }); return serial; },
    clearTimeout(id: number) { timers.delete(id); },
  });
  return { api: exports, calls, timers, offline: () => { offline = true; }, advance: (ms: number) => { now += ms; },
    expire: () => {
      assert.equal(timers.size, 1);
      const [timer] = timers.values();
      assert.equal(timer.ms, 12_000);
      timer.run();
    },
    read: (signal = new AbortController().signal) => exports.fetchComments(first, query, 'hot', 1, undefined, signal),
    load: (servers = [first, second], key = 'song', refresh = false, signal = new AbortController().signal) =>
      exports.firstCommentPage(key, servers, query, 'hot', signal, refresh),
  };
}

test('explicit requests send no ambient credentials, disallow redirects and preserve the cursor on the same host', async () => {
  const data = bytes(page('中文🎹'));
  const split = data.indexOf(0xf0) + 1;
  const body = stream([data.slice(0, split), data.slice(split)]);
  const h = harness(() => body.response);
  const control = new AbortController();
  const result = await h.api.fetchComments(first, query, 'latest', 2, 'opaque + /?', control.signal);
  assert.equal(result.comments[0].content, '中文🎹');
  assert.equal(body.consumed(), 2);
  assert.equal(h.calls.length, 1);
  const { url, options } = h.calls[0];
  const parsed = new URL(url);
  assert.equal(parsed.hostname, 'one.example');
  assert.equal(parsed.searchParams.get('cursor'), 'opaque + /?');
  assert.equal(parsed.searchParams.get('page'), '2');
  assert.equal(options.method, 'GET');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer fake-auth');
  assert.equal(options.headers['X-Token'], 'fake-header');
  assert.equal(control.signal.aborted, false, 'cleanup cannot cancel a caller-owned signal');
  assert.equal(h.timers.size, 0);
});

test('one deadline covers stuck headers, native text and a partially read stream even when abort is ignored', async () => {
  const partial = stream([bytes('{"comments":')], true);
  for (const response of [pending, () => ({ ...fakeResponse(''), text: pending }), () => partial.response]) {
    const h = harness(response);
    const read = h.read();
    await tick();
    h.expire();
    await assert.rejects(read, /Could not load comments/);
    assert.ok(h.calls[0].options.signal.aborted);
    assert.equal(h.timers.size, 0);
  }
  assert.equal(partial.consumed(), 1);
  assert.equal(partial.cancelled(), true);
});

test('cancellation during the body closes the reader, never tries the next provider and cannot cache a result', async () => {
  const partial = stream([bytes('{"comments":')], true);
  const h = harness(() => partial.response, () => fakeResponse(page('retry')));
  const control = new AbortController();
  const loading = h.load([first, second], 'song', false, control.signal);
  await tick();
  control.abort();
  await assert.rejects(loading, /Comments unavailable/);
  assert.equal(partial.cancelled(), true);
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.size, 0);
  assert.equal((await h.load())?.data.comments[0].content, 'retry');
  assert.equal(h.calls.length, 2);
});

test('pre-aborted requests and manual offline mode skip dispatch, including on a warm cache', async () => {
  const h = harness(() => fakeResponse(page()));
  await h.load();
  const control = new AbortController();
  control.abort();
  await assert.rejects(h.read(control.signal), /Comments unavailable/);
  await assert.rejects(h.load([first], 'song', false, control.signal), /Comments unavailable/);
  h.offline();
  await assert.rejects(h.read(), /Comments unavailable/);
  await assert.rejects(h.load(), /Comments unavailable/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.size, 0);
});

test('manual offline mode entered during a native read rejects the late result and blocks fallback', async () => {
  let resolve!: (body: string) => void;
  const body = new Promise<string>(done => { resolve = done; });
  const h = harness(() => ({ ...fakeResponse(''), text: () => body }));
  const loading = h.load();
  await tick();
  h.offline();
  resolve(page());
  await assert.rejects(loading, /Comments unavailable/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.size, 0);
});

test('redirects, HTML, malformed JSON, unrecognized payloads, HTTP errors and native errors never expose secrets', async () => {
  const secret = 'one.example?token=fake-query Bearer fake-auth X-Token=fake-header';
  for (const response of [
    () => ({ ...fakeResponse(page()), redirected: true }),
    () => fakeResponse(page(), 302),
    () => fakeResponse('<!DOCTYPE html><body>' + secret),
    () => fakeResponse('{"error":' + secret),
    () => fakeResponse(JSON.stringify({ error: secret })),
    () => fakeResponse(secret, 401),
    () => { throw new Error(secret); },
    () => ({ ...fakeResponse(''), text: async () => { throw new Error(secret); } }),
  ]) {
    const h = harness(response);
    await assert.rejects(h.read(), (error: Error) => {
      assert.equal(error.message, 'Could not load comments');
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(error.stack ?? '', /one\.example|fake-(query|auth|header)/);
      return true;
    });
    assert.equal(h.calls.length, 1);
    assert.equal(h.timers.size, 0);
  }
});

test('size limit counts UTF-8 bytes from declared length, actual chunks and text fallback', async () => {
  let touched = false;
  const oversized = stream([bytes(page()), new Uint8Array(MAX_BYTES).fill(32), bytes(' ')]);
  const h = harness(
    () => ({ ...fakeResponse('', 200, MAX_BYTES + 1), text: async () => { touched = true; return page(); } }),
    () => oversized.response,
    () => fakeResponse(JSON.stringify({ comments: [{ content: 'ok' }], padding: '字'.repeat(700_000) }), 200, 1),
    () => fakeResponse(page().padEnd(MAX_BYTES), 200, MAX_BYTES),
  );
  for (let i = 0; i < 3; i++) await assert.rejects(h.read(), /Could not load comments/);
  assert.equal(touched, false);
  assert.equal(oversized.consumed(), 2);
  assert.equal(oversized.cancelled(), true);
  assert.equal((await h.read()).comments.length, 1);
});

test('204, 404, whitespace and empty pages are empty matches, and the text fallback accepts BOM-prefixed JSON', async () => {
  const h = harness(() => fakeResponse('ignored', 204), () => fakeResponse('ignored', 404),
    () => fakeResponse('   '), () => fakeResponse('{"total":0}'), () => fakeResponse('\uFEFF' + page()));
  for (let i = 0; i < 4; i++) assert.equal(h.api.commentCount(await h.read()), 0);
  assert.equal(h.api.commentCount(await h.read()), 1);
});

test('automatic selection skips disabled providers, falls through failure or empty, and accepts hot-only results', async () => {
  const disabled = { ...first, enabled: false, id: 'off' };
  for (const response of [() => fakeResponse('[]'), () => fakeResponse('not available', 503)]) {
    const h = harness(response, () => fakeResponse('{"hotComments":[{"content":"hot"}]}'));
    const result = await h.load([disabled, first, second]);
    assert.equal(result?.serverId, 'two');
    assert.equal(result?.data.hotComments[0].content, 'hot');
    assert.deepEqual(h.calls.map(call => new URL(call.url).hostname), ['one.example', 'two.example']);
    assert.equal(h.calls[1].options.headers.Authorization, undefined);
    assert.equal(h.calls[1].options.headers['X-Token'], undefined);
  }
});

test('manual selection is a single-candidate request, without another server’s cached page or fallback', async () => {
  const h = harness(() => fakeResponse(page('auto')), () => fakeResponse('[]'),
    () => fakeResponse('error', 503), () => fakeResponse(page('selected')));
  assert.equal((await h.load())?.serverId, 'one');
  assert.equal(await h.load([second]), undefined);
  await assert.rejects(h.load([second]), /Comments unavailable/);
  assert.equal((await h.load([second]))?.serverId, 'two');
  assert.deepEqual(h.calls.map(call => new URL(call.url).hostname), ['one.example', 'two.example', 'two.example', 'two.example']);
});

test('first-page cache honors explicit refresh, ten-minute expiry, empty refresh and profile clearing', async () => {
  const h = harness(...['first', 'fresh', 'expired', '', 'refilled', 'cleared'].map(value => () => fakeResponse(value ? page(value) : '[]')));
  const load = async (refresh = false) => (await h.load([first], 'song', refresh))?.data.comments[0].content;
  assert.equal(await load(), 'first');
  assert.equal(await load(), 'first');
  assert.equal(await load(true), 'fresh');
  h.advance(599_999);
  assert.equal(await load(), 'fresh');
  h.advance(1);
  assert.equal(await load(), 'expired');
  assert.equal(await load(true), undefined);
  assert.equal(await load(), 'refilled');
  h.api.clearCommentCache();
  assert.equal(await load(), 'cleared');
  assert.equal(h.calls.length, 6);
});

test('first-page cache keeps 24 recent entries and promotes a hit before evicting', async () => {
  const h = harness(...Array.from({ length: 26 }, (_, i) => () => fakeResponse(page(String(i)))));
  for (let i = 0; i < 24; i++) await h.load([first], String(i));
  await h.load([first], '0');
  await h.load([first], '24');
  assert.equal((await h.load([first], '0'))?.data.comments[0].content, '0');
  assert.equal((await h.load([first], '1'))?.data.comments[0].content, '25');
  assert.equal(h.calls.length, 26);
});
