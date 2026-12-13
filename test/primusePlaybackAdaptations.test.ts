import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create } from 'zustand';

import { exactPlaybackRelease, lyricsOverrunRecording } from '../src/lib/playbackMetadataPolicy';
import { trackTransitionKey, validTrackTransition } from '../src/lib/trackTransition';
import { shuffleByRecentListening } from '../src/lib/weightedShuffle';
import type { ScrapeRelease } from '../src/lib/metadata/models';

test('recent plays and skips affect smart shuffle without dropping duplicate occurrences or linked heads', () => {
  const now = 1_000_000, recentlyPlayed = { id: 'played' }, skipped = { id: 'skip' }, fresh = { id: 'fresh' };
  const order = shuffleByRecentListening([recentlyPlayed, skipped, fresh, fresh], new Map([['played', now]]), new Map([['skip', now]]), now, () => 0.5);
  assert.deepEqual(order, [fresh, fresh, recentlyPlayed, skipped]);
  assert.equal(order.length, 4);
});

test('a repair requires an exact release and artist and refuses conflicting or different-edition cover matches', () => {
  const song = { album: 'Album', albumArtist: 'Main Artist', artist: 'Featured Artist', year: 2010 };
  const release = { id: '1', provider: 'itunes', externalId: 'one', title: 'Album', artist: 'Main Artist', year: 2010, coverUrl: 'https://art.test/one.jpg' } satisfies ScrapeRelease;
  assert.equal(exactPlaybackRelease(song, [release]), release);
  assert.equal(exactPlaybackRelease(song, [{ ...release, artist: song.artist }]), undefined);
  assert.equal(exactPlaybackRelease(song, [{ ...release, year: 2020 }]), undefined);
  assert.equal(exactPlaybackRelease(song, [release, { ...release, id: '2', coverUrl: 'https://art.test/two.jpg' }]), undefined);
});

test('lyric timing hints require reliable duration and multiple late lines', () => {
  const lines = [10, 60, 130, 170].map((sec) => ({ value: String(sec), start: sec * 1000 }));
  assert.equal(lyricsOverrunRecording({ synced: true, lines }, 100), true);
  assert.equal(lyricsOverrunRecording({ synced: true, lines }, 150), false);
  assert.equal(lyricsOverrunRecording({ synced: true, lines }, 0), false);
  assert.equal(lyricsOverrunRecording({ synced: false, lines }, 100), false);
});

test('a saved transition must fit both recordings, and track-pair identity is directional', () => {
  const value = { outgoingSec: 115.5, incomingSec: 40, fadeSec: 4.5 };
  assert.equal(validTrackTransition(value, 120, 180), true);
  assert.equal(validTrackTransition(value, 119, 180), false);
  assert.equal(validTrackTransition(value, 120, 44), false);
  assert.equal(validTrackTransition({ ...value, incomingSec: Infinity }, 120, 180), false);
  assert.notEqual(trackTransitionKey('a', 'b'), trackTransitionKey('b', 'a'));
  assert.notEqual(trackTransitionKey('a,b', 'c'), trackTransitionKey('a', 'b,c'));
});

test('the playback preference store keeps writes, hydration and removal in the owning profile', async () => {
  const auth = create(() => ({ profile: 'A' }));
  const scope = () => ({ profile: auth.getState().profile, source: 'server' });
  const disks = new Map<string, Map<string, { kind: string; id: string; value: string }>>();
  let epoch = 0;
  const mod: Record<string, any> = {};
  const mocks: Record<string, unknown> = {
    zustand: { create }, './auth': { useAuthStore: auth },
    '@/lib/currentContentKind': { isSpokenContent: () => false }, '@/lib/localLibrary': { hashKey: (value: string) => value },
    '@/lib/localCustomizations': { customizationScope: scope, captureCustomizationOwner: (owner = scope()) => {
      const generation = epoch;
      return () => generation === epoch && owner.profile === scope().profile;
    } },
    '@/lib/trackTransition': { trackTransitionKey, validTrackTransition },
    '@/lib/mediaCacheDb': { mediaCacheDatabase: async (profile: string) => {
      if (!disks.has(profile)) disks.set(profile, new Map());
      const rows = disks.get(profile)!;
      return {
        execAsync: async () => {}, getAllAsync: async () => [...rows.values()],
        runAsync: async (query: string, _source?: string, kind?: string, id?: string, value?: string) => {
          if (query.startsWith('INSERT')) rows.set(JSON.stringify([kind, id]), { kind: kind!, id: id!, value: value! });
          else if (id === undefined) rows.clear();
          else rows.delete(JSON.stringify([kind, id]));
        },
      };
    } },
  };
  const source = readFileSync(new URL('../src/store/playbackAdaptations.ts', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: mod, queueMicrotask, require: (name: string) => { assert.ok(Object.hasOwn(mocks, name), name); return mocks[name]; } });
  mod.initializePlaybackAdaptations();
  auth.subscribe(() => { epoch++; });
  const prefs = mod.usePlaybackAdaptations;
  const song = { id: 'same', title: 'Song' };
  await prefs.getState().hydrate();
  await prefs.getState().setDisliked(song, true);
  await prefs.getState().setOption('autoCover', true);
  await prefs.getState().setOption('followTransitionsOnShuffle', true);
  assert.equal(mod.isDislikedSong(song), true);
  auth.setState({ profile: 'B' });
  assert.equal(mod.isDislikedSong(song), false);
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  await prefs.getState().hydrate();
  assert.equal(prefs.getState().autoCover, false);
  assert.equal(prefs.getState().followTransitionsOnShuffle, false);
  await prefs.getState().setDisliked({ id: 'only-b', title: 'B song' }, true);
  auth.setState({ profile: 'A' });
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  await prefs.getState().hydrate();
  assert.equal(mod.isDislikedSong(song), true);
  assert.equal(prefs.getState().autoCover, true);
  assert.equal(prefs.getState().followTransitionsOnShuffle, true);
  await mod.clearPlaybackAdaptationsProfile('A');
  assert.equal(disks.get('A')?.size, 0);
  assert.equal(disks.get('B')?.size, 1);
});
