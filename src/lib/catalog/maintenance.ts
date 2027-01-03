import type { SQLiteDatabase } from 'expo-sqlite';

const DAY = 86_400_000;
type Handle = Pick<SQLiteDatabase, 'getFirstAsync' | 'execAsync' | 'isInTransactionAsync'>;

/** Only work on handles the app is already using. Never checkpoint an
 * ongoing transaction or rewrite an existing database to enable vacuum. */
export async function maintainOpenDb(db: Handle, current: () => boolean) {
  if (!current() || await db.isInTransactionAsync() || !current()) return false;
  const wal = await db.getFirstAsync<{ busy: number; log: number; checkpointed: number }>(
    'PRAGMA wal_checkpoint(PASSIVE)');
  if (!current() || !wal || wal.busy || wal.log > wal.checkpointed) return false;
  const mode = await db.getFirstAsync<{ auto_vacuum: number }>('PRAGMA auto_vacuum');
  if (mode?.auto_vacuum === 2 && current()) {
    const free = await db.getFirstAsync<{ freelist_count: number }>('PRAGMA freelist_count');
    if (free && free.freelist_count >= 256 && current() && !(await db.isInTransactionAsync()) && current()) {
      await db.execAsync('PRAGMA incremental_vacuum(128)');
    }
  }
  if (!current()) return false;
  await db.execAsync('PRAGMA shrink_memory');
  return current();
}

const running = new Set<string>();
export async function maintainCatalog(options: {
  profile: string;
  read: (key: string) => Promise<string | null>;
  write: (key: string, value: string) => Promise<void>;
  current: () => boolean;
  tidy: () => Promise<void>;
  opened: () => (Promise<Handle> | undefined)[];
  now?: () => number;
}) {
  const { profile, current, now = Date.now } = options;
  if (!current() || running.has(profile)) return;
  running.add(profile);
  try {
    const key = 'resonus.catalogMaintenance.' + profile;
    const last = Number(await options.read(key));
    const time = now();
    if (!current() || (last > 0 && last <= time && time - last < DAY)) return;
    const handles = new Set(options.opened().filter((db): db is Promise<Handle> => !!db));
    if (handles.size === 0) return;
    await options.tidy();
    for (const handle of handles) {
      if (!current()) return;
      await maintainOpenDb(await handle, current);
    }
    if (current()) await options.write(key, String(time));
  } finally { running.delete(profile); }
}
