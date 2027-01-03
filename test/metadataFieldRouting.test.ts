import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { ScraperProfile } from '../src/lib/metadata/config';
import * as matching from '../src/lib/metadata/matching';
import * as models from '../src/lib/metadata/models';

const song = { title: 'Song', artist: 'Artist', album: 'Album', duration: 180 };
const lyrics = { synced: true, lines: [{ start: 0, value: 'First line' }] };
const cover = 'https://example.invalid/cover.jpg';
const operation: models.ScrapeOperation = { scope: { profile: 'A', source: 'local' }, current: () => true };
const profile = (id: string, capabilities: ScraperProfile['capabilities'] = ['metadata']): ScraperProfile =>
  ({ id, name: id, version: 1, enabled: true, priority: 1, rateLimitMs: 500, capabilities });
const candidate = (provider: string, fields: models.ScrapedFields = {}, externalId = '1'): models.ScrapeCandidate =>
  matching.rankMetadataCandidate(song, { id: provider + ':' + externalId, provider, externalId, duration: song.duration,
    fields: { title: song.title, artist: song.artist, album: song.album, ...fields } });
const settings = (order: string[], rules?: models.FieldRules): models.MetadataSettings =>
  ({ version: 1, enabled: order, order, onlyMissing: true, rules });
const prefer = (preferredSource: string) => ({ mode: 'inherit' as const, preferredSource });

// Compile the real router, without exposing fetch, native modules or actual provider transports.
const code = ts.transpileModule(readFileSync(new URL('../src/lib/metadata/providers.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function harness(detail: (row: models.ScrapeCandidate) => models.ScrapeCandidate | Promise<models.ScrapeCandidate> = (row) => row) {
  const calls: string[] = [], searches: string[] = [];
  const exports = {} as Pick<typeof import('../src/lib/metadata/providers'), 'resolveMetadataCandidateForFields' | 'searchMetadata'>;
  const dependencies: Record<string, unknown> = {
    './models': models, './matching': matching, '@/lib/lrc': {}, '@/lib/ttml': {}, '@/lib/lyricDocuments': {},
    './request': { MetadataRequestError: Error },
    './customProvider': {
      searchCustomMetadata: async (source: ScraperProfile) => {
        searches.push(source.id);
        return [candidate(source.id)];
      },
      detailCustomMetadata: async (_source: ScraperProfile, row: models.ScrapeCandidate) => {
        calls.push(row.id);
        return detail(row);
      },
    },
  };
  runInNewContext(code, { exports, require(name: string) {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  } });
  return { calls, searches, resolve: exports.resolveMetadataCandidateForFields, search: exports.searchMetadata };
}

test('field preferences precede global priority and reuse each source’s first confident recording once', async () => {
  const h = harness();
  const rows = [candidate('a', { year: 1998, track: 2 }), candidate('b', { year: 2002, track: 9 }),
    candidate('a', { year: 2010, track: 5 }, '2')];
  const policy = settings(['b', 'a'], { year: prefer('a'), artist: prefer('a'), album: { mode: 'skip' } });
  const result = await h.resolve(rows, ['year', 'track', 'artist', 'mediaKind', 'album'],
    [profile('a'), profile('b')], operation, policy, song);
  assert.deepEqual({ ...result?.fields }, { year: 1998, track: 9, artist: 'Artist' });
  assert.deepEqual(h.calls, ['a:1', 'b:1']);
});

test('an unconfident, disabled or version-mismatched source cannot override the recording match', async () => {
  const h = harness((row) => row.provider === 'changed' ? { ...row, fields: { ...row.fields, title: 'Song (Live)' } } : row);
  const ids = ['weak', 'disabled', 'changed', 'good'];
  const profiles = [...ids, 'off'].map((id) => ({ ...profile(id), enabled: id !== 'disabled' }));
  const candidates = [candidate('weak', { artist: 'Other' }), candidate('disabled'), candidate('off'), candidate('changed'), candidate('good')];
  const result = await h.resolve(candidates, ['title', 'artist', 'album'], profiles, operation,
    settings(ids, { title: prefer('weak'), artist: prefer('off'), album: prefer('disabled') }), song);
  assert.equal(result?.provider, 'good');
  assert.deepEqual(h.calls, ['changed:1', 'good:1']);
});

test('a failed, empty or unsupported preferred field falls through in configured order, retaining other values', async () => {
  const h = harness((row) => { if (row.provider === 'error') throw new Error('fixture error'); return row; });
  const sources = ['error', 'empty', 'next'];
  const rows = [candidate('error'), candidate('empty', { genres: [], albumArtist: ' ' }),
    candidate('next', { genres: [{ name: 'Pop' }], albumArtist: 'Group' })];
  const result = await h.resolve(rows, ['genres', 'albumArtist', 'artist'],
    sources.map((id) => profile(id)), operation, settings(sources, { artist: prefer('missing') }), song);
  assert.equal(result?.fields.genres?.[0]?.name, 'Pop');
  assert.equal(result?.fields.albumArtist, 'Group');
  assert.equal(result?.fields.artist, 'Artist');
  assert.deepEqual(h.calls, ['error:1', 'empty:1', 'next:1']);
});

test('cover and lyric routing is independent, including lyric provenance and capability boundaries', async () => {
  const h = harness();
  const profiles = [profile('art', ['cover']), profile('words', ['lyrics']), profile('tags')];
  const rows = [{ ...candidate('art', { year: 1990 }), coverUrl: cover, lyrics },
    { ...candidate('words', { year: 2000 }, '9'), lyrics }, candidate('tags', { year: 2026 })];
  const policy = settings(['art', 'words', 'tags'], { year: prefer('words'), lyrics: prefer('art'), cover: prefer('words') });
  const result = await h.resolve(rows, ['year', 'cover', 'lyrics'], profiles, operation, policy, song);
  assert.deepEqual({ ...result?.fields }, { year: 2026 });
  assert.equal(result?.coverUrl, cover);
  assert.equal(result?.lyrics, lyrics);
  assert.deepEqual({ ...result?.lyricsSource }, { provider: 'words', externalId: '9' });
  assert.deepEqual(h.calls, ['tags:1', 'art:1', 'words:9']);
  const art = await h.resolve(rows, ['cover'], profiles, operation, policy, song);
  assert.equal(art?.lyrics, undefined);
  assert.equal(art?.coverUrl, cover);
  assert.deepEqual(Object.keys(art!.fields), []);
});

test('sparse details preserve the matched search identity, genre, cover and lyrics while updating supplied tags', async () => {
  const original = { ...candidate('both', { year: 2000, genres: [{ name: 'Jazz' }] }), coverUrl: cover, lyrics };
  // The custom parser emits undefined properties and an empty genre array for missing fields.
  const h = harness((row) => ({ ...row, duration: undefined, coverUrl: undefined, lyrics: undefined,
    fields: { title: song.title, artist: undefined, year: 2001, genres: [] } }));
  const result = await h.resolve([original], ['artist', 'year', 'genres', 'cover', 'lyrics'],
    [profile('both', ['metadata', 'cover', 'lyrics'])], operation, settings(['both']), song);
  assert.equal(result?.fields.artist, song.artist);
  assert.equal(result?.duration, song.duration);
  assert.equal(result?.fields.genres?.[0]?.name, 'Jazz');
  assert.equal(result?.fields.year, 2001);
  assert.equal(result?.coverUrl, cover);
  assert.equal(result?.lyrics, lyrics);
  assert.equal(original.fields.year, 2000);
  assert.deepEqual(h.calls, ['both:1']);
});

test('search filters by requested part and appends extra enabled profiles once, in order', async () => {
  for (const [part, expected] of [['metadata', ['art', 'tags']], ['lyrics', ['words']], ['all', ['words', 'art', 'tags']]] as const) {
    const h = harness();
    const profiles = [profile('tags'), profile('words', ['lyrics']), profile('art', ['cover']), profile('off')];
    await h.search(song, { ...settings(['words', 'art']), enabled: ['tags', 'words', 'art'] }, profiles, operation, part);
    assert.deepEqual(h.searches, expected);
  }
});

test('lyric lookup tags never become song metadata and skipped fields do not request a detail', async () => {
  const h = harness();
  const rows = [{ ...candidate('lrclib', { year: 1990 }), lyrics }, { ...candidate('itunes', { year: 2025 }), coverUrl: cover }];
  const policy = settings(['lrclib', 'itunes'], { title: { mode: 'skip' }, year: prefer('lrclib'), lyrics: prefer('itunes') });
  const result = await h.resolve(rows, ['lyrics', 'year', 'title'], [], operation, policy, song);
  assert.deepEqual({ ...result?.fields }, { year: 2025 });
  assert.equal(result?.lyricsSource?.provider, 'lrclib');
  assert.equal(result?.coverUrl, undefined);
  assert.equal(await h.resolve([candidate('tags')], ['title', 'mediaKind'], [profile('tags')], operation,
    settings(['tags'], policy.rules), song), undefined);
  assert.deepEqual(h.calls, []);
});

test('cancellation never falls back and an unrecovered detail error is surfaced', async () => {
  for (const reason of ['stale', 'abort', 'cancel', 'error']) {
    const controller = new AbortController();
    let current = true;
    const failure = new Error('failed detail');
    const h = harness((row) => {
      if (reason === 'abort') controller.abort();
      if (reason === 'stale') current = false;
      if (reason === 'cancel') throw new models.MetadataCancelled();
      if (reason === 'error' || reason === 'stale') throw failure;
      return row;
    });
    const ids = ['a', 'b'];
    const result = h.resolve(ids.map((id) => candidate(id)), ['title'], ids.map((id) => profile(id)),
      { ...operation, signal: controller.signal, current: () => current }, settings(ids), song);
    await assert.rejects(result, (error) => reason === 'error' ? error === failure : error instanceof models.MetadataCancelled);
    assert.deepEqual(h.calls, reason === 'error' ? ['a:1', 'b:1'] : ['a:1']);
  }
});
