/** The actual React hook with deferred transport and in-memory account/player stores. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { create as createStore } from 'zustand';
import ts from 'typescript';

import { hashKey } from '../src/lib/hashKey';
import { mergeCommentPages, type CommentQuery, type CommentServer, type CommentSort,
  type SongComment, type SongCommentsPage } from '../src/lib/songComments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const script = ts.transpileModule(readFileSync(new URL('../src/hooks/useSongCommentFeed.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
type Feed = ReturnType<typeof import('../src/hooks/useSongCommentFeed').useSongCommentFeed>;
type Response = { data: SongCommentsPage; serverId: string };
type Request = {
  title: string; providers: string[]; sort: CommentSort; signal: AbortSignal;
  page: number; cursor?: string; refresh: boolean;
  finish: (value: Response | undefined) => void; fail: () => void;
};
const comment = (id: string, authorID = id): SongComment => ({
  id, authorID, authorName: 'user-' + authorID, content: 'comment-' + id, isHot: false, isPinned: false, replies: [],
});
const page = (ids: string[], nextCursor?: string): SongCommentsPage => ({
  comments: ids.map(id => comment(id)), hotComments: [], nextCursor, hasMore: !!nextCursor,
});
const song = (id: string) => ({ id, title: 'Song ' + id });
const ids = (feed: Feed) => Array.from(feed.data?.comments ?? [], item => item.id);

async function harness({ follow = true, offline = false, focused = true } = {}) {
  const calls: Request[] = [], closed: string[] = [];
  const auth = createStore(() => ({ profile: 'A', offline, autoOffline: false }));
  const player = createStore(() => ({ song: song('a') }));
  const route = createStore(() => ({ focused, session: '1' }));
  const target = { serial: 1, song: song('fixed'), scope: 'A', follow };
  const servers = ['first', 'disabled', 'second'].map(id => ({
    id, name: id.toUpperCase(), enabled: id !== 'disabled', url: 'https://example.invalid/' + id,
  }));
  const config = createStore(() => ({ servers, revision: 1, hydrated: true, error: false,
    scope: 'A', hidden: [] as string[], blocked: [] as string[] }));
  const send = (request: Omit<Request, 'finish' | 'fail'>) =>
    new Promise<Response | undefined>((finish, reject) => {
      // Deliberately allow an aborted transport to settle late. The hook must
      // guard its own state even if the native network operation did not stop.
      calls.push({ ...request, finish, fail: () => reject(new Error('Transport failed')) });
    });
  const dependencies: Record<string, unknown> = {
    react: React,
    'expo-router': { useIsFocused: () => route(s => s.focused), useLocalSearchParams: () => route() },
    '@/api/comments': {
      commentCount: (data: SongCommentsPage) => data.comments.length + data.hotComments.length,
      firstCommentPage: (_: string, list: CommentServer[], query: CommentQuery, sort: CommentSort, signal: AbortSignal, refresh: boolean) =>
        send({ title: query.title, providers: list.map(server => server.id), sort, signal, refresh, page: 1 }),
      fetchComments: async (service: CommentServer, query: CommentQuery, sort: CommentSort, n: number, cursor: string | undefined, signal: AbortSignal) =>
        (await send({ title: query.title, providers: [service.id], sort, signal, refresh: false, page: n, cursor }))?.data,
    },
    '@/hooks/useLocalMetadata': { useDisplaySong: (item: unknown) => item },
    '@/lib/hashKey': { hashKey },
    '@/lib/songComments': { mergeCommentPages },
    '@/store/auth': { useAuthStore: auth, profileScopeId: () => auth.getState().profile },
    '@/store/player': { usePlayerStore: player, currentSong: (state: ReturnType<typeof player.getState>) => state.song },
    '@/store/songComments': {
      useSongComments: config, useCommentTarget: () => target,
      hydrateComments: async () => {}, closeComments: (session: string) => closed.push(session),
      canShowComments: (item: unknown) => !!item, commentQuery: (item: CommentQuery) => ({ title: item.title }),
      moderateComment: async (kind: 'hidden' | 'blocked', key: string) =>
        config.setState(s => ({ ...s, [kind]: [...s[kind], key] })),
    },
  };
  const api = {} as typeof import('../src/hooks/useSongCommentFeed');
  runInNewContext(script, { exports: api, AbortController,
    require: (id: string) => { assert.ok(Object.hasOwn(dependencies, id), id); return dependencies[id]; } });
  let view!: Feed;
  function Probe() { view = api.useSongCommentFeed(); return null; }
  let root!: ReactTestRenderer;
  await act(async () => { root = create(React.createElement(Probe)); });
  return { calls, config, auth, closed, get feed() { return view; },
    current: () => calls[calls.length - 1],
    settle: (data: SongCommentsPage, serverId = 'first', call = calls[calls.length - 1]) =>
      act(async () => { call.finish({ data, serverId }); }),
    song: (id: string) => act(async () => { player.setState({ song: song(id) }); }),
    focus: (value: boolean) => act(async () => { route.setState({ focused: value }); }),
    dispose: () => act(async () => root.unmount()),
  };
}

test('following a playing song aborts stale requests; a menu-opened song remains fixed', async () => {
  const h = await harness();
  try {
    const first = h.current();
    assert.equal(first.title, 'Song a'); assert.ok(h.feed.loading);
    assert.deepEqual(first.providers, ['first', 'second']);
    await h.song('b'); assert.ok(first.signal.aborted);
    assert.equal(h.current().title, 'Song b'); assert.equal(h.feed.data, undefined);
    await h.settle(page(['b']));
    await h.settle(page(['stale']), 'first', first);
    assert.deepEqual(ids(h.feed), ['b']);
    await h.song('c');
    assert.equal(h.feed.data, undefined, 'no previous song leaks through on switch');
    await h.song('b');
    assert.ok(h.calls[2].signal.aborted); assert.equal(h.calls.length, 3);
    assert.deepEqual(ids(h.feed), ['b']); assert.equal(h.feed.loading, false);
  } finally { await h.dispose(); }
  assert.deepEqual(h.closed, ['1']);
  const pinned = await harness({ follow: false });
  try {
    await pinned.song('other');
    assert.equal(pinned.current().title, 'Song fixed'); assert.equal(pinned.calls.length, 1);
  } finally { await pinned.dispose(); }
  assert.ok(pinned.current().signal.aborted);
});

test('retry uses the successful provider and exact same page and cursor, and prevents duplicate appends', async () => {
  const h = await harness();
  try {
    await h.settle(page(['a'], 'opaque+/='), 'second');
    await act(async () => { h.feed.loadMore(); h.feed.loadMore(); });
    assert.equal(h.calls.length, 2); assert.equal(h.feed.paging, true);
    assert.equal(h.current().page, 2); assert.equal(h.current().cursor, 'opaque+/=');
    assert.deepEqual(h.current().providers, ['second']);
    await act(async () => h.current().fail());
    assert.equal(h.feed.error, 'next'); assert.equal(h.feed.paging, false); assert.deepEqual(ids(h.feed), ['a']);
    await act(async () => h.feed.loadMore());
    assert.equal(h.current().page, 2); assert.equal(h.current().cursor, 'opaque+/=');
    await h.settle(page(['a', 'b'], 'next'), 'second');
    assert.deepEqual(ids(h.feed), ['a', 'b']); assert.equal(h.feed.error, undefined);
    await act(async () => h.feed.loadMore());
    assert.equal(h.current().page, 3); assert.equal(h.current().cursor, 'next');
    await h.settle(page(['b'], 'next'), 'second');
    assert.equal(h.feed.data?.hasMore, false);
    await act(async () => h.feed.loadMore()); assert.equal(h.calls.length, 4);
  } finally { await h.dispose(); }
});

test('leaving during the first request restarts only on return, and retry after failure replaces a no-match result', async () => {
  const h = await harness({ focused: false });
  try {
    assert.equal(h.calls.length, 0);
    await h.focus(true); const first = h.current();
    await h.focus(false);
    assert.ok(first.signal.aborted);
    await h.settle(page(['old']), 'first', first);
    assert.equal(h.feed.data, undefined);
    await h.focus(true); assert.equal(h.calls.length, 2);
    await act(async () => h.current().fail());
    assert.equal(h.feed.error, 'request'); assert.equal(h.feed.loading, false);
    await act(async () => h.feed.refresh()); assert.equal(h.current().refresh, true);
    await act(async () => h.current().finish(undefined)); assert.equal(h.feed.error, 'noMatch');
    await act(async () => h.feed.refresh());
    await h.settle(page(['new'])); assert.deepEqual(ids(h.feed), ['new']);
  } finally { await h.dispose(); }
});

for (const mode of ['refresh', 'loadMore'] as const) {
  test('returning after interrupted ' + mode + ' restores the complete page and clears its spinner', async () => {
    const h = await harness();
    try {
      await h.settle(page(['one'], 'resume'));
      await act(async () => h.feed[mode]());
      const interrupted = h.current(); assert.ok(h.feed.paging || h.feed.refreshing);
      await h.focus(false); assert.ok(interrupted.signal.aborted);
      await act(async () => h.feed.refresh()); assert.equal(h.calls.length, 2);
      await h.focus(true);
      assert.equal(h.feed.paging, false); assert.equal(h.feed.refreshing, false);
      assert.equal(h.calls.length, 2); assert.deepEqual(ids(h.feed), ['one']);
      await act(async () => h.feed.loadMore());
      assert.equal(h.current().page, 2); assert.equal(h.current().cursor, 'resume');
      await h.settle(page(['obsolete']), 'first', interrupted);
      assert.ok(h.feed.paging);
      await h.settle(page(['two']));
      assert.deepEqual(ids(h.feed), ['one', 'two']);
    } finally { await h.dispose(); }
  });
}

test('moderation filters hot, regular and reply rows locally and keeps each provider’s identities isolated', async () => {
  const h = await harness();
  try {
    const hot = comment('hot'), first = comment('one'), second = comment('two', 'writer');
    first.replies = [{ id: 'r1', authorID: 'writer', authorName: 'Different display name', content: 'Writer replied' },
      { id: 'r2', authorName: 'Other', content: 'Other reply' }];
    const response = { hotComments: [hot], comments: [first, second], hasMore: false };
    await h.settle(response);
    await act(async () => h.feed.block(first.replies[0]));
    assert.deepEqual(ids(h.feed), ['one']);
    assert.equal(h.feed.data?.comments[0].replies[0].id, 'r2');
    assert.equal(first.replies.length, 2, 'cached input was not mutated');
    await act(async () => h.feed.hide(hot));
    assert.equal(h.feed.data?.hotComments.length, 0); assert.equal(h.calls.length, 1);
    await act(async () => h.feed.selectServer('second'));
    assert.deepEqual(ids(h.feed), []); assert.deepEqual(h.current().providers, ['second']);
    await h.settle(response, 'second');
    assert.deepEqual(ids(h.feed), ['one', 'two']);
    assert.equal(h.feed.data?.hotComments.length, 1); assert.equal(h.feed.data?.comments[0].replies.length, 2);
    await act(async () => h.feed.setSort('latest'));
    assert.equal(h.current().sort, 'latest');
    await h.settle(response, 'second');
    assert.equal(h.feed.data?.hotComments.length, 0); assert.deepEqual(ids(h.feed), ['one', 'two']);
    await act(async () => h.feed.refresh());
    await h.settle({ ...response, comments: [] }, 'second');
    assert.deepEqual(ids(h.feed), ['hot'], 'a hot-only endpoint stays useful under latest');
  } finally { await h.dispose(); }
});

test('manual offline, account switches and changed provider settings invalidate old results and actions', async () => {
  const h = await harness({ offline: true });
  try {
    assert.ok(h.feed.offline); assert.equal(h.calls.length, 0);
    await act(async () => h.auth.setState({ offline: false }));
    await h.settle(page(['one']));
    const before = h.feed;
    await act(async () => h.feed.refresh());
    const stale = h.current();
    await act(async () => h.config.setState({ revision: 2 }));
    assert.ok(stale.signal.aborted); assert.equal(h.feed.data, undefined);
    await assert.rejects(before.hide(comment('one')), /changed/);
    await h.settle(page(['new']));
    await h.settle(page(['old']), 'first', stale);
    assert.deepEqual(ids(h.feed), ['new']);
    await act(async () => h.feed.refresh());
    const last = h.current();
    await act(async () => h.auth.setState({ profile: 'B' }));
    assert.ok(last.signal.aborted);
    await h.settle(page(['ignored']), 'first', last);
    assert.equal(h.feed.song, undefined); assert.equal(h.feed.data, undefined);
    assert.equal(h.feed.error, 'unavailable'); assert.equal(h.calls.length, 4);
  } finally { await h.dispose(); }
});

test('cap applies across pages, gives the hot section priority and stops follow-up requests', async () => {
  const h = await harness();
  try {
    const batch = (n: number) => page(Array.from({ length: 195 }, (_, i) => String(i + n)), String(n));
    await h.settle({ ...batch(0), hotComments: [comment('pinned')] });
    for (const n of [195, 390]) {
      await act(async () => h.feed.loadMore());
      await h.settle(batch(n));
    }
    assert.ok(h.feed.stoppedAtLimit); assert.equal(h.feed.data?.hasMore, false);
    assert.equal(h.feed.data?.hotComments.length, 1); assert.equal(ids(h.feed).length, 499);
    await act(async () => h.feed.loadMore()); assert.equal(h.calls.length, 3);
  } finally { await h.dispose(); }
});

test('switching sort and going offline cancel the in-flight requests; reconnect keeps the new sort', async () => {
  const h = await harness();
  try {
    await h.settle(page(['hot'], 'later'));
    await act(async () => h.feed.loadMore());
    const next = h.current();
    await act(async () => h.feed.setSort('latest'));
    assert.ok(next.signal.aborted);
    const latest = h.current();
    assert.equal(latest.page, 1); assert.equal(latest.sort, 'latest');
    await act(async () => h.auth.setState({ offline: true }));
    assert.ok(latest.signal.aborted);
    await act(async () => { h.feed.refresh(); h.feed.loadMore(); });
    assert.equal(h.calls.length, 3);
    await act(async () => h.auth.setState({ offline: false }));
    assert.equal(h.calls.length, 4);
    assert.equal(h.current().sort, 'latest');
    await h.settle(page(['updated']));
    await h.settle(page(['stale']), 'first', latest);
    await h.settle(page(['more']), 'first', next);
    assert.deepEqual(ids(h.feed), ['updated']);
    assert.equal(h.feed.error, undefined);
  } finally { await h.dispose(); }
});
