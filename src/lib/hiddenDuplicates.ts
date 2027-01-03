import { hashKey } from './hashKey';
import { mediaCacheDatabase } from './mediaCacheDb';
import { captureCustomizationOwner, type CustomizationScope } from './localCustomizations';
import type { HiddenCopy } from './duplicateSelection';

// Never persist paths, signed media URLs, artwork or the user's credentials.
const created = new WeakMap<object, Promise<void>>();
async function table(scope: CustomizationScope) {
  const db = await mediaCacheDatabase(hashKey(scope.profile));
  let init = created.get(db);
  if (!init) {
    init = db.execAsync('CREATE TABLE IF NOT EXISTS hidden_copies(source TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, seconds INTEGER NOT NULL, PRIMARY KEY(source,id))')
      .catch(error => { created.delete(db); throw error; });
    created.set(db, init);
  }
  await init;
  return db;
}
function check(current: () => boolean) { if (!current()) throw new Error('Duplicate library changed'); }
export async function hiddenCopies(scope: CustomizationScope) {
  const current = captureCustomizationOwner(scope);
  check(current);
  const db = await table(scope);
  check(current);
  const rows = await db.getAllAsync<HiddenCopy>('SELECT id,title,artist,album,seconds FROM hidden_copies WHERE source=? ORDER BY title,id', scope.source);
  check(current);
  return new Map(rows.map(row => [row.id, row]));
}

/** All-or-nothing by profile and music source, including cancellation. */
export async function updateHiddenCopies(scope: CustomizationScope, copies: readonly HiddenCopy[], restore: boolean,
  active: () => boolean, progress: (n: number) => void) {
  const current = captureCustomizationOwner(scope, active);
  check(current);
  const db = await table(scope);
  check(current);
  await db.withExclusiveTransactionAsync(async tx => {
    for (let at = 0; at < copies.length; at += 100) {
      check(current);
      const part = copies.slice(at, at + 100);
      if (restore) {
        await tx.runAsync('DELETE FROM hidden_copies WHERE source=? AND id IN (' + part.map(() => '?').join(',') + ')',
          [scope.source, ...part.map(s => s.id)]);
      } else {
        await tx.runAsync('INSERT OR REPLACE INTO hidden_copies(source,id,title,artist,album,seconds) VALUES ' + part.map(() => '(?,?,?,?,?,?)').join(','),
          part.flatMap(s => [scope.source, s.id, s.title, s.artist, s.album, s.seconds]));
      }
      progress(Math.min(at + 100, copies.length));
    }
    check(current);
  });
}
