import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as playlistIndex from '../src/lib/catalog/playlistIndex';
import * as remap from '../src/lib/navidromeRemap';

test('a playlist ID read during removal and a favorites read before a server remap cannot poison later reads', async () => {
  const raw = new DatabaseSync(':memory:');
  let enter!: () => void, release!: () => void;
  const deleting = new Promise<void>((ready) => { enter = ready; });
  const blocked = new Promise<void>((resume) => { release = resume; });
  const sqlite = {
    execAsync: async (sql: string) => raw.exec(sql),
    getAllAsync: async (sql: string, params = []) => raw.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, params = []) => raw.prepare(sql).get(...params),
    runAsync: async (sql: string, params = []) => {
      if (sql.startsWith('DELETE FROM entries WHERE kind = ? AND id IN')) { enter(); await blocked; }
      return raw.prepare(sql).run(...params);
    },
    withTransactionAsync: async (write: () => Promise<void>) => {
      raw.exec('BEGIN'); try { await write(); raw.exec('COMMIT'); } catch (error) { raw.exec('ROLLBACK'); throw error; }
    },
  };
  const imports: Record<string, unknown> = {
    'expo-file-system/legacy': { makeDirectoryAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) },
    './catalog/playlistIndex': playlistIndex,
    'expo-sqlite': { openDatabaseAsync: async () => sqlite },
    './navidromeRemap': remap, './perfLog': { timed: (_name: string, work: () => unknown) => work() },
  };
  const db = {} as typeof import('../src/lib/mirrorDb');
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/mirrorDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: db, require: (id: string) => imports[id] });
  try {
    await db.saveEntry('cache/', 'A', 'playlist', 'one', { playlist: { id: 'one' }, songs: [{ id: 'track' }] });
    await db.saveEntry('cache/', 'A', 'starred', '', { song: [{ id: 'track' }] });
    assert.ok(await db.getStarred('cache/', 'A'));
    const removing = db.dropEntries('cache/', 'A', 'playlist', ['one']);
    await deleting;
    // The multi-statement ID snapshot now waits for the writer to commit.
    const during = db.playlistSongIds('cache/', 'A');
    release(); await removing;
    assert.equal((await during).size, 0);
    assert.equal((await db.playlistSongIds('cache/', 'A')).size, 0);
    await db.remapMirrorIds('cache/', 'A', (id) => id);
    assert.equal(await db.getStarred('cache/', 'A'), undefined);
  } finally { release(); raw.close(); }
});
