import * as downloadFiles from '../src/lib/downloadFiles';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('offline album queries filter empty metadata before pagination and keep version search', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const source = readFileSync(new URL('../src/lib/downloadsDb.ts', import.meta.url), 'utf8');
    const catalog = {} as typeof import('../src/lib/downloadsDb');
    const sqlite = {
      execAsync: async (sql: string) => db.exec(sql),
      getAllAsync: async (sql: string, params: SQLInputValue[] = []) => db.prepare(sql).all(...params),
    };
    runInNewContext(ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      exports: catalog,
      require(module: string) {
        switch (module) {
          case 'expo-file-system/legacy':
            return { makeDirectoryAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) };
          case 'expo-sqlite': return { openDatabaseAsync: async () => sqlite };
          case './navidromeRemap': return {};
          case './downloadFiles': return downloadFiles;
          case './perfLog': return { timed: (_name: string, work: () => unknown) => work() };
          default: throw new Error(`Unexpected catalog import ${module}`);
        }
      },
    });

    const dir = '/isolation/';
    await catalog.allAlbums(dir);
    const insert = db.prepare('INSERT INTO albums (id, name, artist, artist_id, data) VALUES (?, ?, ?, ?, ?)');
    for (const [id, name] of [['empty', 'A Record'], ['ready', 'B Record']]) {
      insert.run(id, name, 'Singer', 'artist', JSON.stringify({ id, name, version: 'Deluxe', songCount: 7 }));
    }
    db.prepare('INSERT INTO songs (id, album_id, data) VALUES (?, ?, ?)').run('first', 'ready', '{}');
    const ids = (rows: { id: string }[]) => Array.from(rows, (album) => album.id);
    assert.deepEqual(ids(await catalog.albumsPage(dir, 'name', 1, 0)), ['ready']);
    assert.deepEqual(ids(await catalog.artistAlbums(dir, 'artist')), ['ready']);
    assert.deepEqual(ids(await catalog.searchAlbums(dir, 'Singer', 2)), ['ready']);
    assert.deepEqual(ids(await catalog.searchAlbums(dir, 'Record Deluxe', 2)), ['ready']);
    assert.equal((await catalog.allAlbums(dir))[0].songCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM albums').get()?.n, 2);
  } finally {
    db.close();
  }
});
