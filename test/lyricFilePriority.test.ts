import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import type { Song } from '@/api/subsonic';

const h = {
  files: new Map<string, string>(),
  reads: [] as string[],
  offline: false,
  requests: 0,
  embedded: '',
};
Object.assign(globalThis, { __fileLyrics: h, __DEV__: false });
const stubs = new Map([
  ['expo-constants', 'export default {}'],
  ['expo/fetch', 'export const fetch = () => { globalThis.__fileLyrics.requests++; throw new Error("unexpected network"); }'],
  ['expo-file-system/legacy', `export const documentDirectory = 'file:///private/';
    export const readAsStringAsync = async uri => {
      const h = globalThis.__fileLyrics;
      h.reads.push(uri.split('/').pop());
      if (!h.files.has(uri)) throw new Error('No file');
      return h.files.get(uri);
    }`],
  ['./localLibrary', `export const hashKey = () => 'track';
    export const readTags = async () => {
      const h = globalThis.__fileLyrics; h.reads.push('tags'); return {lyrics:h.embedded};
    }`],
  ['./project', 'export const PROJECT_NAME = "Test", REPOSITORY_URL = "test"'],
  ['../../modules/background-downloads', 'export const delay = async () => {}'],
  ['@/api/netGate', 'export const isManualOffline = () => globalThis.__fileLyrics.offline'],
]);
const hook = registerHooks({ resolve(specifier, context, next) {
  const stub = stubs.get(specifier);
  return stub ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true } : next(specifier, context);
} });
const { getLocalLyrics } = await import('@/lib/localLyrics');
hook.deregister();

const song: Song = { id: 'track', title: 'Track', artist: 'Artist', localUri: 'file:///track.mp3' };
const ttml = 'file:///track.ttml', lrc = 'file:///track.lrc';
const enhanced = '[00:01.00]<00:01.00>Word <00:01.50>time<00:02.00>';
beforeEach(() => {
  h.files.clear();
  h.files.set(ttml, '<tt><body><p begin="1s">Timed sidecar</p></body></tt>');
  h.files.set(lrc, enhanced);
  h.embedded = 'Plain tags';
  h.requests = 0; h.reads = []; h.offline = false;
});

test('default and explicit file preferences stop reading at the first valid match', async () => {
  for (const [priority, origin, read] of [
    ['auto', 'ttml', 'track.ttml'], ['lrc', 'lrc', 'track.lrc'], ['embedded', 'embedded', 'tags'],
  ] as const) {
    h.reads = [];
    const result = await getLocalLyrics(song, true, priority !== 'auto', priority);
    assert.equal(result?.origin, origin);
    assert.ok(!JSON.stringify(result).includes('origin'));
    assert.deepEqual(h.reads, [read]);
  }
  assert.equal(h.requests, 0);
});

test('timing ranks distinct word cues above line timing and line timing above plain text, keeping default tie order', async () => {
  const read = () => getLocalLyrics(song, true, true, 'timing');
  assert.equal((await read())?.origin, 'lrc');
  assert.deepEqual(h.reads, ['track.ttml', 'track.lrc']);
  h.files.set(lrc, '[00:01.00]<00:01.00>Whole line<00:02.00>');
  assert.equal((await read())?.origin, 'ttml');
  h.files.set(lrc, '[00:01.00]<00:01.00>Same <00:01.00>cue');
  h.embedded = enhanced;
  assert.equal((await read())?.origin, 'embedded');
  h.files.set(ttml, '<tt><body><p>Plain TTML</p></body></tt>');
  h.files.set(lrc, '[00:01.00]Line timing');
  h.embedded = 'Plain tags';
  assert.equal((await read())?.origin, 'lrc');
  assert.equal(h.requests, 0);
});

test('an absent preference falls back offline, preserving the LRCLIB cache without changing file order', async () => {
  h.offline = true;
  h.embedded = '';
  h.files.delete(lrc);
  assert.equal((await getLocalLyrics(song, false, false, 'lrc'))?.origin, 'ttml');
  assert.equal((await getLocalLyrics(song, false, false, 'embedded'))?.origin, 'ttml');
  h.files.set('file:///private/lyrics-cache/v2_track.lrc', enhanced);
  assert.equal((await getLocalLyrics(song, true, true, 'auto'))?.origin, 'lrclib');
  assert.equal((await getLocalLyrics(song, true, true, 'lrc'))?.origin, 'ttml');
  h.files.clear();
  assert.equal(await getLocalLyrics(song, true, true, 'timing'), null);
  assert.equal(h.requests, 0);
});

test('CUE playback skips sources without this track and rebases the winning lyric once', async () => {
  const cue = { ...song, cueSourceId: 'disc', cueStartSec: 10, cueEndSec: 20 };
  h.files.set(lrc, '[00:11.00]<00:11.00>In <00:11.25>track\n[00:21.00]Other track');
  for (const priority of ['auto', 'timing', 'embedded', 'lrc'] as const) {
    const result = await getLocalLyrics(cue, false, false, priority);
    assert.equal(result?.origin, 'lrc');
    assert.equal(result?.lines.length, 1);
    assert.equal(result?.lines[0].start, 1000);
    assert.equal(result?.lines[0].words?.[1].start, 1250);
  }
  assert.equal(h.requests, 0);
});
