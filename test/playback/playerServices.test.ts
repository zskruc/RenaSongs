import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SubsonicAuth } from '@/api/backend';
import { parseStreamInfo } from '@/lib/playback/streamMetadata';
import { createTranscodeOffsetProbe } from '@/lib/playback/transcodeOffset';

const auth: SubsonicAuth = { serverUrl: 'https://example.invalid', username: 'test', token: '', salt: '' };

test('radio tags prefer an announced artist, split only the first separator, and clear stale titles', () => {
  assert.deepEqual(parseStreamInfo({ title: '  A - B  ', artist: '  C ' }), { title: 'A - B', artist: 'C' });
  assert.deepEqual(parseStreamInfo({ title: '  歌手 - 歌名 - Live ' }), { title: '歌名 - Live', artist: '歌手' });
  assert.deepEqual(parseStreamInfo({ title: ' Solo ' }), { title: 'Solo' });
  assert.equal(parseStreamInfo({ title: ' ', artist: 'A' }), null);
  assert.equal(parseStreamInfo({}), null);
});

test('load and seek share the same probe, including negative results', async () => {
  let calls = 0;
  const probe = createTranscodeOffsetProbe(() => auth, async () => { calls++; return false; });
  assert.deepEqual(await Promise.all([probe.ensure(), probe.ensure()]), [false, false]);
  assert.equal(probe.supported, false);
  assert.equal(await probe.ensure(), false);
  assert.equal(calls, 1);
});

test('missing credentials and transient failures can be retried', async () => {
  let current: SubsonicAuth | null = null;
  let calls = 0;
  const probe = createTranscodeOffsetProbe(() => current, async () => {
    if (++calls === 1) throw new Error('offline');
    return true;
  });
  assert.equal(await probe.ensure(), false);
  assert.equal(calls, 0);
  current = auth;
  assert.equal(await probe.ensure(), false);
  assert.equal(probe.supported, null);
  assert.equal(await probe.ensure(), true);
  assert.equal(probe.supported, true);
  assert.equal(calls, 2);
});

test('a late capability response cannot replace a new profile answer or clear its pending probe', async () => {
  const finishes: ((supported: boolean) => void)[] = [];
  let current = auth;
  const probe = createTranscodeOffsetProbe(() => current, () => new Promise(resolve => finishes.push(resolve)));
  const old = probe.ensure();
  probe.reset();
  current = { ...auth, username: 'new' };
  const next = probe.ensure();
  finishes[0](true);
  assert.equal(await old, true);
  assert.equal(probe.supported, null);
  const retry = probe.ensure();
  assert.equal(finishes.length, 2);
  finishes[1](false);
  assert.deepEqual(await Promise.all([next, retry]), [false, false]);
  assert.equal(probe.supported, false);
});
