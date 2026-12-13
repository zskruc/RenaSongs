import * as SQLite from 'expo-sqlite';
import type { RadioHistoryEntry } from './radioHistoryFormat';

let opening: Promise<SQLite.SQLiteDatabase> | undefined;
let writes = Promise.resolve<unknown>(undefined);
const MAX_HISTORY = 2000;
const REANNOUNCE_MS = 90_000;

function database() {
  return opening ??= SQLite.openDatabaseAsync('resonus-radio-history.db').then(async (db) => {
    await db.execAsync(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS broadcasts (
        id INTEGER PRIMARY KEY, profile TEXT NOT NULL, stationId TEXT NOT NULL,
        station TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, heardAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS broadcasts_profile ON broadcasts(profile,id DESC);
      CREATE INDEX IF NOT EXISTS broadcasts_station ON broadcasts(profile,stationId,id DESC);`);
    return db;
  }).catch((error) => { opening = undefined; throw error; });
}

function write(work: (db: SQLite.SQLiteDatabase) => Promise<void>): Promise<void> {
  const task = writes.catch(() => {}).then(async () => work(await database()));
  writes = task;
  return task;
}

export function recordRadioTrack(profile: string, stationId: string, station: string,
  title: string, artist = '', heardAt = Date.now()) {
  title = title.trim().slice(0, 500);
  if (!title) return Promise.resolve();
  artist = artist.trim().slice(0, 500);
  return write(async (db) => {
    await db.runAsync(`INSERT INTO broadcasts(profile,stationId,station,title,artist,heardAt)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS (
        SELECT 1 FROM (SELECT title,artist,heardAt FROM broadcasts WHERE profile=? AND stationId=? ORDER BY id DESC LIMIT 1)
        WHERE title=? AND artist=? AND heardAt>=?
      )`, profile, stationId, station.slice(0, 500), title, artist, heardAt,
    profile, stationId, title, artist, heardAt - REANNOUNCE_MS);
    await db.runAsync(`DELETE FROM broadcasts WHERE profile=? AND id <
      (SELECT id FROM broadcasts WHERE profile=? ORDER BY id DESC LIMIT 1 OFFSET ?)`,
    profile, profile, MAX_HISTORY - 1);
  });
}

export async function readRadioHistory(profile: string): Promise<RadioHistoryEntry[]> {
  const db = await database();
  return db.getAllAsync<RadioHistoryEntry>(
    'SELECT id,station,title,artist,heardAt FROM broadcasts WHERE profile=? ORDER BY id DESC LIMIT ?', profile, MAX_HISTORY);
}

export function clearRadioHistory(profile: string) {
  return write(async (db) => { await db.runAsync('DELETE FROM broadcasts WHERE profile=?', profile); });
}
