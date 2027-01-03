import type { SQLiteDatabase } from 'expo-sqlite';
import { musicFileOwned } from '../downloadFiles';

type Handle = Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync' | 'isInTransactionAsync'>;
type Entry = { rowid: number; uri: string | null; bytes: number | null; invalid: number };
type Info = { exists: boolean; isDirectory?: boolean; size?: number };
export type CatalogHealth = {
  checked: number; missing: number; abnormal: number; unreadable: number; shared: number;
  indexes: number; failed: number; skipped: number; invalidRows: number;
};

/** Read-only, requested by the user. Never decode a full catalog into JS,
 * request remote media, or use a server-supplied path outside its sandbox. */
export async function inspectCatalogHealth(options: {
  catalog?: Promise<Handle>;
  related?: (Promise<Handle> | undefined)[];
  dir?: string;
  current: () => boolean;
  stat: (uri: string) => Promise<Info>;
  saf?: () => Promise<Map<string, number | undefined>>;
}): Promise<CatalogHealth> {
  const { current, catalog, related = [], dir } = options;
  const check = () => { if (!current()) throw new Error('Storage owner changed'); };
  const report: CatalogHealth = { checked: 0, missing: 0, abnormal: 0, unreadable: 0, shared: 0,
    indexes: 0, failed: 0, skipped: 0, invalidRows: 0 };
  if (!catalog) report.skipped++;
  let source: Handle | undefined;
  for (const handle of new Set([catalog, ...related])) {
    if (!handle) continue;
    check();
    try {
      const db = await handle;
      check();
      if (await db.isInTransactionAsync()) { report.skipped++; continue; }
      check();
      const status = await db.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check(1)');
      report.indexes++;
      if (status?.quick_check !== 'ok') { report.failed++; continue; }
      if (handle === catalog) source = db;
    } catch { report.skipped++; }
  }
  check();
  if (!source) return report;
  let saf: Map<string, number | undefined> | null | undefined;
  const local = !dir;
  const projection = local
    ? "CASE WHEN json_valid(data) THEN json_extract(data, '$.localUri') END AS uri, file_bytes AS bytes"
    : "local_uri AS uri, dl_bytes AS bytes";
  const seen = new Set<string>();
  let last = 0;
  while (true) {
    check();
    const rows: Entry[] = await source.getAllAsync<Entry>(
      'SELECT rowid, ' + projection + ', CASE WHEN json_valid(data) THEN json_extract(data, \'$.id\') IS NOT id ELSE 1 END AS invalid' +
        ' FROM songs WHERE rowid > ?' + (local ? '' : ' AND local_uri IS NOT NULL') + ' ORDER BY rowid LIMIT 128', [last]);
    check();
    if (!rows.length) break;
    if (local && saf === undefined && rows.some(row => typeof row.uri === 'string' && row.uri.startsWith('content://'))) {
      try { saf = await options.saf?.() ?? null; } catch { saf = null; }
    }
    for (let n = 0; n < rows.length; n += 4) {
      check();
      await Promise.all(rows.slice(n, n + 4).map(async row => {
        report.checked++;
        if (row.invalid) report.invalidRows++;
        const uri = row.uri;
        if (typeof uri !== 'string' || (dir ? !musicFileOwned(dir, uri) : !/^(?:file|content):\/\//.test(uri))) {
          report.abnormal++; return;
        }
        if (seen.has(uri)) report.shared++;
        seen.add(uri);
        if (uri.startsWith('content://') && !saf) { report.unreadable++; return; }
        try {
          const info = uri.startsWith('content://')
            ? { exists: saf!.has(uri), size: saf!.get(uri), isDirectory: false }
            : await options.stat(uri);
          if (!info.exists) report.missing++;
          else if (info.isDirectory || info.size === 0 || (info.size !== undefined && row.bytes && row.bytes !== info.size))
            report.abnormal++;
          else if (info.size === undefined) report.unreadable++;
        } catch { report.unreadable++; }
      }));
    }
    last = rows[rows.length - 1].rowid;
    if (rows.length < 128) break;
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  check();
  return report;
}

/** Query directory metadata only. An incomplete tree is never interpreted
 * as a list of missing files; its tracks are reported as unverified. */
export async function readGrantedTree(roots: string[], current: () => boolean,
  list: (uri: string) => Promise<{ uri: string; directory?: boolean; size?: number }[] | null>) {
  const seen = new Set<string>(), pending = [...roots], sizes = new Map<string, number | undefined>();
  while (pending.length) {
    const dir = pending.pop()!;
    if (seen.has(dir)) continue;
    seen.add(dir);
    if (!current() || seen.size > 20000) throw new Error('Incomplete library tree');
    const entries = await list(dir);
    if (!entries || !current()) throw new Error('Incomplete directory');
    for (const entry of entries) {
      if (entry.directory === true) pending.push(entry.uri);
      else if (entry.directory === false) sizes.set(entry.uri, entry.size);
      else throw new Error('Unknown document type');
    }
    if (sizes.size > 200000) throw new Error('Too many documents');
  }
  return sizes;
}
