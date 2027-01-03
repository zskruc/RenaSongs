import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG_LIMIT, inspectSourceConfig, publicSourceText, sourceSettingsAfterImport, sourceSettingsAfterRemoval } from '../src/components/metadata/scraperSourceConfig';
import { DEFAULT_METADATA_SETTINGS, type MetadataSettings } from '../src/lib/metadata/models';
import { validateScraperProfile } from '../src/lib/metadata/config';

const source = { id: 'new', name: 'Artist', version: 1, capabilities: ['metadata'],
  search: { url: 'https://example.test/search', params: { q: '{{title}}' }, fields: { title: 'name' } } };

test('source preview validates every entry, IDs, size and local secret URLs before writing any configuration', () => {
  for (const entry of [{ ...source, id: undefined }, { ...source, id: 'itunes' }, source, { ...source, id: 'secret', secrets: { key: 123 } },
    { ...source, id: 'url', secrets: { lyricsFetchUrl: 'file:///tmp/test' } }, { ...source, id: 'auth', search: { url: 'https://user:pass@example.test' } }]) {
    assert.throws(() => inspectSourceConfig(JSON.stringify([source, entry])));
  }
  assert.throws(() => inspectSourceConfig('[]'), /between 1 and 20/);
  assert.throws(() => inspectSourceConfig(JSON.stringify(Array(21).fill(source))), /between 1 and 20/);
  assert.throws(() => inspectSourceConfig(JSON.stringify(source), 'other'), /original source ID/);
  assert.throws(() => inspectSourceConfig(JSON.stringify({ ...source, extra: '歌'.repeat(CONFIG_LIMIT / 2) })), /too large/);
  assert.throws(() => inspectSourceConfig('{"token":"not-for-logging"'), { message: 'Could not read the JSON configuration' });
});

test('sharing and editing use a reimportable public document without header values, cookies, local secrets or private URLs', () => {
  const imported = { ...source, cookie: 'private-cookie', headers: { Authorization: 'private-token', Accept: 'application/json' },
    secrets: { lyricsFetchUrl: 'https://private.example.test/lyrics', apiKey: 'private-value' },
    search: { ...source.search, headers: { 'X-Key': 'private-header' }, script: 'return response;' } };
  const [review] = inspectSourceConfig(JSON.stringify(imported));
  assert.equal(review.privateValues, true);
  assert.equal(review.scripts, true);
  assert.deepEqual(review.summary.domains, ['example.test', 'private.example.test']);
  const text = publicSourceText(review.profile);
  assert.doesNotMatch(text, /private|Authorization|Cookie|X-Key|secrets/);
  assert.match(text, /application\/json/);
  assert.equal(inspectSourceConfig(text)[0].privateValues, false);
  assert.equal(review.profile.search?.headers?.Authorization, 'private-token');
});

test('a replacement preserves priority, disabled state and field preferences, and rejects exceeding capacity up front', () => {
  const initial: MetadataSettings = { ...DEFAULT_METADATA_SETTINGS, order: ['new', 'itunes'], enabled: ['itunes'],
    rules: { title: { mode: 'skip', preferredSource: 'new' }, year: { mode: 'overwrite', preferredSource: 'itunes' } } };
  const changes = inspectSourceConfig(JSON.stringify([source, { ...source, id: 'off', enabled: false }, { ...source, id: 'on' }]));
  const next = sourceSettingsAfterImport(initial, [validateScraperProfile(source)], changes);
  assert.deepEqual(next.order, ['new', 'itunes', 'off', 'on']);
  assert.deepEqual(next.enabled, ['itunes', 'on']);
  assert.deepEqual(next.rules, initial.rules);
  const after = sourceSettingsAfterRemoval(next, 'new');
  assert.deepEqual(after.order, ['itunes', 'off', 'on']);
  assert.deepEqual(after.rules?.title, { mode: 'skip' });
  assert.deepEqual(after.rules?.year, initial.rules?.year);
  assert.equal(initial.rules?.title?.preferredSource, 'new');
  assert.throws(() => sourceSettingsAfterImport({ ...initial, order: Array.from({ length: 100 }, (_, n) => String(n)) }, [], changes), /Too many/);
});
