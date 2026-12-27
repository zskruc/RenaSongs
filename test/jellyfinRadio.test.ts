import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

class RequestError extends Error {
  readonly network: boolean;
  readonly code?: number;
  constructor(message: string, network: boolean, code?: number) {
    super(message);
    this.network = network;
    this.code = code;
  }
}

function harness() {
  const auth = { serverUrl: 'https://jellyfin.test/base', jfUserId: 'listener', jfToken: 'test token', serverType: 'jellyfin' };
  const calls: { url: URL; init: RequestInit }[] = [];
  const exports: Record<string, any> = {};
  let reply: (url: URL) => unknown;
  const imports: Record<string, unknown> = {
    'expo-constants': {},
    'expo-crypto': {},
    '@/i18n': { tg: (key: string) => key },
    '@/lib/lyricWords': {},
    './subsonic': { CLIENT_NAME: 'RenaSongs', SubsonicRequestError: RequestError },
    'expo/fetch': { fetch: async (raw: string, init: RequestInit) => {
      const url = new URL(raw);
      calls.push({ url, init });
      const value = reply(url);
      const status = typeof value === 'number' ? value : 200;
      return { status, ok: status === 200, text: async () => JSON.stringify(value) };
    } },
    './deadline': { untilAborted: () => new Promise(() => {}) },
    './netGate': { assertCanRequest: () => {} },
    '@/lib/perfLog': { netTally: () => {} },
  };
  const source = readFileSync(new URL('../src/api/jellyfin.ts', import.meta.url), 'utf8');
  const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  runInNewContext(executable, { exports, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    require: (name: string) => imports[name] });
  return { auth, calls, api: exports, answer(next: typeof reply) { reply = next; } };
}

test('Jellyfin reads only radio channels, retaining a cached list on transport failure', async () => {
  const h = harness();
  h.answer(() => ({ Items: [
    { Id: 'station', Name: 'Station', ChannelType: 'Radio', ImageTags: { Primary: 'a' },
      MediaSources: [{ Path: '/not-a-url' }, { Path: 'https://audio.test/station' }] },
    { Id: 'tuner', Name: 'Via tuner' },
    { Id: 'tv', Name: 'TV', ChannelType: 'TV' },
  ] }));
  const rows = await h.api.getRadioStations(h.auth);
  assert.deepEqual(Array.from(rows, (item: any) => item.id), ['station', 'tuner']);
  assert.equal(rows[0].streamUrl, 'https://audio.test/station');
  assert.equal(rows[0].coverArt, 'station');
  assert.equal(rows[1].streamUrl, '');
  assert.equal(h.calls[0].url.searchParams.get('type'), 'Radio');
  h.answer(() => { throw new Error('Network lost'); });
  await assert.rejects(h.api.getRadioStations(h.auth), (error) => error instanceof RequestError && error.network);
  h.answer(() => 404);
  assert.equal((await h.api.getRadioStations(h.auth)).length, 0);
});

test('Jellyfin resolves a tuner once for playback and only adds its token to the server URL', async () => {
  const h = harness();
  h.answer(() => ({ MediaSources: [{ TranscodingUrl: '/audio/live?session=tuner' }] }));
  const internal = new URL(await h.api.resolveRadioStream(h.auth, 'show/id'));
  assert.equal(h.calls[0].init.method, 'POST');
  assert.equal(h.calls[0].url.pathname, '/base/Items/show%2Fid/PlaybackInfo');
  assert.equal(h.calls[0].url.searchParams.get('AutoOpenLiveStream'), 'true');
  assert.equal(internal.pathname, '/base/audio/live');
  assert.equal(internal.searchParams.get('ApiKey'), 'test token');
  h.answer(() => ({ MediaSources: [{ Path: 'https://audio.test/stream' }] }));
  assert.equal(await h.api.resolveRadioStream(h.auth, 'tuner'), 'https://audio.test/stream');
  h.answer(() => ({ MediaSources: [{ TranscodingUrl: '//elsewhere.test/stream' }] }));
  assert.equal(await h.api.resolveRadioStream(h.auth, 'tuner'), null);
});
