import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { inspectCatalogHealth, readGrantedTree } from '../src/lib/storage/catalogHealth';

function handle(db: DatabaseSync, busy = false) {
  return Promise.resolve({
    isInTransactionAsync: async () => busy,
    getFirstAsync: async (sql: string) => db.prepare(sql).get(),
    getAllAsync: async (sql: string, args: number[]) => db.prepare(sql).all(...args),
  } as unknown as NonNullable<Awaited<Parameters<typeof inspectCatalogHealth>[0]['catalog']>>);
}

test('storage health never opens foreign music and reports empty, shared, malformed, missing and inaccessible files separately', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE songs(id TEXT, local_uri TEXT, dl_bytes INTEGER, data TEXT)');
    const folder = 'file:///music/files/';
    for (const [i, file] of ['same', 'same', 'gone', 'empty', 'wrong', 'noaccess', '../outside'].entries()) {
      db.prepare('INSERT INTO songs VALUES (?,?,?,?)').run(String(i), folder + file + '.flac', 5,
        i === 3 ? '{bad' : JSON.stringify({ id: String(i) }));
    }
    const asked: string[] = [];
    const result = await inspectCatalogHealth({ catalog: handle(db), related: [handle(db, true)], dir: 'file:///music/',
      current: () => true, stat: async uri => {
        asked.push(uri);
        if (uri.endsWith('noaccess.flac')) throw new Error('inaccessible');
        return { exists: !uri.endsWith('gone.flac'), size: uri.endsWith('wrong.flac') ? 3 : uri.endsWith('empty.flac') ? 0 : 5 };
      } });
    assert.equal(asked.some(uri => uri.includes('outside')), false);
    assert.deepEqual(result, { checked: 7, missing: 1, abnormal: 3, unreadable: 1, shared: 1,
      indexes: 1, failed: 0, skipped: 1, invalidRows: 1 });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM songs').get()?.n, 7);
  } finally { db.close(); }
});

test('granted trees use metadata only and partial listings never imply lost files', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE songs(id TEXT, file_bytes INTEGER, data TEXT)');
    for (const id of ['ok', 'missing']) db.prepare('INSERT INTO songs VALUES (?,?,?)')
      .run(id, 50, JSON.stringify({ id, localUri: 'content://' + id }));
    const inspect = (complete: boolean) => inspectCatalogHealth({ catalog: handle(db), current: () => true,
      stat: async () => { throw new Error('do not open streams'); },
      saf: () => readGrantedTree(['one'], () => true, async dir => dir === 'one'
        ? [{ uri: 'two', directory: true }] : complete ? [{ uri: 'content://ok', directory: false, size: 50 }] : null) });
    const good = await inspect(true), partial = await inspect(false);
    assert.equal(good.missing, 1); assert.equal(good.unreadable, 0);
    assert.equal(partial.missing, 0); assert.equal(partial.unreadable, 2);
    await assert.rejects(inspectCatalogHealth({ catalog: handle(db), current: () => false, stat: async () => ({ exists: true }) }),
      /owner changed/);
  } finally { db.close(); }
});

test('a busy, closed or broken index is not presented as an empty healthy collection', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const bad = Promise.resolve({ isInTransactionAsync: async () => false, getFirstAsync: async () => ({ quick_check: 'bad row' }) }) as unknown as ReturnType<typeof handle>;
    const report = await inspectCatalogHealth({ catalog: undefined, related: [handle(db, true), bad], current: () => true,
      stat: async () => ({ exists: true }) });
    assert.equal(report.skipped, 2);
    assert.equal(report.failed, 1);
    assert.equal(report.indexes, 1);
  } finally { db.close(); }
});
