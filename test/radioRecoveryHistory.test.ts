import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { isLiveRadio, PlaybackOutage, RADIO_RECONNECT_DELAYS, retryableRadioError } from '@/lib/backgroundPlayback';
import { radioHistoryCsv, type RadioHistoryEntry } from '@/lib/radioHistoryFormat';

test('only live HTTP radio receives the dedicated reconnect policy', () => {
  assert.equal(isLiveRadio({ url: 'https://radio.test/live' }), true);
  assert.equal(isLiveRadio({ url: 'HTTP://radio.test/live' }), true);
  for (const song of [undefined, {}, { url: 'file:///music/album.flac' },
    { url: 'openlist:library:track.wav', vod: true }, { url: 'https://podcast.test/episode', vod: true },
    { url: 'https://music.test/disc', cueSourceId: 'disc' }]) {
    assert.equal(isLiveRadio(song), false);
  }
  for (const error of ['ERROR_CODE_IO_NETWORK_CONNECTION_FAILED', 'Connection timed out', 'UDP socket closed',
    'HTTP 503', 'Unexpected end of stream']) assert.equal(retryableRadioError(error), true, error);
  for (const error of ['HTTP 401', 'HTTP 403', 'HTTP 410', 'ERROR_CODE_IO_FILE_NOT_FOUND',
    'Network TLS certificate failure', 'HTTP parsing error', 'Unsupported container']) {
    assert.equal(retryableRadioError(error), false, error);
  }
});

test('radio retries stay bounded across repeated errors and a later network edge starts at live position', () => {
  const outage = new PlaybackOutage();
  const active = { songId: 'station', background: true, remote: false, isPlaying: true };
  assert.deepEqual(RADIO_RECONNECT_DELAYS, [4_000, 10_000, 20_000, 40_000]);
  assert.equal(outage.remember('station', 0, 1000, true, RADIO_RECONNECT_DELAYS.length), true);
  let now = 1000;
  for (const delay of RADIO_RECONNECT_DELAYS) {
    now += delay;
    const ticket = outage.retry(active);
    assert.equal(ticket?.positionSec, 0);
    assert.equal(outage.observeStatus('station', { playing: true, isLoaded: false, isBuffering: true }, 0), false);
    assert.equal(outage.remember('station', 0, now, true, RADIO_RECONNECT_DELAYS.length), false);
  }
  assert.equal(outage.retry(active), null);
  assert.equal(outage.waiting, false);
  const restored = outage.networkReturned({ ...active, isPlaying: false }, now + 1000);
  assert.ok(restored);
  assert.equal(restored.positionSec, 0);
  assert.equal(outage.observeStatus('station', { playing: true, isLoaded: true, isBuffering: false }, 0), true);
  assert.equal(outage.pending, false);
  assert.equal(outage.networkReturned(active, now + 2000), null);
});

test('CSV escapes quotes, delimiters and line breaks while neutralizing announcement formulas', () => {
  const csv = radioHistoryCsv([
    { id: 1, station: 'Jazz, "Night"', artist: ' =2+2', title: 'A line\r\nAnother line', heardAt: 0 },
    { id: 2, station: '+Station', artist: '-Artist', title: '\t@formula()', heardAt: 1000 },
    { id: 3, station: 'Normal', artist: '@tag', title: '\rHeading', heardAt: 2000 },
  ]);
  assert.equal(csv, '\uFEFFtime,station,artist,title\r\n'
    + '"1970-01-01T00:00:00.000Z","Jazz, ""Night""","\' =2+2","A line\r\nAnother line"\r\n'
    + '"1970-01-01T00:00:01.000Z","\'+Station","\'-Artist","\'\t@formula()"\r\n'
    + '"1970-01-01T00:00:02.000Z","Normal","\'@tag","\'\rHeading"\r\n');
  assert.equal(radioHistoryCsv([]), '\uFEFFtime,station,artist,title\r\n');
});

function radioDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).run(...values),
    getAllAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).all(...values),
  };
  const source = readFileSync(new URL('../src/lib/radioHistory.ts', import.meta.url), 'utf8');
  const script = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as typeof import('@/lib/radioHistory');
  runInNewContext(script, {
    exports,
    require(name: string) {
      assert.equal(name, 'expo-sqlite');
      return { openDatabaseAsync: async () => db };
    },
  });
  return { ...exports, close: () => sqlite.close() };
}

test('history suppresses short rebroadcasts only within the same profile and station', async () => {
  const db = radioDatabase();
  try {
    await Promise.all([
      db.recordRadioTrack('primary', 'one', 'Station One', ' Track ', ' Artist ', 10_000),
      db.recordRadioTrack('primary', 'one', 'Station One', 'Track', 'Artist', 100_000),
      db.recordRadioTrack('primary', 'one', 'Station One', 'Track', 'Artist', 100_001),
      db.recordRadioTrack('primary', 'two', 'Station Two', 'Track', 'Artist', 101_000),
      db.recordRadioTrack('primary', 'two', 'Station Two', ' \n ', '', 102_000),
      db.recordRadioTrack('secondary', 'one', 'Station One', 'Track', 'Artist', 10_000),
    ]);
    const rows = await db.readRadioHistory('primary');
    const description = (row: RadioHistoryEntry) => [row.heardAt, row.station, row.title, row.artist];
    assert.deepEqual(Array.from(rows, description), [
      [101_000, 'Station Two', 'Track', 'Artist'],
      [100_001, 'Station One', 'Track', 'Artist'],
      [10_000, 'Station One', 'Track', 'Artist'],
    ]);
    await db.clearRadioHistory('primary');
    assert.equal((await db.readRadioHistory('primary')).length, 0);
    assert.equal((await db.readRadioHistory('secondary')).length, 1);
  } finally {
    db.close();
  }
});

test('local history prunes old rows and keeps up to 2,000 per profile', async () => {
  const db = radioDatabase();
  try {
    await db.recordRadioTrack('second', 'one', 'Station One', 'Keep this', '', 1);
    for (let index = 0; index < 2002; index++) {
      await db.recordRadioTrack('primary', 'one', 'Station One', `Track ${index}`, '', index);
    }
    const rows = await db.readRadioHistory('primary');
    assert.equal(rows.length, 2000);
    assert.equal(rows[0].title, 'Track 2001');
    assert.equal(rows[1999].title, 'Track 2');
    assert.equal((await db.readRadioHistory('second'))[0].title, 'Keep this');
  } finally {
    db.close();
  }
});
