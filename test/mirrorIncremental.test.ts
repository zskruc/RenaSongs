import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as playlistIndex from '../src/lib/catalog/playlistIndex';

const executable = ts.transpileModule(readFileSync(new URL('../src/lib/mirrorDb.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test('mirror updates only changed song rows and detects membership changes inside a list', async () => {
  const sql = new DatabaseSync(':memory:');
  const writes: number[] = [];
  const db = {
    execAsync: async (statement: string) => sql.exec(statement),
    getAllAsync: async (statement: string) => sql.prepare(statement).all(),
    getFirstAsync: async (statement: string, params: SQLInputValue[] = []) => sql.prepare(statement).get(...params),
    runAsync: async (statement: string, params: SQLInputValue[]) => {
      const result = sql.prepare(statement).run(...params);
      if (statement.startsWith('INSERT INTO songs')) writes.push(Number(result.changes));
      return result;
    },
    withTransactionAsync: async (work: () => Promise<void>) => {
      sql.exec('BEGIN');
      try { await work(); sql.exec('COMMIT'); }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
  };
  const api: Record<string, any> = {};
  const dependencies: Record<string, unknown> = {
    'expo-file-system/legacy': { makeDirectoryAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) },
    './catalog/playlistIndex': playlistIndex,
    'expo-sqlite': { openDatabaseAsync: async () => db },
    './navidromeRemap': {}, './perfLog': { timed: (_name: string, work: () => unknown) => work() },
  };
  runInNewContext(executable, { exports: api, require(name: string) { return dependencies[name]; } });
  const save = (kind: 'starred' | 'playlist', id: string, entry: object, songs: object[]) =>
    api.saveEntry('file:///test/', 'owner', kind, id, entry, songs);
  try {
    const songs = Array.from({ length: 700 }, (_, index) => ({ id: `t${index}`, title: `Song ${index}` }));
    const playlist = { id: 'list', changed: '2026-12-11T00:00:00Z' };
    await save('playlist', 'list', { playlist, songs }, songs);
    assert.equal(writes.reduce((a, b) => a + b), 700);
    writes.length = 0;
    await save('playlist', 'list', { playlist, songs }, songs);
    assert.equal(writes.length, 0);

    const next = songs.slice();
    next[347] = { ...next[347], title: 'Corrected title' };
    await save('playlist', 'list', { playlist, songs: next }, next);
    assert.equal(writes.reduce((a, b) => a + b), 1);
    assert.match(String(sql.prepare('SELECT data FROM songs WHERE id = ?').get('t347')?.data), /Corrected title/);

    const readFavorites = () => api.getStarred('file:///test/', 'owner');
    const favorites = { songs: next.slice(0, 3), albums: [], artists: [] };
    await save('starred', '', favorites, favorites.songs);
    assert.equal((await readFavorites()).songs[1].id, 't1');
    const updated = { ...favorites, songs: [next[0], next[4], next[2]] };
    await save('starred', '', updated, updated.songs);
    assert.equal((await readFavorites()).songs[1].id, 't4');
  } finally { sql.close(); }
});
