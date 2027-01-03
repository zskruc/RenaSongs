import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Song } from '../src/api/subsonic';
import { songContentKind } from '../src/lib/contentKind';
import { listeningBars, listeningInsights, listeningRange } from '../src/lib/listeningMath';
import * as artistRadio from '../src/lib/artistRadio';

function harness() {
  const sqlite = new DatabaseSync(':memory:');
  const reads: string[] = [];
  const podcastEpisodes = new Map<string, Map<string, string>>();
  const podcastReads: { scope: string; ids: string[] }[] = [];
  let hold: (() => Promise<void>) | undefined;
  const values = (args: any[]) => args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  const adapter: any = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, ...args: any[]) => sqlite.prepare(sql).run(...values(args)),
    getFirstAsync: async (sql: string, ...args: any[]) => {
      reads.push(sql); const result = sqlite.prepare(sql).get(...values(args)); await hold?.(); return result;
    },
    getAllAsync: async (sql: string, ...args: any[]) => {
      reads.push(sql); const result = sqlite.prepare(sql).all(...values(args)); await hold?.(); return result;
    },
    withTransactionAsync: async (work: () => Promise<void>) => {
      sqlite.exec('BEGIN'); try { await work(); sqlite.exec('COMMIT'); } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  adapter.withExclusiveTransactionAsync = async (work: (tx: typeof adapter) => Promise<void>) => adapter.withTransactionAsync(() => work(adapter));
  const imports: Record<string, unknown> = {
    'expo-sqlite': { openDatabaseAsync: async () => adapter },
    './currentContentKind': { getSongContentKind: songContentKind }, './smartRules': { normalizeSmartRule: () => null },
    './artistRadio': artistRadio,
    './localLibrary': { hashKey: (profile: string) => `podcast:${profile}` },
    './podcastDb': { findPodcastEpisodeChannels: async (scope: string, ids: readonly string[]) => {
      podcastReads.push({ scope, ids: [...ids] });
      return new Map([...(podcastEpisodes.get(scope) ?? [])].filter(([id]) => ids.includes(id)));
    } },
  };
  const module: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/listeningDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: module, require(name: string) { assert.ok(name in imports, name); return imports[name]; }, setTimeout, clearTimeout });
  const credit = (song: Song, seconds: number, plays: number, day = '2026-11-11', profile = 'A', hour?: number) => {
    module.queueListeningCredit({ profile, day, song, seconds, plays, at: new Date(`${day}T12:00:00`).getTime(), hour });
  };
  const legacyCredit = (song: Song, seconds: number, plays: number, day = '2026-11-11', profile = 'A') => {
    sqlite.prepare('INSERT INTO listening_days VALUES(?,?,?,?,?,?,?)')
      .run(profile, day, song.id, JSON.stringify(song), song.artist ?? '', seconds, plays);
  };
  const knowPodcastEpisode = (profile: string, id: string, channelId: string) => {
    const scope = `podcast:${profile}`;
    const episodes = podcastEpisodes.get(scope) ?? new Map<string, string>();
    episodes.set(id, channelId);
    podcastEpisodes.set(scope, episodes);
  };
  return { module, sqlite, reads, credit, legacyCredit, knowPodcastEpisode, podcastReads,
    clearPodcastEvidence(profile: string) { podcastEpisodes.delete(`podcast:${profile}`); },
    holdReads(fn?: () => Promise<void>) { hold = fn; },
  };
}
const song = (id: string, patch: Partial<Song> = {}): Song => ({ id, title: id, artist: 'Artist', album: 'Album', ...patch });
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

test('hour and genre detail stays profile and content scoped and never synthesizes historical detail', async () => {
  const h = harness();
  try {
    await h.module.listeningPreferences('A');
    const track = song('same', { genre: ' Soul ' });
    h.legacyCredit(track, 500, 2);
    h.credit(track, 12, 0, '2026-11-11', 'A', 9);
    h.credit(track, 18, 1, '2026-11-11', 'A', 10);
    h.credit(song('two', { genres: [{ name: 'soul' }] }), 8, 0, '2026-11-11', 'A', 10);
    h.credit(song('untagged'), 7, 0, '2026-11-11', 'A', 10);
    h.credit(song('talk', { mediaKind: 'podcast', genre: 'Music' }), 3, 0, '2026-11-11', 'A', 11);
    h.credit(track, 50, 1, '2026-11-11', 'B', 12);
    const current = await h.module.listeningReport('A', '2026-11-01', '2026-12-01');
    assert.equal(current.seconds, 545);
    assert.deepEqual(plain(current.details), {
      hourly: [{ hour: 9, seconds: 12 }, { hour: 10, seconds: 33 }],
      genres: [{ genre: 'Soul', seconds: 38 }], taggedSeconds: 38,
    });
    const podcast = await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'podcast');
    assert.deepEqual(plain(podcast.details), { hourly: [{ hour: 11, seconds: 3 }], genres: [], taggedSeconds: 0 });

    const backup = plain(await h.module.exportListeningLedger('A'));
    await h.module.importListeningLedger('C', backup, () => true);
    await h.module.importListeningLedger('C', backup, () => true);
    assert.deepEqual(plain((await h.module.listeningReport('C', '2026-11-01', '2026-12-01')).details), plain(current.details));
    delete backup.details;
    await h.module.importListeningLedger('D', backup, () => true);
    const legacy = await h.module.listeningReport('D', '2026-11-01', '2026-12-01');
    assert.equal(legacy.seconds, current.seconds);
    assert.equal(legacy.details, undefined);
    await h.module.clearMusicToolsProfile('A');
    assert.equal((await h.module.listeningReport('A', '2026-11-01', '2026-12-01')).details, undefined);
    assert.equal((await h.module.listeningReport('B', '2026-11-01', '2026-12-01')).details.hourly[0].seconds, 50);
  } finally { h.sqlite.close(); }
});

test('artist radio seeds use local ranked music and snapshots stay within the owning profile', async () => {
  const h = harness();
  try {
    h.credit(song('one', { artistId: 'a' }), 20, 1);
    h.credit(song('recent', { artistId: 'a' }), 35, 1, '2026-11-13');
    h.credit(song('b', { artistId: 'b' }), 40, 1);
    h.credit(song('old'), 100, 1, '2026-07-01');
    h.credit(song('podcast', { mediaKind: 'podcast' }), 1000, 1);
    h.credit(song('other-account'), 1000, 1, '2026-11-11', 'B');
    const seeds = await h.module.listeningRadioSeeds('A', '2026-09-01', '2026-12-01', () => true);
    assert.deepEqual(plain(seeds).map((row: { song: Song }) => row.song.id), ['recent', 'b']);
    await h.module.saveArtistRadio('A', 'id:a', [song('recent', { localUri: 'file:///private.flac' })], () => true);
    await h.module.saveArtistRadio('B', 'id:a', [song('other-account')], () => true);
    assert.equal((await h.module.readArtistRadio('A', 'id:a', () => true)).tracks[0].localUri, undefined);
    await assert.rejects(h.module.saveArtistRadio('A', 'id:a', [song('old')], () => false), /Radio profile changed/);
    await h.module.clearMusicToolsProfile('A');
    assert.equal((await h.module.readArtistRadio('A', 'id:a', () => true)).tracks.length, 0);
    assert.equal((await h.module.readArtistRadio('B', 'id:a', () => true)).tracks[0].id, 'other-account');
  } finally { h.sqlite.close(); }
});

test('Home artist ranking pages by play count and only include that profile’s music and representative albums', async () => {
  const h = harness();
  try {
    h.credit(song('a-first', { artistId: 'a', artist: 'A', albumId: 'a1', coverArt: 'cover-a1' }), 20, 2);
    h.credit(song('a-second', { artistId: 'a', artist: 'A', albumId: 'a2' }), 9, 6);
    h.credit(song('a-duplicate-album', { artistId: 'a', artist: 'A', albumId: 'a2' }), 10, 1);
    h.credit(song('b-first', { artistId: 'b', artist: 'B', albumId: 'b1' }), 800, 4);
    h.credit(song('unresolved', { artist: 'No artist ID' }), 20, 1);
    h.credit(song('podcast', { artist: 'Podcast', artistId: 'p', mediaKind: 'podcast' }), 1000, 100);
    h.credit(song('other-profile', { artist: 'Other profile', artistId: 'x' }), 1000, 100, '2026-11-11', 'B');
    assert.deepEqual(plain(await h.module.homeArtistRankPage('A', 0, 1, () => true)), [
      { key: 'id:a', id: 'a', name: 'A', plays: 9, albumCovers: ['a2', 'cover-a1'] },
    ]);
    assert.deepEqual(plain(await h.module.homeArtistRankPage('A', 1, 5, () => true)), [
      { key: 'id:b', id: 'b', name: 'B', plays: 4, albumCovers: ['b1'] },
      { key: 'name:No artist ID', name: 'No artist ID', plays: 1, albumCovers: [] },
    ]);
    await assert.rejects(h.module.homeArtistRankPage('A', 0, 1, () => false), /Listening profile changed/);
  } finally { h.sqlite.close(); }
});

test('older RSS listening stays intact and is counted with newer podcast credits for the same day', async () => {
  const h = harness();
  const programme = '科技乱炖', channelId = '1q2w3e';
  const episode = song(`${channelId}/legacy-guid`, { title: '从抖音到红果短剧', artist: programme, album: programme });
  const catalogueOnly = song(`${channelId}/catalogued-guid`, { artist: programme, album: programme });
  const marked = song('legacy-marked-episode', { artist: 'Older show', album: 'Older show', podcastChannelId: '7g5dq' });
  const explicitlyMusic = song(`${channelId}/intentional-music`, { artist: programme, album: programme, mediaKind: 'music' });
  const sameNameMusic = song(`${channelId}/other-recording`, { title: episode.title, artist: programme, album: programme });
  try {
    await h.module.listeningPreferences('A');
    h.legacyCredit(episode, 600, 2);
    h.legacyCredit(catalogueOnly, 25, 1);
    h.legacyCredit(marked, 35, 1, '2020-11-11');
    h.legacyCredit(explicitlyMusic, 60, 1);
    h.legacyCredit(sameNameMusic, 45, 1);
    h.legacyCredit(episode, 200, 1, '2026-11-11', 'B');
    h.knowPodcastEpisode('A', episode.id, channelId);
    h.knowPodcastEpisode('A', catalogueOnly.id, channelId);
    h.knowPodcastEpisode('A', explicitlyMusic.id, channelId);
    h.credit({ ...episode, mediaKind: 'podcast', podcastChannelId: channelId }, 150, 1);
    await h.module.flushListeningCredits();
    const source = h.sqlite.prepare('SELECT * FROM listening_days ORDER BY profile,day,song_id').all();

    const music = await h.module.listeningReport('A', '2026-11-01', '2026-12-01');
    assert.equal(music.seconds, 105);
    assert.equal(music.plays, 2);
    assert.equal(music.firstRecordedDay, '2026-11-11');
    assert.deepEqual(plain(music.top).map((entry: { song: Song }) => entry.song.id), [explicitlyMusic.id, sameNameMusic.id]);
    assert.equal(music.artistRanks[0].seconds, 105);
    assert.equal(music.albumRanks[0].seconds, 105);
    assert.equal((await h.module.listeningSummary('A', '2026-11-01', '2026-12-01')).seconds, 105);

    const podcast = await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'podcast');
    assert.equal(podcast.seconds, 775);
    assert.equal(podcast.plays, 4);
    assert.equal(podcast.songs, 2);
    assert.equal(podcast.firstRecordedDay, '2020-11-11');
    assert.equal(podcast.top[0].seconds, 750);
    assert.equal(podcast.top[0].song.podcastChannelId, channelId);
    assert.deepEqual(plain(podcast.days), [{ day: '2026-11-11', seconds: 775, plays: 4 }]);
    assert.equal((await h.module.listeningSummary('A', '2026-11-01', '2026-12-01', 'podcast')).seconds, 775);
    assert.deepEqual(h.sqlite.prepare('SELECT * FROM listening_days ORDER BY profile,day,song_id').all(), source);
    assert.equal((await h.module.listeningReport('B', '2026-11-01', '2026-12-01')).seconds, 200);
    assert.equal((await h.module.listeningReport('B', '2026-11-01', '2026-12-01', 'podcast')).seconds, 0);
    assert.ok(h.podcastReads.some((read) => read.scope === 'podcast:A' && read.ids.includes(catalogueOnly.id)));

    h.clearPodcastEvidence('A');
    assert.equal((await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'podcast')).seconds, 775,
      'known podcast identity survives removal from the episode catalogue');
    await h.module.clearMusicToolsProfile('A');
    h.legacyCredit(catalogueOnly, 123, 1);
    assert.equal((await h.module.listeningSummary('A', '2026-11-01', '2026-12-01')).seconds, 123,
      'clearing the account removes the derived identities with its listening history');
    assert.equal((await h.module.listeningSummary('B', '2026-11-01', '2026-12-01')).seconds, 200);
  } finally { h.sqlite.close(); }
});

test('confirmed legacy podcasts are removed before limiting artist radio seed rankings', async () => {
  const h = harness();
  try {
    await h.module.listeningPreferences('A');
    for (let index = 0; index < 10; index++) {
      const channelId = `abc${index}d`, name = `Legacy podcast ${index}`;
      const episode = song(`${channelId}/episode`, { artist: name, album: name });
      h.legacyCredit(episode, 500 + index, 3);
      h.knowPodcastEpisode('A', episode.id, channelId);
    }
    h.credit(song('music', { artist: 'Radio seed', artistId: 'real-artist' }), 61, 2);
    const seeds = await h.module.listeningRadioSeeds('A', '2026-09-01', '2026-12-01', () => true);
    assert.deepEqual(plain(seeds).map((seed: { song: Song }) => seed.song.id), ['music']);
    assert.equal((await h.module.listeningReport('A', '2026-11-01', '2026-12-01')).artistCount, 1);
    assert.equal((await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'podcast')).songs, 10);
  } finally { h.sqlite.close(); }
});

test('full-range counts and seconds/plays ranking are computed before bounded result limits', async () => {
  const h = harness();
  try {
    for (let index = 0; index < 35; index++) h.credit(song(`long-${index}`, { artist: `Artist ${index}`, album: `Album ${index}` }), 1_000 + index, 1);
    h.credit(song('frequent', { artist: 'Frequent artist', album: 'Frequent album' }), 20, 100);
    await h.module.flushListeningCredits();
    const time = await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'music', 'seconds');
    assert.equal(time.songs, 36); assert.equal(time.artistCount, 36); assert.equal(time.albumCount, 36); assert.equal(time.activeDays, 1);
    assert.equal(time.top.length, 30); assert.equal(time.artistRanks.length, 30); assert.equal(time.albumRanks.length, 30);
    assert.equal(time.top[0].song.id, 'long-34'); assert.ok(!time.top.some((row: any) => row.song.id === 'frequent'));
    const plays = await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'music', 'plays');
    assert.equal(plays.top[0].song.id, 'frequent'); assert.equal(plays.artistRanks[0].name, 'Frequent artist'); assert.equal(plays.albumRanks[0].name, 'Frequent album');
    assert.equal(plays.plays, 135); assert.deepEqual(plain(plays.days), [{ day: '2026-11-11', seconds: time.seconds, plays: 135 }]);
    const summary = await h.module.listeningSummary('A', '2026-11-01', '2026-12-01');
    assert.equal(summary.top[0].song.id, 'long-34', 'widget summary keeps its existing time ranking');
    assert.equal(summary.artistRanks, undefined, 'widget query does not inherit expensive optional report work');
  } finally { h.sqlite.close(); }
});

test('album identity distinguishes same-name releases while server IDs join guest tracks; representative metadata is recent', async () => {
  const h = harness();
  try {
    h.credit(song('a', { artist: 'First', album: 'Greatest Hits' }), 60, 1);
    h.credit(song('b', { artist: 'Second', album: 'Greatest Hits' }), 80, 1);
    h.credit(song('c', { artist: 'Lead', artistId: 'lead', album: 'Collaboration', albumId: 'shared' }), 90, 1);
    h.credit(song('d', { artist: 'Guest', artistId: 'guest', album: 'Collaboration', albumId: 'shared' }), 30, 1);
    h.credit(song('renamed', { title: 'Old title', artist: 'Same name', artistId: 'identity-one', albumId: 'renamed-album', coverArt: 'old-cover' }), 100, 1, '2026-11-01');
    h.credit(song('renamed', { title: 'New title', artist: 'Same name', artistId: 'identity-one', albumId: 'renamed-album', coverArt: 'new-cover' }), 50, 1, '2026-11-02');
    h.credit(song('other', { artist: 'Same name', artistId: 'identity-two', albumId: 'other-album' }), 40, 1);
    const report = await h.module.listeningReport('A', '2026-11-01', '2026-12-01');
    assert.equal(report.albumCount, 5); assert.equal(report.artistCount, 6);
    assert.equal(report.albumRanks.filter((row: any) => row.name === 'Greatest Hits').length, 2);
    assert.equal(report.albumRanks.find((row: any) => row.id === 'shared').seconds, 120);
    assert.equal(report.artistRanks.filter((row: any) => row.name === 'Same name').length, 2);
    const renamed = report.top.find((row: any) => row.song.id === 'renamed');
    assert.equal(renamed.song.title, 'New title'); assert.equal(renamed.song.coverArt, 'new-cover'); assert.equal(renamed.seconds, 150);
  } finally { h.sqlite.close(); }
});

test('reports isolate profiles, dates and content kinds, and tolerate damaged metadata without losing listening totals', async () => {
  const h = harness();
  try {
    h.credit(song('same'), 10, 1);
    h.credit(song('same', { mediaKind: 'podcast', podcastChannelId: 'show' }), 20, 2);
    h.credit(song('same', { mediaKind: 'audiobook' }), 30, 3);
    h.credit(song('same'), 40, 4, '2026-11-11', 'B');
    h.credit(song('past'), 100, 1, '2026-10-31'); h.credit(song('next'), 200, 1, '2026-12-01');
    await h.module.flushListeningCredits();
    h.sqlite.prepare('INSERT INTO listening_days VALUES(?,?,?,?,?,?,?)').run('A', '2026-11-12', 'damaged', 'not-json', 'Known artist', 42, 2);
    h.sqlite.prepare('INSERT INTO listening_days VALUES(?,?,?,?,?,?,?)').run('A', '2026-11-12', 'wrong', JSON.stringify({ id: 'different', title: 'Wrong' }), '', 12, 1);
    h.sqlite.prepare('INSERT INTO listening_days VALUES(?,?,?,?,?,?,?)').run('A', '2026-11-13', 'zero', JSON.stringify(song('zero')), 'Artist', 0, 0);
    const report = await h.module.listeningReport('A', '2026-11-01', '2026-12-01');
    assert.equal(report.seconds, 64); assert.equal(report.plays, 4); assert.equal(report.songs, 3); assert.equal(report.activeDays, 2);
    assert.equal(report.top.length, 1); assert.equal(report.top[0].song.id, 'same');
    assert.equal((await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'podcast')).seconds, 20);
    assert.equal((await h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'audiobook')).seconds, 30);
    assert.equal((await h.module.listeningReport('B', '2026-11-01', '2026-12-01')).seconds, 40);
    const empty = await h.module.listeningReport('C', '2026-11-01', '2026-12-01');
    assert.equal(empty.seconds, 0); assert.equal(empty.activeDays, 0); assert.deepEqual(plain(empty.top), []); assert.deepEqual(plain(empty.albumRanks), []);
  } finally { h.sqlite.close(); }
});

test('report reads strip private fields and cancel before returning another account or a deleted profile snapshot', async () => {
  for (const deleting of [false, true]) {
    const h = harness();
    try {
      h.credit(song('safe'), 10, 1); await h.module.flushListeningCredits();
      h.sqlite.prepare('UPDATE listening_days SET song=? WHERE profile=?').run(JSON.stringify({ ...song('safe'), url: 'https://private.invalid/?token=SECRET', localUri: 'file:///SECRET', coverArt: 'https://private.invalid/SECRET' }), 'A');
      const before = await h.module.listeningReport('A', '2026-11-01', '2026-12-01'); assert.equal(JSON.stringify(before).includes('SECRET'), false);
      const readsBeforeCancel = h.reads.length;
      let release!: () => void, started!: () => void, current = true;
      const ready = new Promise<void>((resolve) => { started = resolve; });
      h.holdReads(() => { started(); return new Promise<void>((resolve) => { release = resolve; }); });
      const report = h.module.listeningReport('A', '2026-11-01', '2026-12-01', 'music', 'seconds', () => current);
      await ready;
      let clearing: Promise<unknown> | undefined;
      if (deleting) clearing = h.module.clearMusicToolsProfile('A'); else current = false;
      release(); h.holdReads(); await assert.rejects(report, /report changed/);
      await clearing;
      assert.equal(h.reads.length, readsBeforeCancel + 1, 'a canceled snapshot stops after the held read instead of scheduling more work');
      if (deleting) assert.equal(h.sqlite.prepare('SELECT COUNT(*) n FROM listening_days WHERE profile=?').get('A')?.n, 0);
    } finally { h.sqlite.close(); }
  }
});

test('year availability uses actual imported ledger history, independently of recent preferences and selected range', async () => {
  const h = harness();
  try {
    h.credit(song('recent'), 40, 1, '2026-11-11'); await h.module.flushListeningCredits();
    const original = await h.module.listeningPreferences('A');
    await h.module.importListeningLedger('A', { version: 1, preferences: { enabled: false, startedAt: new Date('2024-06-05T12:00:00').getTime() },
      rows: [{ day: '2024-06-05', song: song('imported'), seconds: 90, plays: 2 }] }, () => true);
    await h.module.importListeningLedger('A', { version: 1, preferences: { enabled: true },
      rows: [{ day: '2020-02-29', song: song('podcast', { mediaKind: 'podcast', podcastChannelId: 'show' }), seconds: 70, plays: 1 }] }, () => true);
    h.credit(song('foreign'), 100, 1, '2000-01-01', 'B'); await h.module.flushListeningCredits();
    h.sqlite.prepare('INSERT INTO listening_days VALUES(?,?,?,?,?,?,?)').run('A', '0001-02-30', 'bad-calendar', JSON.stringify(song('bad-calendar')), 'Artist', 5, 1);
    h.sqlite.prepare('INSERT INTO listening_days VALUES(?,?,?,?,?,?,?)').run('A', '1971-01-01', 'empty', JSON.stringify(song('empty')), 'Artist', 0, 0);
    const report = await h.module.listeningReport('A', '2026-01-01', '2027-01-01');
    assert.equal(report.firstRecordedDay, '2024-06-05'); assert.equal(report.seconds, 40, 'the visible report still honors its selected window');
    assert.equal((await h.module.listeningPreferences('A')).startedAt, original.startedAt, 'import and report do not rewrite the recording preference');
    assert.equal((await h.module.listeningReport('A', '2026-01-01', '2027-01-01', 'podcast')).firstRecordedDay, '2020-02-29');
    assert.equal((await h.module.listeningReport('B', '2026-01-01', '2027-01-01')).firstRecordedDay, '2000-01-01');
    assert.equal((await h.module.listeningReport('missing', '2026-01-01', '2027-01-01')).firstRecordedDay, undefined);
  } finally { h.sqlite.close(); }
});

test('all-time chart aggregates every recorded year into at most twenty honest year buckets', () => {
  const at = new Date(2026, 10, 12, 12).getTime();
  assert.deepEqual(listeningRange('all', 2026, at), { from: '1970-01-01', until: '2026-11-13' });
  const rows = Array.from({ length: 57 }, (_, index) => ({ day: `${1970 + index}-01-02`, seconds: index + 1, plays: 2 }));
  const bars = listeningBars(rows, 'all', 2026, at);
  assert.ok(bars.length <= 20); assert.equal(bars[0].label, '1970–1972');
  assert.equal(bars.reduce((sum, row) => sum + row.seconds, 0), rows.reduce((sum, row) => sum + row.seconds, 0));
  assert.equal(bars.reduce((sum, row) => sum + row.plays, 0), 114);
  const one = listeningBars([{ day: '2026-11-11', seconds: 120, plays: 3 }], 'all', 2026, at);
  assert.deepEqual(one, [{ key: '2026', label: '2026', seconds: 120, plays: 3 }]);
  assert.equal(listeningBars([], 'year', 2024, at).length, 12);
  assert.ok(listeningBars([], 'year', 2024, at).every((row) => row.seconds === 0 && row.plays === 0));
});

test('daily insights merge real days, ignore invalid/out-of-range samples and count calendar streaks across DST', () => {
  const rows = [{ day: '2026-03-07', seconds: 60, plays: 1 }, { day: '2026-03-08', seconds: 120, plays: 2 },
    { day: '2026-03-08', seconds: 60, plays: 1 }, { day: '2026-03-09', seconds: 30, plays: 1 },
    { day: '2026-03-11', seconds: 90, plays: 1 }, { day: '2026-03-10', seconds: 0, plays: 0 },
    { day: '2026-02-30', seconds: 1_000, plays: 100 }, { day: '2026-03-12', seconds: 9_999, plays: 100 }];
  const report = listeningInsights(rows, '2026-03-07', '2026-03-12');
  assert.equal(report.activeDays, 4); assert.equal(report.totalDays, 5); assert.equal(report.longestStreak, 3);
  assert.equal(report.dailyAverageSeconds, 90); assert.deepEqual(report.busiestDay, { day: '2026-03-08', seconds: 180, plays: 3 });
  assert.equal(listeningInsights(rows, 'bad', '2026-03-12').dailyAverageSeconds, 0);
  assert.equal(listeningInsights([], '1970-01-01', '2026-03-12').dailyAverageSeconds, 0);
});

test('home totals include recent buffered music once per day and song, isolated from other profiles and podcasts', async () => {
  const h = harness();
  try {
    h.credit(song('a'), 20, 1);
    h.credit(song('a'), 7, 1, '2026-11-12');
    h.credit(song('b'), 5, 1);
    h.credit(song('p', { mediaKind: 'podcast' }), 100, 1);
    h.credit(song('x'), 500, 3, '2026-11-12', 'B');
    assert.deepEqual(plain(await h.module.homeListeningTotals('A')), { seconds: 32, songs: 2, activeDays: 2 });
    assert.deepEqual(plain(await h.module.homeListeningTotals('C')), { seconds: 0, songs: 0, activeDays: 0 });
  } finally { h.sqlite.close(); }
});

test('undo replaces the imported ledger, rolls back a mid-write abort and isolates the other library', async () => {
  const h = harness();
  try {
    h.credit(song('A0'), 8, 1, '2026-11-11', 'A', 9);
    h.credit(song('B0'), 90, 2, '2026-11-12', 'B', 10);
    const before = plain(await h.module.exportListeningLedger('A'));
    const other = plain(await h.module.exportListeningLedger('B'));
    await h.module.importListeningLedger('A', other, () => true);
    const merged = plain(await h.module.exportListeningLedger('A'));
    assert.equal(merged.rows.length, 2);
    let calls = 0;
    await assert.rejects(h.module.importListeningLedger('A', before, () => ++calls < 4, true), /Library changed/);
    assert.deepEqual(plain(await h.module.exportListeningLedger('A')), merged);
    await h.module.importListeningLedger('A', before, () => true, true);
    assert.deepEqual(plain(await h.module.exportListeningLedger('A')), before);
    assert.deepEqual(plain(await h.module.exportListeningLedger('B')), other);
  } finally { h.sqlite.close(); }
});
