import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, it } from 'node:test';

const requests: URL[] = [];
let reply: unknown;
Object.assign(globalThis, { __DEV__: false, __resonusApiKeyFetch: async (url: string) => {
  requests.push(new URL(url));
  return Response.json(reply);
} });

const mocks: Record<string, string> = {
  'expo-crypto': '',
  'expo/fetch': 'export const fetch = globalThis.__resonusApiKeyFetch;',
  '@/i18n': 'export const tg = (message) => message;',
  '@/lib/perfLog': 'export const netTally = () => {}; export const timed = (_key, fn) => fn();',
};
const hook = registerHooks({
  resolve(specifier, context, next) {
    const stub = mocks[specifier];
    if (stub !== undefined) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const { makeApiKeyAuth, downloadUrl, coverArtUrl, streamUrl } = await import('@/api/subsonic');
hook.deregister();

beforeEach(() => {
  requests.length = 0;
  reply = { 'subsonic-response': { status: 'ok', tokenInfo: { username: 'current account' } } };
});

it('identifies the account and authorizes metadata, media and covers with a key only', async () => {
  const auth = await makeApiKeyAuth('media.example.test/music/', ' sample+key & parts ', 'navidrome');
  assert.equal(auth.username, 'current account');
  assert.equal(auth.serverUrl, 'https://media.example.test/music');
  assert.equal(requests[0].pathname, '/music/rest/tokenInfo.view');
  const cover = coverArtUrl(auth, '1');
  assert.ok(cover);
  const urls = [requests[0], new URL(downloadUrl(auth, '1')), new URL(streamUrl(auth, '1')), new URL(cover)];
  for (const url of urls) {
    assert.equal(url.searchParams.get('apiKey'), 'sample+key & parts');
    for (const name of ['u', 'p', 't', 's']) assert.equal(url.searchParams.has(name), false);
  }
  assert.equal(auth.ndPassword, undefined);
});

it('rejects an empty identity and hides a response that echoes the credential', async () => {
  reply = { 'subsonic-response': { status: 'ok', tokenInfo: { username: ' ' } } };
  await assert.rejects(makeApiKeyAuth('https://media.example.test', 'mock-secret'), /did not return an account/);
  reply = { 'subsonic-response': { status: 'failed', error: { code: 44, message: 'mock-secret rejected' } } };
  await assert.rejects(makeApiKeyAuth('https://media.example.test', 'mock-secret'), (error: Error) =>
    error.message === 'Invalid API key' && !error.message.includes('mock-secret'));
});

it('does not contact a server when the address contains inline credentials or a query', async () => {
  for (const url of ['https://other:password@media.example.test', 'https://media.example.test/?a=1']) {
    await assert.rejects(makeApiKeyAuth(url, 'mock-secret'), /Invalid server address/);
  }
  assert.equal(requests.length, 0);
});

it('continues to build the same token and plain-auth URLs for existing accounts', () => {
  const saved = { serverUrl: 'https://media.example.test', username: 'saved account', salt: 'salt', token: 'token' };
  const tokenUrl = new URL(downloadUrl(saved, '1'));
  assert.equal(tokenUrl.searchParams.get('u'), saved.username);
  assert.equal(tokenUrl.searchParams.get('t'), 'token');
  assert.equal(tokenUrl.searchParams.get('s'), 'salt');
  assert.equal(tokenUrl.searchParams.has('apiKey'), false);
  const plainUrl = new URL(downloadUrl({ ...saved, password: 'pass' }, '1'));
  assert.equal(plainUrl.searchParams.get('p'), 'enc:70617373');
  assert.equal(plainUrl.searchParams.has('apiKey'), false);
});
