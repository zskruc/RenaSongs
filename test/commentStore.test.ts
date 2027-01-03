import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore, type StateCreator } from 'zustand/vanilla';

import type { Song } from '../src/api/subsonic';
import { songContentKind } from '../src/lib/contentKind';
import { hashKey } from '../src/lib/hashKey';
import { buildCommentRequest, validateCommentServer, type CommentQuery, type CommentServer } from '../src/lib/songComments';

const code = ts.transpileModule(readFileSync(new URL('../src/store/songComments.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const song: Song = { id: '1', title: '  Test  ', artist: ' Artist ', album: ' Record ', duration: 200.8 };
const first: CommentServer = {
  id: 'first', name: 'Local', enabled: true, url: 'https://comments.example.invalid/private?key=fake%2Btest',
  authorization: 'Custom demo', headers: { 'X-Example': 'synthetic' },
};
const second: CommentServer = { id: 'second', name: 'Backup', enabled: false, url: 'https://other.example.invalid/comments' };
const A = 'https://music.example.invalid|A';
const B = 'https://music.example.invalid|B';

function barrier() {
  let entered!: () => void, release!: () => void;
  const waiting = new Promise<void>((resolve) => { entered = resolve; });
  const ready = new Promise<void>((resolve) => { release = resolve; });
  return { waiting, release, block: () => { entered(); return ready; } };
}

/** Run the production code with a separate in-memory keychain and auth store
 * per test. No native storage, network client or real account is loaded. */
function harness(disk = new Map<string, string>()) {
  const auth = createStore(() => ({ scope: A, offline: false, autoOffline: false, offlineSource: 'library' }));
  const requests: { server: CommentServer; query: CommentQuery; signal: AbortSignal }[] = [];
  const writes: string[] = [];
  let cleared = 0;
  const control = {
    readFails: false, writeFails: false,
    read: undefined as ReturnType<typeof barrier> | undefined,
    write: undefined as ReturnType<typeof barrier> | undefined,
    fetch: undefined as ReturnType<typeof barrier> | undefined,
    total: undefined as number | undefined,
  };
  function create<T>(initializer: StateCreator<T>) {
    const store = createStore(initializer);
    return Object.assign(<R>(select: (state: T) => R) => select(store.getState()), store);
  }
  const modules: Record<string, unknown> = {
    zustand: { create },
    'expo-secure-store': {
      async getItemAsync(key: string) {
        const value = disk.get(key) ?? null;
        await control.read?.block();
        if (control.readFails) throw new Error(first.url);
        return value;
      },
      async setItemAsync(key: string, value: string) {
        await control.write?.block();
        if (control.writeFails) throw new Error(first.url);
        writes.push(key);
        disk.set(key, value);
      },
      async deleteItemAsync(key: string) { disk.delete(key); },
    },
    '@/api/comments': {
      clearCommentCache: () => { cleared++; },
      commentCount: (page: { comments: number[]; hotComments: number[] }) => page.comments.length + page.hotComments.length,
      fetchComments: async (server: CommentServer, query: CommentQuery, sort: string, page: number, cursor: unknown, signal: AbortSignal) => {
        assert.equal(sort, 'hot');
        assert.equal(page, 1);
        assert.equal(cursor, undefined);
        requests.push({ server, query, signal });
        // Deliberately allow an aborted transport to deliver a late reply.
        await control.fetch?.block();
        return { total: control.total, comments: [1, 2], hotComments: [3] };
      },
    },
    '@/store/auth': { profileScopeId: () => auth.getState().scope, useAuthStore: auth },
    '@/lib/hashKey': { hashKey }, '@/lib/contentKind': { songContentKind }, '@/lib/songComments': { validateCommentServer },
  };
  const mod = {} as typeof import('../src/store/songComments');
  runInNewContext(code, { exports: mod, AbortController, require: (id: string) => {
    assert.ok(Object.hasOwn(modules, id), 'Unexpected dependency ' + id);
    return modules[id];
  } });
  return { ...mod, auth, disk, requests, writes, control, cleared: () => cleared, state: mod.useSongComments.getState };
}

test('music eligibility excludes missing titles, URL sources, podcasts and audiobooks, retaining offline music', async () => {
  const h = harness();
  for (const invalid of [undefined, null, { ...song, title: '  ' }, { ...song, url: 'https://radio.example.invalid/' },
    { ...song, podcastChannelId: 'rss' }, { ...song, genre: '播客' }, { ...song, genre: 'Audiobook' },
    { ...song, mediaKind: 'audiobook' as const }, { ...song, mediaKind: 'podcast' as const }]) {
    assert.equal(h.canShowComments(invalid), false);
    if (invalid) await assert.rejects(h.probeComments(first, invalid));
  }
  assert.equal(h.canShowComments({ ...song, localUri: 'file:///test.mp3' }), true);
  assert.equal(h.canShowComments({ ...song, genre: 'Audiobook', mediaKind: 'music' }), true);
  assert.equal(h.requests.length, 0);
});

test('server priority, disabled flags and complete addresses round trip with no implicit requests', async () => {
  const h = harness();
  await h.hydrateComments();
  assert.equal(h.state().servers.length, 0);
  await h.saveCommentServers([second, first]);
  assert.equal(h.cleared(), 1);
  assert.equal(h.disk.size, 1);
  assert.ok(!h.writes[0].includes(A) && !h.writes[0].includes('private'));
  const relaunched = harness(h.disk);
  await relaunched.hydrateComments();
  assert.deepEqual(JSON.parse(JSON.stringify(relaunched.state().servers)), [second, first]);
  await relaunched.saveCommentServers([{ ...first, enabled: false }, second]);
  assert.ok(relaunched.state().servers.every((server) => !server.enabled));
  assert.equal(h.requests.length + relaunched.requests.length, 0);
  assert.equal(relaunched.cleared(), 1);
  await assert.rejects(relaunched.saveCommentServers([first, first]));
  await assert.rejects(relaunched.saveCommentServers([{ ...first, url: 'not-an-address' }]));
  assert.equal(relaunched.writes.length, 1);
});

test('late hydration from the first account cannot restore its credentials or an old session into another account', async () => {
  const seed = harness();
  await seed.hydrateComments();
  await seed.saveCommentServers([first]);
  const h = harness(seed.disk);
  h.control.read = barrier();
  const reading = h.hydrateComments();
  await h.control.read.waiting;
  const old = h.openComments(song, true);
  const latest = h.openComments({ ...song, id: '2' });
  assert.match(old, /^\d+$/);
  h.closeComments(old);
  assert.equal(String(h.useCommentTarget()?.serial), latest);
  h.auth.setState({ scope: B });
  assert.equal(h.useCommentTarget(), undefined);
  h.control.read.release();
  await reading;
  assert.equal(h.state().hydrated, false);
  await h.hydrateComments();
  assert.equal(h.state().scope, B);
  assert.equal(h.state().servers.length, 0);
  assert.equal(h.writes.length, 0);
});

test('queued stale writes are refused even after switching away and back to the same account', async () => {
  const h = harness();
  await h.hydrateComments();
  const queued = h.saveCommentServers([first]);
  h.auth.setState({ scope: B });
  h.auth.setState({ scope: A });
  await assert.rejects(queued);
  assert.equal(h.disk.size, 0);
  await h.hydrateComments();
  assert.equal(h.state().servers.length, 0);
});

test('a write already in native storage stays with its original owner and subsequent moderation cannot cross accounts', async () => {
  const h = harness();
  await h.hydrateComments();
  h.control.write = barrier();
  const writing = h.saveCommentServers([first]);
  await h.control.write.waiting;
  const queued = h.moderateComment('hidden', 'old');
  h.auth.setState({ scope: B });
  h.control.write.release();
  await writing;
  await assert.rejects(queued);
  assert.equal(h.state().servers.length, 0);
  assert.equal(h.writes.length, 1);
  assert.equal(JSON.parse(h.disk.get(h.writes[0])!).scope, A);
  await h.hydrateComments();
  assert.equal(h.state().hidden.length, 0);
  await h.saveCommentServers([second]);
  assert.notEqual(h.writes[0], h.writes[1]);
  h.auth.setState({ scope: A });
  await h.hydrateComments();
  assert.equal(h.state().servers[0].id, first.id);
  assert.equal(h.state().hidden.length, 0);
});

test('failed secure reads prevent overwriting data, failed saves keep the previous state and return no private text', async () => {
  const h = harness();
  h.control.readFails = true;
  await h.hydrateComments();
  assert.ok(h.state().hydrated && h.state().error);
  await assert.rejects(h.saveCommentServers([first]));
  assert.equal(h.disk.size, 0);
  h.control.readFails = false;
  await h.hydrateComments();
  assert.equal(h.state().error, false);
  await h.saveCommentServers([first]);
  const revision = h.state().revision;
  h.control.writeFails = true;
  await assert.rejects(h.saveCommentServers([second]), (err: Error) => !err.message.includes('private'));
  await assert.rejects(h.moderateComment('blocked', 'demo'));
  assert.equal(h.state().revision, revision);
  assert.equal(h.state().servers[0].id, first.id);
  assert.equal(h.state().blocked.length, 0);
  assert.equal(h.writes.length, 1);
  h.control.writeFails = false;
  await h.saveCommentServers([second]);
  assert.equal(h.state().servers[0].id, second.id);
});

test('malformed or foreign secure records never hydrate another account and cannot be overwritten by ordinary edits', async () => {
  const seed = harness();
  await seed.hydrateComments();
  await seed.saveCommentServers([first]);
  const key = seed.writes[0];
  const saved = JSON.parse(seed.disk.get(key)!);
  for (const bad of ['{', { ...saved, scope: B }, { ...saved, servers: [first, first] }, { ...saved, blocked: 'invalid' }]) {
    const raw = typeof bad === 'string' ? bad : JSON.stringify(bad);
    const h = harness(new Map([[key, raw]]));
    await h.hydrateComments();
    assert.equal(h.state().error, true);
    assert.equal(h.state().servers.length, 0);
    await assert.rejects(h.saveCommentServers([]));
    assert.equal(h.disk.get(key), raw);
  }
});

test('local moderation is serialized, deduplicated and bounded, clearing it preserves server configuration', async () => {
  const seed = harness();
  await seed.hydrateComments();
  await seed.saveCommentServers([first]);
  const key = seed.writes[0];
  const saved = JSON.parse(seed.disk.get(key)!);
  const hidden = Array.from({ length: 501 }, (_, n) => 'hidden-' + n);
  const blocked = Array.from({ length: 201 }, (_, n) => 'author-' + n);
  const h = harness(new Map([[key, JSON.stringify({ ...saved, hidden: [...hidden, null], blocked: [...blocked, 0, {}] })]]));
  await h.hydrateComments();
  assert.equal(h.state().hidden[0], 'hidden-1');
  assert.equal(h.state().blocked[0], 'author-1');
  await Promise.all([h.moderateComment('hidden', 'new'), h.moderateComment('blocked', 'user'), h.moderateComment('hidden', 'new')]);
  assert.equal(h.state().hidden.length, 500);
  assert.equal(h.state().blocked.length, 200);
  assert.equal(h.state().hidden.filter((item) => item === 'new').length, 1);
  assert.equal(h.state().blocked.at(-1), 'user');
  const reopened = harness(h.disk);
  await reopened.hydrateComments();
  assert.equal(reopened.state().hidden.at(-1), 'new');
  await reopened.clearCommentModeration();
  assert.equal(reopened.state().blocked.length + reopened.state().hidden.length, 0);
  assert.equal(reopened.state().servers[0].id, first.id);
  assert.equal(reopened.cleared(), 0);
});

test('removing an inactive profile only deletes the matching record, removing the active one clears local state', async () => {
  const h = harness();
  await h.hydrateComments();
  await h.saveCommentServers([first]);
  h.auth.setState({ scope: B });
  await h.hydrateComments();
  await h.saveCommentServers([second]);
  await h.moderateComment('blocked', 'author');
  h.openComments(song);
  const old = h.disk.get(h.writes[0])!;
  h.disk.set(h.writes[0], h.disk.get(h.writes[1])!);
  await h.clearCommentProfile(A);
  assert.equal(h.disk.size, 2, 'an owner mismatch must not erase a foreign record');
  h.disk.set(h.writes[0], old);
  await h.clearCommentProfile(A);
  assert.equal(h.disk.size, 1);
  assert.equal(h.state().servers[0].id, second.id);
  assert.equal(h.state().blocked.length, 1);
  assert.equal(h.useCommentTarget()?.song.id, song.id);
  await h.clearCommentProfile(B);
  assert.equal(h.useCommentTarget(), undefined);
  assert.equal(h.disk.size, 0);
  assert.equal(h.state().servers.length + h.state().blocked.length, 0);
  assert.equal(h.state().hydrated, false);
});

test('manual probe uses only song details and handles fallback, zero and total counts', async () => {
  const h = harness();
  assert.equal(await h.probeComments(first, { ...song, localUri: 'file:///demo', comment: 'private' }), 3);
  const query = h.requests[0].query;
  assert.deepEqual({ ...query }, { title: 'Test', artist: 'Artist', album: 'Record', duration: song.duration });
  assert.equal(new URL(buildCommentRequest(first, query, 'hot', 1).url).searchParams.get('duration'), '200');
  h.control.total = 0;
  assert.equal(await h.probeComments(first, song), 0);
  h.control.total = 56;
  assert.equal(await h.probeComments(first, song), 56);
  assert.equal(h.writes.length, 0);
});

test('profile, manual offline and service changes invalidate an in-flight probe even if transport returns a late success', async () => {
  for (const change of ['profile', 'offline', 'source', 'service']) {
    const h = harness();
    await h.hydrateComments();
    h.control.fetch = barrier();
    const request = h.probeComments(first, song);
    await h.control.fetch.waiting;
    if (change === 'profile') h.auth.setState({ scope: B });
    if (change === 'offline') h.auth.setState({ offline: true });
    if (change === 'source') h.auth.setState({ offlineSource: 'folder' });
    if (change === 'service') await h.saveCommentServers([second]);
    assert.equal(h.requests[0].signal.aborted, true);
    h.control.fetch.release();
    await assert.rejects(request);
  }
});

test('deleting a damaged profile still removes its unreadable storage and invalidates the active comment session', async () => {
  const h = harness();
  await h.hydrateComments();
  await h.saveCommentServers([first]);
  h.openComments(song);
  h.disk.set(h.writes[0], '{incomplete');
  await h.clearCommentProfile(A);
  assert.equal(h.disk.size, 0);
  assert.equal(h.useCommentTarget(), undefined);
  assert.equal(h.state().servers.length, 0);
});
