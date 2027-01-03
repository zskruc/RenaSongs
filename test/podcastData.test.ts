import { createEndpointReader } from '../src/lib/httpCooldown';
import * as podcastStorageLease from '../src/lib/podcastStorageLease';
import assert from 'node:assert/strict';
import * as homeShelfLimits from '../src/lib/homeShelfLimits';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create as createStore } from 'zustand';

import { episodePlayed, episodeResumeAt } from '../src/lib/episodeResume';
import { parseFeedAsync, sortEpisodes } from '../src/lib/podcastFeed';
import { createPodcastFeedPreview } from '../src/lib/podcastFeedStream';
import { podcastUrlExtension } from '../src/lib/podcastMedia';
import * as podcastDirectory from '../src/lib/podcastDirectory';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
function compile(path: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, AbortController, Date, setTimeout, clearTimeout, ...globals,
    require(name: string) { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } });
  return exports;
}
const hash = (text: string) => [...text].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36);
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function databaseHarness(legacy = false) {
  const databases = new Map<string, any>();
  const files = new Map<string, number>();
  const fs = { documentDirectory: 'file:///sandbox/', makeDirectoryAsync: async () => {},
    getInfoAsync: async (path: string) => ({ exists: files.has(path), size: files.get(path) ?? 0 }),
    downloadAsync: async (_: string, path: string) => { files.set(path, 512); return { status: 200 }; },
    moveAsync: async ({ from, to }: { from: string; to: string }) => { files.set(to, files.get(from)!); files.delete(from); },
    deleteAsync: async (path: string) => { files.delete(path); }, readDirectoryAsync: async () => [] };
  const connection = (dir: string) => {
    let raw = databases.get(dir); if (!raw) { raw = new DatabaseSync(':memory:'); databases.set(dir, raw); }
    return raw;
  };
  if (legacy) {
    const db = connection('/sandbox/podcasts/a/');
    db.exec(`CREATE TABLE podcast_channels(id TEXT PRIMARY KEY,feed_url TEXT,title TEXT NOT NULL,image_url TEXT,episode_count INTEGER NOT NULL DEFAULT 0,last_published_at INTEGER,refreshed_at INTEGER,data TEXT NOT NULL);
      CREATE TABLE podcast_episodes(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL,published_at INTEGER,duration INTEGER,url TEXT,data TEXT NOT NULL);
      CREATE TABLE podcast_feeds(feed_url TEXT PRIMARY KEY,added_at INTEGER NOT NULL);`);
    db.prepare('INSERT INTO podcast_channels(id,feed_url,title,data) VALUES(?,?,?,?)').run('show', 'https://feed.test/rss', 'Kept show', JSON.stringify({ id: 'show', title: 'Kept show', feedUrl: 'https://feed.test/rss' }));
    db.prepare('INSERT INTO podcast_episodes(id,channel_id,url,data) VALUES(?,?,?,?)').run('show/old', 'show', 'https://audio.test/old.mp3', JSON.stringify({ id: 'show/old', channelId: 'show', title: 'Old episode', url: 'https://audio.test/old.mp3' }));
  }
  const args = (params: unknown[]) => params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  let gate: (() => Promise<void>) | undefined;
  const sqlite = { openDatabaseAsync: async (_: string, __: unknown, dir: string) => {
    const raw = connection(dir);
    return { execAsync: async (sql: string) => raw.exec(sql),
      getFirstAsync: async (sql: string, ...params: unknown[]) => raw.prepare(sql).get(...args(params)) ?? null,
      getAllAsync: async (sql: string, ...params: unknown[]) => raw.prepare(sql).all(...args(params)),
      runAsync: async (sql: string, ...params: unknown[]) => { if (gate) { const wait = gate; gate = undefined; await wait(); } return raw.prepare(sql).run(...args(params)); },
      withTransactionAsync: async (run: () => Promise<void>) => { raw.exec('BEGIN'); try { await run(); raw.exec('COMMIT'); } catch (error) { raw.exec('ROLLBACK'); throw error; } },
      closeAsync: async () => {},
    };
  } };
  const Db = compile('../src/lib/podcastDb.ts', { 'expo-file-system/legacy': fs, 'expo-sqlite': sqlite,
    '@/lib/localLibrary': { hashKey: hash }, './homeShelfLimits': homeShelfLimits, './podcastMedia': { podcastUrlExtension }, '@/api/netGate': { isManualOffline: () => false } });
  return { Db, files, databases, gateNext: (run: () => Promise<void>) => { gate = run; } };
}

test('legacy podcast databases migrate subscriptions atomically and isolate favorites/progress per profile', async () => {
  const { Db, databases } = databaseHarness(true);
  assert.deepEqual([...await Db.addedIds('a')], ['show']);
  assert.equal((await Db.listAllEpisodes('a', 'show'))[0].title, 'Old episode');
  assert.equal(databases.get('/sandbox/podcasts/a/').prepare('PRAGMA user_version').get().user_version, 2);
  await Db.toggleFavorite('a', 'show', 'channel', 'show');
  await Db.saveEpisodeProgress('a', { id: 'show/old', channelId: 'show', positionSec: 73, durationSec: 300 });
  assert.deepEqual([...await Db.favoriteIds('a')], ['show']);
  assert.equal((await Db.listFavoriteChannels('a'))[0].listenedAt > 0, true);
  const [subscription] = await Db.listAddedChannels('a');
  assert.equal(subscription.id, 'show');
  assert.ok(subscription.addedAt > 0);
  assert.ok(subscription.listenedAt > 0);
  assert.equal((await Db.listAddedChannels('b')).length, 0);
  assert.deepEqual([...await Db.favoriteIds('b')], []);
  assert.equal(await Db.getEpisodeProgress('b', 'show/old'), undefined);
  await Db.closePodcastDb('a');
  assert.deepEqual([...await Db.addedIds('a')], ['show']);
});

test('a large feed crosses episode insert batches and rolls back atomically after a partial insert', async () => {
  const { Db } = databaseHarness(true);
  const episodes = Array.from({ length: 251 }, (_, i) => ({
    id: `show/${i}`, channelId: 'show', title: `Episode ${i}`, publishedAt: i + 1,
  }));
  await Db.listAllEpisodes('a', 'show');
  let checkpoints = 0;
  // The guard allows the delete and the first chunk, then retires before the second.
  const task = Db.replaceEpisodes('a', 'show', episodes, () => ++checkpoints <= 2);
  await assert.rejects(task, /scope changed/i);
  assert.equal((await Db.listAllEpisodes('a', 'show'))[0].id, 'show/old');
  await Db.replaceEpisodes('a', 'show', episodes);
  const rows = await Db.listAllEpisodes('a', 'show');
  assert.equal(rows.length, 251);
  assert.equal(rows[0].id, 'show/250');
  assert.equal(rows.at(-1).id, 'show/0');
});

test('feed refresh retains downloaded episodes missing from a trimmed feed and rolls back a cancelled replacement', async () => {
  const { Db, files } = databaseHarness();
  const old = { id: 'show/old', channelId: 'show', title: 'Keep my offline episode', url: 'https://audio.test/old.mp3' };
  await Db.saveChannel('a', { id: 'show', title: 'Show', feedUrl: 'https://feed.test/rss' });
  await Db.replaceEpisodes('a', 'show', [old]);
  files.set('file:///saved.mp3', 80);
  await Db.saveDownload('a', old, 'file:///saved.mp3', 80);
  await Db.replaceEpisodes('a', 'show', [{ id: 'show/new', channelId: 'show', title: 'New' }]);
  assert.equal((await Db.listAllEpisodes('a', 'show')).length, 2);
  assert.equal((await Db.listDownloads('a'))['show/old'], 'file:///saved.mp3');
  let checks = 0;
  await assert.rejects(Db.replaceEpisodes('a', 'show', [{ id: 'show/x', channelId: 'show' }, { id: 'show/y', channelId: 'show' }], () => ++checks < 3));
  assert.deepEqual(plain((await Db.listAllEpisodes('a', 'show')).map((x: any) => x.id).sort()), ['show/new', 'show/old']);
  assert.equal(files.has('file:///saved.mp3'), true);
});

test('queued database commits recheck the ownership predicate after waiting', async () => {
  const h = databaseHarness(); await h.Db.addedIds('a');
  let release!: () => void;
  h.gateNext(() => new Promise<void>((resolve) => { release = resolve; }));
  const blocker = h.Db.addChannel('a', 'show'); await turn();
  let current = true;
  const write = h.Db.saveDownload('a', { id: 'episode', channelId: 'show' }, 'file:///new.mp3', 4, () => current);
  current = false; release(); await blocker;
  await assert.rejects(write);
  assert.equal(Object.keys(await h.Db.listDownloads('a')).length, 0);
});

test('a genuine RSS prefix merges at most seven without full validators, loss of rich records, or downgrading a complete feed', async () => {
  const h = databaseHarness(), Db = h.Db;
  const channel = { id: 'show', title: 'Preview', feedUrl: 'https://feed.test/rss', syncComplete: false,
    etag: 'not-complete', lastModified: 'yesterday', refreshedAt: 123, lastPublishedAt: 100, newSinceAt: 99, episodeCount: 999 };
  const episode = { id: 'show/one', channelId: 'show', title: 'Original rich episode', firstSeenAt: 10,
    descriptionHtml: '<p>Keep original notes</p>', url: 'https://audio.test/one.mp3' };
  const partial = await Db.mergePreview('a', channel, [episode]);
  assert.equal(partial.syncComplete, false);
  for (const field of ['etag', 'lastModified', 'refreshedAt', 'lastPublishedAt', 'newSinceAt', 'episodeCount'])
    assert.equal(partial[field], undefined, field);
  await Db.saveEpisodeProgress('a', { id: episode.id, channelId: 'show', positionSec: 50, durationSec: 400 });
  await Db.saveDownload('a', episode, 'file:///offline.mp3', 30);
  await Db.toggleFavorite('a', episode.id, 'episode', 'show');
  await Db.mergePreview('a', { ...channel, title: 'Retry' }, [{ ...episode, title: 'Lesser prefix', firstSeenAt: 99, descriptionHtml: undefined }]);
  assert.equal((await Db.getEpisode('a', episode.id)).title, episode.title);
  assert.equal((await Db.getEpisode('a', episode.id)).descriptionHtml, episode.descriptionHtml);
  assert.equal((await Db.getEpisodeProgress('a', episode.id)).positionSec, 50);
  assert.equal((await Db.listDownloads('a'))[episode.id], 'file:///offline.mp3');
  assert.equal((await Db.favoriteIds('a')).has(episode.id), true);
  await assert.rejects(Db.mergePreview('a', channel, Array.from({ length: 8 }, (_, id) => ({ ...episode, id: `show/${id}` }))));
  await assert.rejects(Db.mergePreview('a', channel, [{ ...episode, id: 'other/one' }]), /Invalid podcast preview/);
  await Db.saveFeedSnapshot('a', { ...channel, title: 'Complete', etag: 'full', episodeCount: 1 }, [episode]);
  assert.equal(await Db.mergePreview('a', channel, [{ ...episode, id: 'show/new' }]), undefined);
  assert.equal((await Db.getChannel('a', 'show')).title, 'Complete');
  assert.equal((await Db.getChannel('a', 'show')).etag, 'full');
  assert.equal((await Db.listAllEpisodes('a', 'show')).length, 1);
  assert.equal(await Db.getChannel('b', 'show'), undefined);
});

test('a cancelled or failed full snapshot rolls back episodes and completeness, then succeeds without deleting retained downloads', async () => {
  const h = databaseHarness(), Db = h.Db;
  const partial = { id: 'show', title: 'First episodes', feedUrl: 'https://feed.test/rss', syncComplete: false };
  const old = { id: 'show/old', channelId: 'show', title: 'Keep', firstSeenAt: 10, url: 'https://audio.test/old.mp3' };
  await Db.mergePreview('a', partial, [old]);
  await Db.saveDownload('a', old, 'file:///saved.mp3', 80);
  await Db.saveEpisodeProgress('a', { id: old.id, channelId: 'show', positionSec: 50, durationSec: 400 });
  const complete = { ...partial, title: 'Whole feed', syncComplete: true, etag: 'fresh', episodeCount: 2, refreshedAt: 200 };
  const rows = [old, { ...old, id: 'show/new', title: 'New', firstSeenAt: 20 }];
  let checks = 0;
  await assert.rejects(Db.saveFeedSnapshot('a', complete, rows, () => ++checks < 6), /scope changed/);
  assert.equal((await Db.getChannel('a', 'show')).syncComplete, false);
  assert.equal((await Db.getChannel('a', 'show')).etag, undefined);
  assert.deepEqual(plain((await Db.listAllEpisodes('a', 'show')).map((value: any) => value.id)), [old.id]);
  assert.equal((await Db.getEpisodeProgress('a', old.id)).positionSec, 50);
  await Db.saveFeedSnapshot('a', complete, rows);
  assert.equal((await Db.getChannel('a', 'show')).syncComplete, true);
  assert.equal((await Db.getChannel('a', 'show')).etag, 'fresh');
  assert.equal((await Db.getEpisode('a', old.id)).firstSeenAt, 10);
  assert.equal((await Db.listDownloads('a'))[old.id], 'file:///saved.mp3');
});

test('late cover work only merges into its exact complete generation and cannot undo current feed fields', async () => {
  const { Db } = databaseHarness();
  const channel = { id: 'show', title: 'Current title', imageUrl: 'https://art.test/new.jpg', refreshedAt: 200, etag: 'current' };
  await Db.saveFeedSnapshot('a', channel, []);
  assert.equal(await Db.updateChannelArt('a', 'show', channel.imageUrl, 100, 'file:///stale.jpg', () => true), false);
  assert.equal(await Db.updateChannelArt('a', 'show', 'https://art.test/old.jpg', 200, 'file:///stale.jpg', () => true), false);
  await assert.rejects(Db.updateChannelArt('a', 'show', channel.imageUrl, 200, 'file:///cancelled.jpg', () => false));
  assert.equal(await Db.updateChannelArt('a', 'show', channel.imageUrl, 200, 'file:///cover.jpg', () => true), true);
  const stored = await Db.getChannel('a', 'show');
  assert.equal(stored.title, channel.title); assert.equal(stored.etag, channel.etag);
  assert.equal(stored.artFile, 'file:///cover.jpg');
  await Db.mergePreview('b', { ...channel, syncComplete: false }, []);
  assert.equal(await Db.updateChannelArt('b', 'show', channel.imageUrl, undefined, 'file:///cover.jpg', () => true), false);
});

test('bulk played marks use one transaction, retain audio, and roll back every mark on cancellation', async () => {
  const h = databaseHarness();
  await h.Db.saveChannel('a', { id: 'show', title: 'Show', feedUrl: 'https://feed.test/rss' });
  await h.Db.replaceEpisodes('a', 'show', [{ id: 'one', channelId: 'show', title: 'One', url: 'https://audio.test/one.mp3' }]);
  await h.Db.saveEpisodeProgress('a', { id: 'one', channelId: 'show', positionSec: 20, durationSec: 300 });
  await h.Db.saveDownload('a', { id: 'one', channelId: 'show' }, 'file:///one.mp3', 42);
  const episodes = [{ id: 'one', channelId: 'show', durationSec: 300 }, { id: 'two', channelId: 'show', durationSec: 0 }];
  let checks = 0;
  await assert.rejects(h.Db.markManyPlayed('a', episodes, () => ++checks < 3));
  assert.equal((await h.Db.getEpisodeProgress('a', 'one')).positionSec, 20);
  assert.equal(await h.Db.getEpisodeProgress('a', 'two'), undefined);
  await h.Db.markManyPlayed('a', episodes, () => true);
  assert.equal((await h.Db.getEpisodeProgress('a', 'one')).positionSec, 300);
  assert.equal((await h.Db.getEpisodeProgress('a', 'two')).positionSec, 1);
  assert.equal((await h.Db.listDownloads('a')).one, 'file:///one.mp3');
  assert.equal(await h.Db.getEpisodeProgress('b', 'one'), undefined);
});

test('podcast resume treats short clips, unknown duration and invalid values safely', () => {
  assert.equal(episodePlayed(0, 20), false);
  assert.equal(episodePlayed(18, 20), true);
  assert.equal(episodeResumeAt(70, 300), 70);
  assert.equal(episodeResumeAt(290, 300), 0);
  assert.equal(episodeResumeAt(70, 0), 70);
  assert.equal(episodeResumeAt(Number.NaN, 300), 0);
  assert.equal(episodeResumeAt(Infinity, 300), 0);
  assert.equal(podcastUrlExtension('https://audio.test/file.mp3?signature=example'), 'mp3');
});

function apiHarness() {
  let offline = false;
  const h = databaseHarness();
  const owner = { username: 'one', serverUrl: 'https://one.test' };
  const useAuthStore = createStore(() => ({ auth: owner, offline: false }));
  const profileScopeId = () => useAuthStore.getState().auth.username;
  let xml = '', bodyWait: Promise<void> | undefined, status = 200, etag = 'test-etag';
  const requests: { url: string; headers: Record<string, string>; signal: AbortSignal }[] = [];
  const downloaded: { channel: any; episodes: any[]; automatic: boolean }[] = [];
  const invalidations: string[] = [];
  const usePodcastDownloads = createStore(() => ({ scope: hash('one'), files: {} as Record<string, string>,
    download: async (channel: any, episodes: any[], automatic: boolean) => downloaded.push({ channel, episodes, automatic }),
    deleteEpisodes: async () => {}, deleteShow: async () => {} }));
  const imports = {
    '@/lib/httpCooldown': { readDiscoveryEndpoint: createEndpointReader() },
    'expo/fetch': { fetch: async (url: string, options: any) => {
      requests.push({ url, ...options });
      if (offline) throw new TypeError("Network request failed");
      return { status, ok: status >= 200 && status < 300, headers: { get: (name: string) => name === 'etag' ? etag : null },
        text: async () => { if (bodyWait) await bodyWait; return xml; } };
    } },
    '@/store/networkType': { noNetwork: async () => offline }, './netGate': { assertCanRequest() {}, isManualOffline: () => false, OfflineError: class extends Error {} },
    '@/store/auth': { profileScopeId, useAuthStore },
    '@/store/podcastDownloads': { usePodcastDownloads },
    '@/store/player': { usePlayerStore: { getState: () => ({ playQueue: async () => {} }) } },
    '@/lib/podcastProgress': { markPodcastPlayed: async () => {} },
    '@/lib/episodeResume': { episodePlayed },
    '@/lib/localLibrary': { hashKey: hash },
    '@/lib/query': { queryClient: { invalidateQueries: ({ queryKey }: any) => { invalidations.push(queryKey[0]); return Promise.resolve(); } } },
    '@/lib/podcastDb': h.Db,
    '@/lib/podcastFeed': { parseFeedAsync, sortEpisodes },
    '@/lib/podcastStorageLease': podcastStorageLease,
    '@/lib/podcastFeedStream': { createPodcastFeedPreview },
    '@/lib/podcastDirectory': podcastDirectory,
  };
  const Api = compile('../src/api/podcasts.ts', imports);
  const feed = (ids: string[]) => `<rss><channel><title>Example show</title>${ids.map((id, i) => `<item><guid>${id}</guid><title>${id}</title><pubDate>${new Date(2026, 0, 20 - i).toUTCString()}</pubDate><enclosure url="https://audio.test/${id}.mp3" type="audio/mpeg"/></item>`).join('')}</channel></rss>`;
  return { ...h, Api, disconnect: (value: boolean) => { offline = value; }, downloaded, useAuthStore, requests, usePodcastDownloads, invalidations, setFeed: (ids: string[]) => { xml = feed(ids); },
    setXml: (value: string) => { xml = value; }, setStatus: (value: number) => { status = value; },
    setEtag: (value: string) => { etag = value; }, waitBody: (value?: Promise<void>) => { bodyWait = value; } };
}

test('full metadata becomes usable before artwork settles, while background art keeps its own account owner', async () => {
  for (const changedAccount of [false, true]) {
    const h = apiHarness(), controller = new AbortController();
    let release!: () => void, finished!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const completed = new Promise<void>((resolve) => { finished = resolve; });
    h.Db.savePodcastArt = async () => { await waiting; return 'file:///background-cover.jpg'; };
    const update = h.Db.updateChannelArt;
    h.Db.updateChannelArt = async (...args: any[]) => { const result = await update(...args); finished(); return result; };
    h.setXml('<rss><channel><title>Artwork show</title><itunes:image href="https://art.test/image.jpg"/>'
      + '<item><guid>one</guid><title>One</title><enclosure url="https://audio.test/one.mp3"/></item></channel></rss>');
    const channel = await h.Api.refreshChannel('https://feed.test/rss', { signal: controller.signal });
    assert.equal(channel.syncComplete, true); assert.equal(channel.artFile, undefined);
    assert.equal((await h.Db.listAllEpisodes(hash('one'), channel.id)).length, 1);
    assert.equal((await h.Db.getChannel(hash('one'), channel.id)).artFile, undefined, 'art must not hold the first usable snapshot');
    controller.abort(); // Leaving the detail does not cancel separately owned post-commit caching.
    if (changedAccount) {
      const original = h.useAuthStore.getState().auth;
      h.useAuthStore.setState({ auth: { username: 'two', serverUrl: 'https://two.test' } });
      h.useAuthStore.setState({ auth: original });
    }
    release();
    if (changedAccount) {
      await turn(); assert.equal((await h.Db.getChannel(hash('one'), channel.id)).artFile, undefined);
    } else {
      await completed; assert.equal((await h.Db.getChannel(hash('one'), channel.id)).artFile, 'file:///background-cover.jpg');
    }
  }
});

test('an unsolicited304 cannot promote or clear an incomplete first-seven cache', async () => {
  const h = apiHarness(), id = hash('https://feed.test/rss'), profile = hash('one');
  await h.Db.mergePreview(profile, { id, title: 'First episodes', feedUrl: 'https://feed.test/rss', syncComplete: false },
    [{ id: `${id}/one`, channelId: id, title: 'One', url: 'https://audio.test/one.mp3' }]);
  h.setStatus(304);
  await assert.rejects(h.Api.refreshChannel('https://feed.test/rss'), (error: any) => error.code === 'http');
  assert.equal(h.requests[0].headers['if-none-match'], undefined);
  assert.equal((await h.Db.getChannel(profile, id)).syncComplete, false);
  assert.equal((await h.Db.listAllEpisodes(profile, id)).length, 1);
});

test('a truncated RSS tail leaves its committed first seven incomplete and cannot publish full validators', async () => {
  const h = apiHarness(), id = hash('https://feed.test/rss'), profile = hash('one');
  h.setXml('<rss><channel><title>Truncated show</title>' + Array.from({ length: 7 }, (_, index) =>
    `<item><guid>${index}</guid><title>Episode ${index}</title><enclosure url="https://audio.test/${index}.mp3"/></item>`).join('')
    + '<item><guid>unfinished');
  let partial: any;
  await assert.rejects(h.Api.refreshChannel('https://feed.test/rss', { onPreview: (channel: any) => { partial = channel; } }));
  assert.equal(partial.syncComplete, false);
  assert.equal((await h.Db.getChannel(profile, id)).syncComplete, false);
  assert.equal((await h.Db.getChannel(profile, id)).etag, undefined);
  assert.equal((await h.Db.listAllEpisodes(profile, id)).length, 7);
});

test('automatic podcast downloads select only unique new arrivals, cap3, and never sweep initial backlog', async () => {
  const h = apiHarness(); h.setFeed(['old-a', 'old-b']);
  const channel = await h.Api.subscribe('https://feed.test/rss');
  await h.Api.setChannelAutoDownload(channel.id, true);
  assert.equal(h.downloaded.length, 0);
  h.setFeed(['new-a', 'new-a', 'new-b', 'new-c', 'new-d', 'old-a', 'old-b']);
  await h.Api.refreshChannel('https://feed.test/rss');
  assert.equal(h.downloaded.length, 1);
  assert.deepEqual(plain(h.downloaded[0].episodes.map((x) => x.title)), ['new-a', 'new-b', 'new-c']);
  assert.equal(h.downloaded[0].automatic, true);
  await h.Api.refreshChannel('https://feed.test/rss');
  assert.equal(h.downloaded.length, 1, 'unchanged episode set must not redownload');
  assert.deepEqual(plain(await h.Api.listAddedChannels()).map((x: any) => x.id), [channel.id]);
  assert.equal((await h.Api.favoriteIds()).size, 0, 'adding a show must not favorite it');
});

test('source change aborts a feed body and rejects late metadata/artwork writes', async () => {
  const h = apiHarness(); h.setFeed(['one']);
  let release!: () => void;
  h.waitBody(new Promise<void>((resolve) => { release = resolve; }));
  const work = h.Api.refreshChannel('https://feed.test/new'); await turn();
  h.useAuthStore.setState({ auth: { username: 'two', serverUrl: 'https://two.test' } });
  release(); await assert.rejects(work);
  assert.equal(h.requests[0].signal.aborted, true);
  assert.equal((await h.Db.listChannels(hash('one'))).length, 0);
  assert.equal((await h.Db.listChannels(hash('two'))).length, 0);
});

test('conditional304 preserves episodes and clears a previous feed error without redownloading audio', async () => {
  const h = apiHarness(); h.setFeed(['old']);
  const ch = await h.Api.subscribe('https://feed.test/rss');
  await h.Db.saveChannel(hash('one'), { ...ch, error: 'http' });
  h.setStatus(304);
  const fresh = await h.Api.refreshChannel('https://feed.test/rss');
  assert.equal(fresh.error, undefined);
  assert.equal((await h.Api.listAllEpisodes(ch.id)).length, 1);
  assert.equal(h.requests[1].headers['if-none-match'], 'test-etag');
  assert.equal(h.downloaded.length, 0);
});

test('a temporary empty RSS keeps published episodes, cover, validators and saved audio', async () => {
  const h = apiHarness(), profile = hash('one'), url = 'https://feed.test/rss';
  h.setFeed(['saved', 'ordinary']);
  const show = await h.Api.refreshChannel(url);
  const initial = await h.Db.listAllEpisodes(profile, show.id);
  await h.Db.saveDownload(profile, initial[0], 'file:///saved.mp3', 80);
  await h.Db.saveChannel(profile, { ...show, artFile: 'file:///cover.jpg' });
  h.setEtag('temporary-empty');
  h.setFeed([]);
  await assert.rejects(h.Api.refreshChannel(url), (error: any) => error.code === 'notFeed');
  const kept = await h.Db.getChannel(profile, show.id);
  assert.equal(kept.error, 'notFeed');
  assert.equal(kept.etag, 'test-etag');
  assert.equal(kept.artFile, 'file:///cover.jpg');
  assert.equal(kept.episodeCount, 2);
  assert.deepEqual(plain(await h.Db.listAllEpisodes(profile, show.id)), plain(initial));
  assert.equal((await h.Db.listDownloads(profile))[initial[0].id], 'file:///saved.mp3');
  h.setStatus(304);
  assert.equal((await h.Api.refreshChannel(url)).error, undefined);
  assert.equal(h.requests.at(-1)?.headers['if-none-match'], 'test-etag');
});

test('a newly opened RSS can legitimately have an empty catalog', async () => {
  const h = apiHarness();
  h.setFeed([]);
  const show = await h.Api.refreshChannel('https://feed.test/empty');
  assert.equal(show.episodeCount, 0);
  assert.equal(show.syncComplete, true);
  assert.equal(show.error, undefined);
});

test('same-account simultaneous feed refreshes share one request and release their ticket afterwards', async () => {
  const h = apiHarness(); h.setFeed(['one']);
  let release!: () => void;
  h.waitBody(new Promise<void>((resolve) => { release = resolve; }));
  const first = h.Api.refreshChannel('https://feed.test/rss');
  const second = h.Api.refreshChannel('https://feed.test/rss');
  await turn(); assert.equal(h.requests.length, 1);
  release(); await Promise.all([first, second]); h.waitBody();
  await h.Api.refreshChannel('https://feed.test/rss');
  assert.equal(h.requests.length, 2);
});

test('an account change during the auto-download preference read cannot enqueue the previous feed under the new account', async () => {
  const h = apiHarness(); h.setFeed(['old']); const ch = await h.Api.subscribe('https://feed.test/rss');
  await h.Api.setChannelAutoDownload(ch.id, true);
  let release!: (value: unknown) => void, waiting = false;
  h.Db.autoDownloadIds = () => { waiting = true; return new Promise((resolve) => { release = resolve; }); };
  h.setFeed(['new', 'old']); const refresh = h.Api.refreshChannel('https://feed.test/rss');
  while (!waiting) await turn();
  h.useAuthStore.setState({ auth: { username: 'two', serverUrl: 'https://two.test' } });
  release(new Set([ch.id])); await assert.rejects(refresh);
  assert.equal(h.downloaded.length, 0);
});

test('manual progress marking and account change prevent old player reads/ticks publishing', async () => {
  const h = databaseHarness();
  let owner = 'one';
  const query = { queryClient: { invalidateQueries: async () => {} } };
  const auth = createStore(() => ({ auth: { username: owner }, offline: false }));
  const M = compile('../src/lib/podcastProgress.ts', { '@/store/auth': { profileScopeId: () => owner, useAuthStore: auth }, './localLibrary': { hashKey: hash }, './query': query,
    './podcastDb': h.Db, './episodeResume': { episodeResumeAt } });
  const song = { id: 'ep', podcastChannelId: 'show', duration: 300 };
  const version = M.podcastProgressVersion(song, owner);
  await M.writePodcastProgress(song, 80, 300, owner, version, true);
  assert.equal(await M.readPodcastResume(song, owner, version), 80);
  await M.markPodcastPlayed(song, true);
  await M.writePodcastProgress(song, 90, 300, owner, version, true);
  assert.equal((await h.Db.getEpisodeProgress(hash(owner), 'ep')).positionSec, 300);
  await assert.rejects(M.readPodcastResume(song, owner, version));
  const markedVersion = M.podcastProgressVersion(song, owner);
  owner = 'two';
  await M.writePodcastProgress(song, 20, 300, 'one', markedVersion, true);
  assert.equal(await h.Db.getEpisodeProgress(hash(owner), 'ep'), undefined);
  assert.equal((await h.Db.getEpisodeProgress(hash('one'), 'ep')).positionSec, 300);
  owner = 'one';
  auth.setState({ auth: { username: 'two' } }); auth.setState({ auth: { username: 'one' } });
  assert.equal(M.ownsPodcastProgress(song, owner, markedVersion), false, 'account ABA invalidates the old playback owner');
  const oldToken = M.podcastProgressVersion(song, owner);
  for (let n = 0; n < 600; n++) M.podcastProgressVersion({ id: `unrelated-${n}`, podcastChannelId: 'other' }, owner);
  assert.equal(M.ownsPodcastProgress(song, owner, oldToken), false, 'bounded eviction must never restore a previously valid token');
  await M.writePodcastProgress(song, 12, 300, owner, oldToken, true);
  assert.equal((await h.Db.getEpisodeProgress(hash(owner), 'ep')).positionSec, 300);
});

test('a publisher GUID change migrates offline audio, manual protection, favorites and progress without treating it as new', async () => {
  const h = apiHarness(), scope = hash('one'), url = 'https://feed.test/rss';
  h.setFeed(['old', 'favorite-only', 'ordinary']);
  const ch = await h.Api.subscribe(url);
  const [old, heart] = await h.Db.listAllEpisodes(scope, ch.id);
  for (const ep of [old, heart]) await h.Db.toggleFavorite(scope, ep.id, 'episode', ch.id);
  await h.Api.setChannelAutoDownload(ch.id, true);
  await h.Db.saveDownload(scope, old, 'file:///saved.mp3', 80, () => true, true);
  await h.Db.markDownloadsManual(scope, [old.id]);
  await h.Db.saveEpisodeProgress(scope, { id: old.id, channelId: ch.id, positionSec: 92, durationSec: 100 });
  const raw = h.databases.get(`/sandbox/podcasts/${scope}/`);
  raw.prepare('INSERT INTO podcast_transcript_cache VALUES(?,?,?,?,?)').run(old.id, ch.id, 'text', '[]', 1);
  h.usePodcastDownloads.setState({ files: { [old.id]: 'file:///saved.mp3' } });
  h.setXml('<rss><channel><title>Example show</title><item><guid>new</guid><title>Renamed</title>'
    + '<enclosure url="https://audio.test/old.mp3" type="audio/mpeg"/></item></channel></rss>');
  const refreshed = await h.Api.refreshChannel(url);
  assert.equal(refreshed.newSinceAt, undefined); assert.equal(h.downloaded.length, 0);
  const rows = await h.Db.listAllEpisodes(scope, ch.id);
  const renamed = rows.find((e: any) => e.title === 'Renamed');
  assert.equal(rows.length, 2); assert.notEqual(renamed.id, old.id); assert.equal(renamed.firstSeenAt, old.firstSeenAt);
  assert.deepEqual([...await h.Db.favoriteIds(scope)].sort(), [renamed.id, heart.id].sort());
  assert.deepEqual(plain(h.usePodcastDownloads.getState().files), { [renamed.id]: 'file:///saved.mp3' });
  assert.ok(h.invalidations.includes('podcastFavorites'));
  for (const table of ['podcast_progress', 'podcast_manual_downloads', 'podcast_downloads', 'podcast_transcript_cache']) {
    assert.equal(raw.prepare(`SELECT episode_id FROM ${table}`).get().episode_id, renamed.id);
  }
  assert.equal(raw.prepare('SELECT automatic FROM podcast_downloads').get().automatic, 0);
  assert.equal(raw.prepare('SELECT position_sec FROM podcast_progress').get().position_sec, 92);
  assert.ok(raw.prepare('SELECT finished_at FROM podcast_progress').get().finished_at);
});

test('ambiguous enclosures cannot steal another episode’s download or favorite', async () => {
  const { Db } = databaseHarness();
  const old = { id: 'show/old', channelId: 'show', title: 'old', url: 'https://audio.test/one.mp3' };
  await Db.replaceEpisodes('a', 'show', [old]);
  await Db.saveDownload('a', old, 'file:///old.mp3', 95);
  await Db.toggleFavorite('a', old.id, 'episode', 'show');
  await Db.replaceEpisodes('a', 'show', ['show/b', 'show/c'].map((id) => ({ ...old, id })));
  assert.equal((await Db.listAllEpisodes('a', 'show')).length, 3);
  assert.deepEqual(plain(await Db.listDownloads('a')), { [old.id]: 'file:///old.mp3' });
  assert.deepEqual([...await Db.favoriteIds('a')], [old.id]);
});

test('batch refresh skips preview shows and does not age or mark subscriptions on a lost connection', async () => {
  const h = apiHarness(), scope = hash('one'), url = 'https://feed.test/added';
  h.setFeed(['one']);
  const subscribed = await h.Api.subscribe(url);
  await h.Api.refreshChannel('https://feed.test/preview');
  assert.deepEqual(plain(await h.Db.listFeeds(scope)), [url]);
  const before = await h.Db.getChannel(scope, subscribed.id);
  h.disconnect(true);
  await assert.rejects(h.Api.refreshChannel(url), (e: any) => e.code === 'offline');
  assert.deepEqual(plain(await h.Api.refreshAll()), { total: 1, failed: 0, stopped: true });
  const after = await h.Db.getChannel(scope, subscribed.id);
  assert.equal(after.error, undefined);
  assert.equal(after.refreshedAt, before.refreshedAt);
  h.disconnect(false);
  assert.deepEqual(plain(await h.Api.refreshAll()), { total: 1, failed: 0, stopped: false });
});

test('Home keeps the previous shelf while overdue RSS loads, shows newly published episodes without restart and respects auto-download', async () => {
  const h = apiHarness(), scope = hash('one');
  h.setFeed(['old']);
  const normal = await h.Api.subscribe('https://normal.test/rss'), auto = await h.Api.subscribe('https://auto.test/rss');
  await h.Api.setChannelAutoDownload(auto.id, true);
  for (const channel of [normal, auto]) await h.Db.saveChannel(scope, { ...channel, refreshedAt: 1 });
  h.setFeed(['newest', 'old']);
  h.invalidations.length = 0;
  let release!: () => void;
  h.waitBody(new Promise(resolve => { release = resolve; }));
  const work = h.Api.refreshStaleFavoriteShows(); await turn();
  assert.equal((await h.Api.listRecentEpisodes(1, 'one'))[0].episode.title, 'old');
  assert.equal(h.requests.length, 3, 'only one feed in flight');
  release(); await work;
  assert.equal(h.requests.length, 4);
  assert.ok(h.requests.slice(2).every(request => request.headers['if-none-match'] === 'test-etag'));
  assert.ok((await h.Api.listRecentEpisodes(2, 'one')).every((row: any) => row.episode.title === 'newest'));
  assert.ok(h.invalidations.includes('podcastRecentEpisodes') && h.invalidations.includes('podcastEpisodes')
    && h.invalidations.includes('podcastChannel'));
  assert.equal(h.downloaded.length, 1); assert.equal(h.downloaded[0].channel.id, auto.id);
  assert.equal(h.downloaded[0].episodes[0].title, 'newest');
  assert.equal((await h.Api.favoriteIds()).size, 0);
});

test('Home pull checks feeds after two minutes, skips immediate repetitions, and disconnected checks stay retryable', async () => {
  const h = apiHarness(), scope = hash('one');
  h.setFeed(['previous']);
  const show = await h.Api.subscribe('https://normal.test/rss');
  await h.Db.saveChannel(scope, { ...show, refreshedAt: Date.now() - 125_000 });
  await h.Api.refreshStaleFavoriteShows();
  assert.equal(h.requests.length, 1, 'not due for scheduled refresh');
  h.disconnect(true);
  await h.Api.refreshStaleFavoriteShows({ home: true, expectedProfile: 'one' });
  assert.equal(h.requests.length, 1, 'no connection skips HTTP entirely');
  h.disconnect(false); h.setFeed(['new', 'previous']);
  await h.Api.refreshStaleFavoriteShows({ home: true, expectedProfile: 'one' });
  await h.Api.refreshStaleFavoriteShows({ home: true, expectedProfile: 'one' });
  assert.equal(h.requests.length, 2);
  assert.equal((await h.Api.listRecentEpisodes(1, 'one'))[0].episode.title, 'new');
  assert.equal(h.downloaded.length, 0);
  h.invalidations.length = 0;
  await h.Db.saveChannel(scope, { ...await h.Db.getChannel(scope, show.id), refreshedAt: 1 });
  h.setStatus(304);
  await h.Api.refreshStaleFavoriteShows();
  assert.equal(h.requests.length, 3);
  assert.equal(h.invalidations.includes('podcastEpisodes'), false, '304 cannot refetch all opened pages');
});

test('automatic subscriptions take the oldest twelve, leave the rest due and never consider preview-only rows', async () => {
  const h = databaseHarness();
  for (let i = 15; i >= 0; i--) {
    await h.Db.saveChannel('one', { id: String(i), title: 'show', feedUrl: 'https://test.invalid/' + i, refreshedAt: i });
    if (i !== 0) await h.Db.addChannel('one', String(i));
  }
  const due = await h.Db.duePodcastFeeds('one', 14);
  assert.deepEqual(Array.from(due, (row: any) => row.id), Array.from({ length: 12 }, (_, i) => String(i + 1)));
  assert.equal((await h.Db.duePodcastFeeds('two', 14)).length, 0);
  for (const row of due) await h.Db.saveChannel('one', { ...await h.Db.getChannel('one', row.id), refreshedAt: 1000 });
  assert.deepEqual(Array.from(await h.Db.duePodcastFeeds('one', 14), (row: any) => row.id), ['13', '14']);
});

test('twelve malformed publishers do not monopolize the next pass or retry on Home pull; removed subscriptions stay skipped', async () => {
  const h = apiHarness(), scope = hash('one');
  h.setFeed(['old']);
  const shows = [];
  for (let i = 0; i < 14; i++) {
    const channel = await h.Api.subscribe(`https://feed${i}.test/rss`);
    shows.push(channel);
    await h.Db.saveChannel(scope, { ...channel, refreshedAt: i + 1 });
  }
  h.setXml('<rss><channel><title>Broken XML</title><item><guid>new</guid></item>');
  await h.Api.refreshStaleFavoriteShows();
  assert.equal(h.requests.length, 26);
  assert.equal((await h.Api.listRecentEpisodes()).length, 14, 'original rows survive broken replacements');
  const remaining = await h.Db.duePodcastFeeds(scope, Date.now() - 120_000);
  assert.deepEqual(Array.from(remaining, (row: any) => row.id), [shows[12].id, shows[13].id]);
  h.setXml('<rss><channel><title>Healthy feed</title><item><guid>fresh</guid><title>fresh</title>'
    + '<pubDate>Wed, 21 Jan 2026 12:00:00 GMT</pubDate><enclosure url="https://audio.test/fresh.mp3" type="audio/mpeg"/></item></channel></rss>');
  let resume!: () => void;
  h.waitBody(new Promise(resolve => { resume = resolve; }));
  const again = h.Api.refreshStaleFavoriteShows({ home: true, expectedProfile: 'one' });
  await turn();
  const raw = h.databases.get('/sandbox/podcasts/' + scope + '/');
  raw.prepare('DELETE FROM podcast_added WHERE channel_id=?').run(shows[13].id);
  resume(); await again;
  assert.equal(h.requests.length, 27, 'removed subscription is not touched while its catalog remains');
  assert.equal(h.requests.at(-1)?.url, shows[12].feedUrl);
  assert.equal((await h.Api.listRecentEpisodes(1))[0].episode.title, 'fresh');
  assert.equal((await h.Db.getChannel(scope, shows[13].id)).refreshedAt, 14);
  await h.Api.refreshStaleFavoriteShows({ home: true, expectedProfile: 'one' });
  assert.equal(h.requests.length, 27);
});
