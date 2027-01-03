import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { sonicMatches, sonicSequence } from '../src/lib/sonicMix';

const song = (id: string) => ({ id, title: id });
const hit = (id: string, similarity = 0.9) => ({ entry: song(id), similarity });

test('sonic matches ignore absent responses, duplicate entries and non-library playable URLs', () => {
  assert.deepEqual(sonicMatches(null, 25), []);
  const data = [null, {}, { entry: { ...song('x'), url: 'https://example.org' } },
    { entry: { ...song('y'), localUri: 'file:///path' } }, { entry: { ...song('z'), isDir: true } },
    hit('A'), hit('A'), hit('B', NaN), hit('C')];
  assert.deepEqual(sonicMatches(data, 2), [{ song: song('A'), similarity: 0.9 }, { song: song('B'), similarity: undefined }]);
});

test('paths preserve server order and insert enabled endpoints once, never synthesizing an empty path', () => {
  const start = song('A'), end = song('B');
  for (const ids of [['A','C','D','B'], ['C','D'], ['A','C','D']]) {
    const matches = sonicMatches(ids.map(id => hit(id)), 25);
    assert.deepEqual(sonicSequence(matches, 'A', start, end).map(m => m.song.id), ['A','C','D','B']);
    assert.equal(sonicSequence(matches, 'A').some(m => m.song.id === 'A'), false);
  }
  assert.deepEqual(sonicSequence([], 'A', start, end), []);
  assert.deepEqual(sonicSequence([ { song: song('C') } ], 'A', start, start), []);
});

test('Navidrome v1 uses sonicMatch and distinct request shapes through the existing authenticated transport', async () => {
  const source = readFileSync(new URL('../src/api/subsonic.ts', import.meta.url), 'utf8');
  const method = source.slice(source.indexOf('export async function getSonicMatches'), source.indexOf('// ── Jukebox'));
  const api: any = {}, calls: any[] = [];
  runInNewContext(ts.transpileModule(method, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: api, request: async (...args: any[]) => { calls.push(args); return { sonicMatch: [hit('C')] }; } });
  assert.deepEqual(await api.getSonicMatches('owner', 'A'), [hit('C')]);
  assert.deepEqual(await api.getSonicMatches('owner', 'A', 'B'), [hit('C')]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['owner', 'getSonicSimilarTracks.view', { id: 'A', count: 25 }],
    ['owner', 'findSonicPath.view', { startSongId: 'A', endSongId: 'B', count: 15 }],
  ]);
});
