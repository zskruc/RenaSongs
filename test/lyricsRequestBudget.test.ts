import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { untilAborted } from '../src/api/deadline';
import { byFolderName } from '../src/lib/librarySort';
import { parseLrc, serializeLrc } from '../src/lib/lrc';
import { createSlots } from '../src/lib/slots';
import * as lyricPairing from '../src/lib/lyricPairing';
import * as lyricWords from '../src/lib/lyricWords';

const source = ts.transpileModule(readFileSync(new URL('../src/api/subsonic.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function harness(structuredLyrics: unknown[] = [], children: unknown[] = []) {
  const sent: string[] = [], headers: (() => void)[] = [];
  let timers = 0, offline = false;
  const deadlines: number[] = [];
  const response = () => ({ ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ 'subsonic-response': { status: 'ok', lyricsList: { structuredLyrics },
      album: { id: 'album', name: 'Album', song: [] }, directory: { id: 'music', child: children } } }) });
  const deps: Record<string, unknown> = {
    'expo-crypto': {},
    'expo/fetch': { fetch: (url: string) => {
      const endpoint = new URL(url).pathname.split('/').at(-1)!; sent.push(endpoint);
      if (endpoint === 'getAlbum.view' || endpoint === 'getMusicDirectory.view') return Promise.resolve(response());
      return new Promise((resolve) => headers.push(() => resolve(response())));
    } },
    '@/i18n': { tg: (value: string) => value },
    '@/lib/absentCovers': { omitsAbsentCovers: () => false },
    '@/lib/librarySort': { byFolderName },
    '@/lib/lyricPairing': lyricPairing,
    '@/lib/lyricWords': lyricWords, '@/lib/navidromeIds': {},
    '@/lib/perfLog': { timed: (_label: string, work: () => unknown) => work(), netTally: () => {} },
    '@/lib/slots': { createSlots }, './deadline': { untilAborted },
    './netGate': { assertCanRequest: () => { if (offline) throw new Error('offline'); } },
  };
  const exports: Record<string, any> = {};
  runInNewContext(source, { exports, __DEV__: false, AbortController, URLSearchParams,
    setTimeout: (_work: unknown, ms: number) => { deadlines.push(ms); return ++timers; }, clearTimeout: () => {},
    require(name: string) { assert.ok(Object.hasOwn(deps, name), name); return deps[name]; } });
  const auth = { serverUrl: 'https://music.test', username: 'test', token: 'test', salt: 'test' };
  return { sent, headers, deadlines, timers: () => timers, offline: () => { offline = true; },
    lyric: (id: string) => exports.getLyricsBySongId(auth, id), album: () => exports.getAlbum(auth, 'album'),
    folder: () => exports.getMusicDirectory(auth, 'music') };
}

test('server directory sorting changes only the subfolders, preserving returned song order', async () => {
  const h = harness([], [
    { id: 'ten', name: 'Disc 10', isDir: true },
    { id: 'start', title: 'Zulu' },
    { id: 'two', name: 'Disc 2', isDir: true },
    { id: 'end', title: 'Alpha' },
  ]);
  const result = await h.folder();
  assert.deepEqual(Array.from(result.dirs, (row: { id: string }) => row.id), ['two', 'ten']);
  assert.deepEqual(Array.from(result.songs, (row: { id: string }) => row.id), ['start', 'end']);
});

test('cold server lyric reads use two slots, start deadlines only on dispatch, and leave ordinary album reads available', async () => {
  const h = harness(); const work = ['a', 'b', 'c', 'd'].map(h.lyric);
  await tick(); assert.equal(h.sent.length, 2); assert.equal(h.timers(), 2);
  assert.deepEqual(h.deadlines, [30_000, 30_000]);
  await h.album(); assert.equal(h.sent.at(-1), 'getAlbum.view');
  assert.equal(h.deadlines.at(-1), 15_000, 'ordinary interactive requests retain their original deadline');
  h.headers[0](); await tick(); assert.equal(h.sent.filter((x) => x === 'getLyricsBySongId.view').length, 3);
  h.headers[1](); await tick(); assert.equal(h.sent.filter((x) => x === 'getLyricsBySongId.view').length, 4);
  h.headers[2](); h.headers[3](); await Promise.all(work);
});

test('lyrics that waited for a server slot recheck offline policy before opening a connection or arming a deadline', async () => {
  const h = harness(); const active = [h.lyric('a'), h.lyric('b')];
  const queued = Promise.allSettled([h.lyric('c'), h.lyric('d')]);
  await tick(); h.offline(); h.headers[0](); h.headers[1]();
  await Promise.all(active); const results = await queued;
  assert.ok(results.every((result) => result.status === 'rejected'));
  assert.equal(h.sent.length, 2); assert.equal(h.timers(), 2);
});

test('the production enhanced lyric reader aligns supplied companions by independent clocks, not missing row positions', async () => {
  const h = harness([
    { kind: 'main', synced: true, offset: 100, line: [{ start: 1100, value: 'One' }, { start: 2100, value: 'Two' }, { start: 3100, value: 'Three' }] },
    { kind: 'translation', synced: true, offset: 200, line: [{ start: 1200, value: '一' }, { start: 3200, value: '三' }] },
    { kind: 'pronunciation', synced: true, line: [{ start: 1010, value: 'yi' }, { start: 3000, value: 'san' }] },
  ]);
  const work = h.lyric('song'); await tick(); h.headers[0](); const result = await work;
  assert.deepEqual(Array.from(result.lines, (line: any) => [line.start, line.value, line.translation, line.romanization]), [
    [1000, 'One', '一', 'yi'], [2000, 'Two', undefined, undefined], [3000, 'Three', '三', 'san'],
  ]);
});

test('the production enhanced lyric reader pairs single-track words with matching parent clocks', async () => {
  const h = harness([{
    kind: 'main', synced: true, offset: 100, agents: [{ id: 'voice', role: 'main' }],
    line: [
      { start: 4000, value: 'Wind rises' }, { start: 8000, value: 'Rain falls' },
      { start: 4000, value: '风起' }, { start: 8000, value: '雨落' },
    ],
    cueLine: [
      { index: 0, agentId: 'voice', value: 'Wind rises', cue: [
        { start: 3975, end: 4410, byteStart: 0 }, { start: 4500, end: 5000, byteStart: 5 },
      ] },
      { index: 1, agentId: 'voice', value: 'Rain falls', cue: [
        { start: 7980, end: 8400, byteStart: 0 }, { start: 8500, end: 9000, byteStart: 5 },
      ] },
    ],
  }]);
  const work = h.lyric('song'); await tick(); h.headers[0](); const result = await work;
  assert.deepEqual(Array.from(result.lines, (line: any) => [line.start, line.value, line.translation]), [
    [3900, 'Wind rises', '风起'], [7900, 'Rain falls', '雨落'],
  ]);
  assert.deepEqual(Array.from(result.lines[0].words, (word: any) => [word.value, word.start, word.end]), [
    ['Wind ', 3875, 4310], ['rises', 4400, 4900],
  ]);
  assert.deepEqual(parseLrc(serializeLrc(result)), JSON.parse(JSON.stringify(result)));
  assert.deepEqual(h.sent, ['getLyricsBySongId.view']);
});

test('the production lyric reader preserves coincident rows when layers or exact segment ends are supplied', async () => {
  const line = [
    { start: 1000, value: 'Wind rises' }, { start: 1000, value: '风起' },
    { start: 4000, value: 'Clouds form' }, { start: 4000, value: '云起' },
    { start: 8000, value: 'Rain falls' }, { start: 8000, value: '雨落' },
  ];
  const main = { kind: 'main', synced: true, line };
  const tracks = [
    [main, { kind: 'translation', synced: true, line: [{ start: 2100, value: 'Unmatched supplied translation' }] }],
    [{ ...main, line: line.map((row) => ({ ...row, end: row.start + 500 })) }],
    [{ ...main, agents: [{ id: 'voice', role: 'main' }, { id: 'other', role: 'duet' }] }],
    [{ ...main, cueLine: [{ index: 0, value: 'Wind rises', cue: [{ start: 1000, byteStart: 100 }] }] }],
    [main, { kind: 'main', synced: false, line: [{ value: 'Another main track' }] }],
  ];
  for (const document of tracks) {
    const h = harness(document);
    const work = h.lyric('song'); await tick(); h.headers[0](); const result = await work;
    assert.deepEqual(Array.from(result.lines, (row: any) => row.value), line.map((row) => row.value));
    assert.ok(result.lines.every((row: any) => !row.translation));
  }
});

test('a long enhanced transcript associates all companions without per-line companion-array scans', async () => {
  const translation = Array.from({ length: 5000 }, (_, index) => ({ start: index * 1000, value: `Translation ${index}` }));
  Object.defineProperty(translation, 'find', { value: () => { throw new Error('quadratic companion scan'); } });
  const h = harness([{ kind: 'main', synced: true, line: translation.map((line) => ({ ...line, value: 'Original' })) },
    { kind: 'translation', synced: true, line: translation }]);
  const work = h.lyric('long'); await tick(); h.headers[0](); const result = await work;
  assert.equal(result.lines.length, 5000); assert.equal(result.lines[4999].translation, 'Translation 4999');
});

test('enhanced pronunciation keeps its own timed syllables after a missing row and independent offset', async () => {
  const h = harness([
    { kind: 'main', synced: true, offset: 100, line: [{ start: 1100, value: '♪' }, { start: 2100, value: '歌' }, { start: 3100, value: '空' }] },
    { kind: 'pronunciation', synced: true, offset: 200, line: [{ start: 2200, value: 'uta' }, { start: 3200, value: 'sora' }],
      cueLine: [{ index: 0, value: 'uta', cue: [{ start: 2220, end: 2400, byteStart: 0 }, { start: 2400, end: 2800, byteStart: 1 }] },
        { index: 1, value: 'wrong', cue: [{ start: 3200, byteStart: 0 }] }] },
  ]);
  const work = h.lyric('song'); await tick(); h.headers[0](); const { lines } = await work;
  assert.equal(lines[0].romanizationWords, undefined);
  assert.equal(lines[1].words, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(lines[1].romanizationWords)), [
    { start: 2020, end: 2200, value: 'u' }, { start: 2200, end: 2600, value: 'ta' }]);
  assert.equal(lines[2].romanization, 'sora');
  assert.equal(lines[2].romanizationWords, undefined);
});
