import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carTabs, DEFAULT_CAR_HOME, normalizeCarItems, normalizeCarTabs } from '../src/lib/carLayout';

test('Android Auto defaults keep podcasts and preserve the original Home rows', () => {
  assert.deepEqual(carTabs(normalizeCarTabs(null)), ['home', 'recents', 'library', 'podcasts']);
  const enabled = normalizeCarItems(null, DEFAULT_CAR_HOME).filter((x) => x.enabled);
  assert.deepEqual(enabled.map((x) => x.key), ['shuffle', 'favorites', 'added', 'frequent']);
});

test('imported car preferences keep Home, enforce four tabs, remove duplicates and preserve custom ordering', () => {
  const tabs = normalizeCarTabs(['artists', 'albums', 'albums', 'other', 'podcasts', 'favorites', 'home'].map(
    (key) => ({ key, enabled: key !== 'home' })));
  assert.deepEqual(carTabs(tabs), ['artists', 'albums', 'podcasts', 'home']);
  assert.equal(tabs.filter((item) => item.enabled).length, 4);
  assert.deepEqual(normalizeCarTabs(tabs), tabs);
  assert.deepEqual(normalizeCarItems([{ key: 'artists', enabled: true }, { key: 'shuffle', enabled: false }], DEFAULT_CAR_HOME)
    .filter((item) => item.enabled).map((item) => item.key), ['artists', 'favorites', 'added', 'frequent']);
});
