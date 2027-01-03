import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createStore } from 'zustand/vanilla';
import ts from 'typescript';

import * as counts from '../../src/lib/catalog/playlistCounts';
import { completeTracklist } from '../../src/lib/playlistMembership';
import type { Playlist } from '../../src/api/subsonic';

const summary = Object.freeze({ id: 'list', name: 'Added Date', changed: 'v1', songCount: 2476 });

test('card corrections are presentation-only and expire on version changes or optimistic edits', () => {
  const observed = counts.observeCount(new Map(), summary, summary, 2475);
  assert.equal(counts.displayedCount(summary, observed), 2475);
  assert.equal(counts.displayedCount({ ...summary, changed: 'v2' }, observed), 2476);
  assert.equal(counts.displayedCount({ ...summary, songCount: 2477 }, observed), 2477);
  assert.equal(counts.displayedCount({ ...summary, id: 'other' }, observed), 2476);
  assert.equal(completeTracklist(summary, Array(2475).fill('same')), false);
  assert.equal(counts.observeCount(observed, summary, summary, 2475), observed);
  assert.equal(counts.observeCount(observed, summary, summary, 0), observed);
  assert.equal(counts.observeCount(observed, summary, { ...summary, changed: 'old' }, 12), observed);
  assert.equal(counts.displayedCount(summary, counts.observeCount(observed, summary, summary, 2476)), 2476);
});

test('same-version disk hints converge to a live response, unknown and older versions never override cards', () => {
  const stored = [{ id: 'list', changed: 'v1', count: 2475 }];
  for (const changed of ['v1', undefined, 'v2']) {
    const playlist = { ...summary, changed };
    const seen = counts.restoredCounts(new Map([[playlist.id, playlist]]), stored, new Map());
    assert.equal(counts.displayedCount(playlist, seen), changed === 'v1' ? 2475 : 2476);
  }
  const first = counts.observeCount(new Map(), undefined, { ...summary, songCount: 2475 }, 2475);
  const observed = counts.restoredCounts(new Map([[summary.id, summary]]), [], first);
  assert.equal(counts.displayedCount(summary, observed), 2475, 'detail won the cold-start race');
  assert.equal(counts.displayedCount({ ...summary, songCount: 2477 }, observed), 2477, 'optimistic edits still win');
  const exact = counts.observeCount(new Map(), summary, summary, 2476);
  const merged = counts.restoredCounts(new Map([[summary.id, summary]]), stored, exact);
  assert.equal(counts.displayedCount(summary, merged), 2476);
});

// Run the actual mirror store and card selectors with a controlled SQLite
// read. No timer is fired, so this test never writes to the filesystem.
test('the real mirror publishes cold, live and prefetched counts only to the matching account and online mode', async () => {
  const session = { auth: { username: 'A', serverUrl: 'server', serverType: 'navidrome' }, offline: false };
  const writes: counts.StoredCount[] = [];
  let readOnly = false;
  const pending: ((rows: counts.StoredCount[]) => void)[] = [];
  const store = (init: any) => {
    const api = createStore(init);
    return Object.assign((select: any) => select(api.getState()), api);
  };
  const imports: Record<string, unknown> = {
    'expo-file-system/legacy': {}, zustand: { create: store },
    '@/api/subsonic': {}, '@/lib/catalog/playlistCounts': counts, '@/lib/localLibrary': { hashKey: (id: string) => id },
    '@/lib/serverUrls': { primaryUrl: (auth: typeof session.auth) => auth.serverUrl },
    '@/lib/lyricOwner': { captureLyricOwner: () => { const owner = session.auth; return () => owner === session.auth; } },
    '@/lib/mirrorDb': { recordPlaylistCount: async (_dir: string, _profile: string, row: counts.StoredCount) => {
      if (readOnly) throw new Error('disk');
      writes.push(row);
    }, storedPlaylistCounts: () => new Promise(resolve => pending.push(resolve)) },
    './auth': { useAuthStore: Object.assign((select: any) => select(session), { getState: () => session }) },
  };
  const api: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../../src/store/libraryMirror.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: api, require: (id: string) => imports[id] ?? {}, setTimeout: () => 1 });
  const mirror = api.useLibraryMirror.getState();
  const verify = (playlist: Playlist, n: number) => {
    assert.equal(api.usePlaylistDisplayCount(playlist), n, 'card and menu');
    assert.equal(counts.displayedCount(playlist, api.usePlaylistDisplayCounts()), n, 'library, browse and search');
  };
  mirror.savePlaylists([summary]);
  verify(summary, 2476);
  pending.shift()!([{ id: summary.id, changed: 'v1', count: 2475 }]);
  await new Promise(resolve => setImmediate(resolve));
  verify(summary, 2475);
  mirror.savePlaylists([summary]);
  mirror.savePlaylistDetail('list', summary, Array(2476).fill({ id: 'repeated' }));
  pending.shift()!([{ id: summary.id, changed: 'v1', count: 2473 }]);
  await new Promise(resolve => setImmediate(resolve));
  verify(summary, 2476);
  mirror.savePlaylistDetails([{ id: 'list', playlist: summary, songs: Array(2475).fill({ id: 'repeated' }) }]);
  verify(summary, 2475);
  session.offline = true; verify(summary, 2476);
  session.offline = false; verify(summary, 2475);
  mirror.savePlaylists([summary]);
  session.auth = { ...session.auth, username: 'B' };
  verify(summary, 2476);
  mirror.savePlaylists([summary]);
  pending.shift()!([{ id: summary.id, changed: 'v1', count: 2475 }]);
  pending.shift()!([]);
  await new Promise(resolve => setImmediate(resolve));
  verify(summary, 2476);
  const old = { ...summary, changed: '2027-01-01T10:00:00Z' };
  const next = { ...summary, changed: '2027-01-01T10:00:05Z' };
  mirror.savePlaylists([old]);
  mirror.savePlaylistDetail('list', { ...old, changed: '2027-01-01T10:00:02Z' }, Array(2475).fill({ id: 'a' }));
  const saved = writes.at(-1)!;
  assert.equal(saved.changed, old.changed, 'summary version saved even when detail changed in flight');
  pending.shift()!([]);
  api.useLibraryMirror.setState({ display: undefined });
  const prepared = mirror.preparePlaylistCounts();
  pending.shift()!([saved]); await prepared.pending;
  mirror.savePlaylists([next], prepared);
  verify(next, 2475); // No extra rendering turn or eight-second mirror timer.
  const recorded = writes.length;
  mirror.savePlaylistDetail('list', next, Array(42).fill({ id: 'a' }), true);
  assert.equal(writes.length, recorded, 'optimistic edits do not persist a correction');
  readOnly = true;
  mirror.savePlaylistDetail('list', next, Array(2476).fill({ id: 'a' }));
  await new Promise(resolve => setImmediate(resolve));
  verify(next, 2476);
});

test('fresh smart counts follow only forward timestamp changes with a stable summary, and expire into a single review', () => {
  const now = Date.now(), changed = new Date(now - 3000).toISOString();
  const prior = { ...summary, changed, duration: 12345 };
  const detail = { ...prior, changed: new Date(now - 2000).toISOString() };
  const next = { ...prior, changed: new Date(now - 1000).toISOString() };
  const saved = counts.observeCount(new Map(), prior, detail, 2475).get(summary.id)!;
  const row = { ...saved, id: summary.id, changed };
  const restore = (entry: Playlist, age: number, smart = true) => counts.restoredCounts(
    new Map([[entry.id, entry]]), [row], new Map(), smart, saved.checkedAt! + age);
  assert.equal(counts.displayedCount(next, restore(next, 1)), 2475);
  assert.equal(restore(next, 1).get(next.id)?.review, false);
  assert.equal(restore(next, 10 * 60_000).get(next.id)?.review, true);
  assert.equal(counts.displayedCount(next, restore(next, 6 * 60 * 60_000)), 2476);
  assert.equal(restore(next, 6 * 60 * 60_000).get(next.id)?.review, true);
  assert.equal(counts.displayedCount(next, restore(next, 1, false)), 2476, 'ordinary list');
  for (const patch of [{ name: 'new' }, { duration: 12346 }, { owner: 'other' }, { created: 'new' },
    { changed: 'v3' }, { changed: undefined }, { changed: new Date(now - 4000).toISOString() }, { songCount: 2477 }]) {
    const different = { ...next, ...patch };
    assert.equal(restore(different, 1).size, 0, JSON.stringify(patch));
  }
  assert.equal(counts.displayedCount(next, restore(next, -1)), 2476, 'clock moved backwards');
  assert.equal(completeTracklist(next, Array(2475).fill('same')), false);
});

test('missing versions require a recent checked summary. Never bind a stale mirror count or a guessed version', () => {
  const p = { ...summary, changed: undefined };
  const saved = counts.observeCount(new Map(), p, p, 2475).get(p.id)!;
  const list = new Map([[p.id, p]]);
  const row = { ...saved, id: p.id, changed: null };
  assert.equal(counts.displayedCount(p, counts.restoredCounts(list, [row], new Map())), 2475);
  assert.equal(counts.displayedCount(p, counts.restoredCounts(list, [row], new Map(), false, saved.checkedAt! + 600_000)), 2476);
  assert.equal(counts.restoredCounts(list, [{ id: p.id, count: 2475, changed: null }], new Map()).size, 0);
  assert.equal(counts.restoredCounts(list, [{ ...row, count: -1 }], new Map()).size, 0);
});

test('249 long-list headers can seed a matching smart card during upgrade, never a changed summary', () => {
  const prior = { ...summary, changed: '2026-01-03T10:00:00Z' };
  const next = { ...prior, changed: '2026-01-03T10:00:10Z' };
  const stored = { id: prior.id, count: 2475, changed: prior.changed, header: JSON.stringify(prior) };
  const read = (p: Playlist) => counts.restoredCounts(new Map([[p.id, p]]), [stored], new Map(), true);
  assert.equal(counts.displayedCount(next, read(next)), 2475);
  assert.equal(read(next).get(next.id)?.review, true);
  const lagging = { ...prior, changed: '2026-01-03T09:59:50Z' };
  assert.equal(counts.displayedCount(lagging, read(lagging)), 2475, 'legacy detail version may postdate summary');
  assert.equal(read({ ...next, songCount: 2477 }).size, 0);
  assert.equal(read({ ...next, owner: 'other' }).size, 0);
});

test('the real low-priority checker waits through startup, coalesces jobs, and rejects late responses', async () => {
  const source = readFileSync(new URL('../../src/api/data.ts', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('let prefetchingPlaylists'), source.indexOf('async function prefetchPlaylistDetails'));
  for (const effect of ['online', 'offline', 'new profile', 'opened', 'midflight refresh', 'failed']) {
    const owner = {}, candidate = { review: true };
    const seen = new Map([['p', candidate]]);
    const jobs: { run: () => void; delay: number }[] = [];
    let owns = true, offline = false, calls = 0, writes = 0;
    const context: Record<string, any> = {
      setTimeout: (run: () => void, delay: number) => jobs.push({ run, delay }),
      auth: () => owner, isOffline: () => offline, captureLyricOwner: () => () => owns,
      useLibraryMirror: { getState: () => ({ display: { counts: seen }, savePlaylistDetail: () => writes++ }) },
      queryClient: { getQueryState: () => undefined },
      withSpeculativeSlot: async (current: () => boolean, run: () => Promise<void>) => { if (current()) await run(); },
      Subsonic: { getPlaylist: async () => {
        calls++;
        if (effect === 'midflight refresh') seen.set('p', { review: true });
        if (effect === 'failed') throw new Error('network');
        return { playlist: { id: 'p' }, songs: [] };
      } },
    };
    runInNewContext(ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, context);
    context.schedulePlaylistReview(owner, 'p'); context.schedulePlaylistReview(owner, 'another');
    assert.equal(jobs.length, 1); assert.ok(jobs[0].delay > 15000); assert.equal(calls, 0);
    if (effect === 'offline') offline = true;
    if (effect === 'new profile') owns = false;
    if (effect === 'opened') seen.delete('p');
    jobs[0].run(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes, effect === 'online' ? 1 : 0, effect);
    assert.equal(calls, ['online', 'midflight refresh', 'failed'].includes(effect) ? 1 : 0, effect);
    if (calls) { context.schedulePlaylistReview(owner, 'p'); assert.equal(jobs.length, 1, 'cooldown'); }
  }
});
