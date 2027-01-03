import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHeroCards, updateHeroCards } from '../src/lib/homeHero';
import { activeHomeLayout, createHomeLayout, currentHomeLayouts, defaultDiscoveryPreferences, DiscoveryRepository,
  homeGroupPlaylists, homeLayoutSections, parseDiscoveryPreferences, resolvedSearchFilter, selectHomeLayout, updateHomeLayout } from '../src/lib/discoveryPreferences';
function harness() {
  let profile = 'A', epoch = 0;
  const disk = new Map<string, string>(), writes: string[] = [];
  const repository = new DiscoveryRepository({ current: () => profile, owner: () => { const at = epoch; return () => at === epoch; }, read: async (key) => disk.get(key) ?? null,
    write: async (key, value) => { writes.push(key); disk.set(key, value); }, remove: async (key) => { disk.delete(key); } });
  return { repository, disk, writes, switch(value: string) { profile = value; epoch++; } };
}
test('profile presentation, local stations and many-to-many tags survive persistence without changing subscriptions', async () => {
  const h = harness(); await h.repository.load();
  const data = defaultDiscoveryPreferences();
  data.search.sections.reverse(); data.search.sections.find((row) => row.key === 'lyrics')!.enabled = false;
  data.shelves.randomAlbums = { layout: 'rows', size: 'small', limit: 8 };
  data.stations = [{ id: 'localradio:one', name: 'Local', streamUrl: 'https://stream.test/live' }];
  data.folders = [{ id: 'folder:one', name: 'Morning' }]; data.tags = ['news', 'language'];
  data.assignments['radio:localradio:one'] = { folder: 'folder:one', tags: ['news', 'language'] };
  await h.repository.change('A', () => data);
  const backup = await h.repository.exportProfile('A'); assert.deepEqual(backup, parseDiscoveryPreferences(data));
  h.switch('B'); await h.repository.load(); assert.equal(h.repository.getSnapshot().data.stations.length, 0);
  assert.equal(await h.repository.change('A', () => data), false);
  await h.repository.importProfile('B', backup); assert.equal(h.repository.getSnapshot().data.stations[0].name, 'Local');
  await h.repository.clearProfile('B'); assert.equal(h.disk.has('B'), false); assert.ok(h.disk.has('A'));
});
test('a failed read never becomes an empty save and a delayed A → B → A read cannot publish', async () => {
  let epoch = 0, resolve!: (value: string) => void, writes = 0;
  const repository = new DiscoveryRepository({ current: () => 'A', owner: () => { const token = epoch; return () => token === epoch; },
    read: () => new Promise((done) => { resolve = done; }), write: async () => { writes++; }, remove: async () => {} });
  const load = repository.load(); await Promise.resolve(); epoch += 2; resolve(JSON.stringify(defaultDiscoveryPreferences())); await load;
  assert.equal(repository.getSnapshot().loaded, false); assert.equal(await repository.change('A', defaultDiscoveryPreferences), false); assert.equal(writes, 0);
  const failed = new DiscoveryRepository({ current: () => 'A', owner: () => () => true, read: async () => { throw new Error('Keystore'); }, write: async () => { writes++; }, remove: async () => {} });
  await failed.load(); assert.equal(failed.getSnapshot().error, true); assert.equal(await failed.change('A', defaultDiscoveryPreferences), false); assert.equal(writes, 0);
});
test('parser rejects credential URLs, duplicate identities and orphan assignments; at least one result section stays visible', () => {
  const source = defaultDiscoveryPreferences(); source.search.sections.forEach((row) => { row.enabled = false; });
  source.stations = [{ id: 'localradio:one', name: 'secret', streamUrl: 'https://user:pass@host.test/live' }];
  source.assignments['podcast:show'] = { folder: 'gone', tags: ['gone'] };
  const result = parseDiscoveryPreferences(source); assert.equal(result.stations.length, 0); assert.equal(result.search.sections.filter((row) => row.enabled).length, 1);
  assert.deepEqual(result.assignments['podcast:show'], { folder: undefined, tags: [] });
});
test('reentrant changes reserve disk writes before notification and deletion cannot resurrect queued data', async () => {
  const h = harness(); await h.repository.load(); let nested = false;
  const off = h.repository.subscribe(() => { if (!nested) { nested = true; void h.repository.change('A', (data) => ({ ...data, tags: ['later'] })); } });
  await h.repository.change('A', (data) => ({ ...data, tags: ['older'] })); await h.repository.exportProfile('A'); off();
  assert.deepEqual(JSON.parse(h.disk.get('A')!).tags, ['later']);
  await h.repository.clearProfile('A'); assert.equal(h.disk.has('A'), false);
});

test('hiding the selected search category safely returns to All while keeping saved order and the remaining categories', () => {
  const data = defaultDiscoveryPreferences(); data.search.sections.reverse();
  assert.equal(resolvedSearchFilter(data.search, 'albums'), 'albums');
  data.search.sections.find((row) => row.key === 'albums')!.enabled = false;
  assert.equal(resolvedSearchFilter(data.search, 'albums'), 'all');
  assert.equal(resolvedSearchFilter(data.search, 'songs'), 'songs');
  assert.equal(resolvedSearchFilter(data.search, 'all'), 'all');
  assert.deepEqual(parseDiscoveryPreferences(data).search.sections.map((row) => row.key), ['radio', 'playlists', 'songs', 'albums', 'artists', 'lyrics']);
});

test('named Home layouts preserve independent legacy sections, card settings, group order, and profile isolation', async () => {
  const h = harness();
  await h.repository.load();
  const legacy = [{ key: 'randomArtists' as const, enabled: false }, { key: 'playlists' as const, enabled: true }];
  const first = defaultDiscoveryPreferences();
  first.shelves.randomArtists = { layout: 'grid', size: 'small', limit: 6, rows: 2 };
  const original = currentHomeLayouts(first, legacy);
  assert.deepEqual(homeLayoutSections(activeHomeLayout(original), legacy), [...legacy, { key: 'mostPlayedArtists', enabled: true },
    { key: 'listeningStats', enabled: false }, { key: 'listeningNow', enabled: false }]);
  const duplicate = createHomeLayout(original, 'layout-morning', ' Morning ');
  const changed = updateHomeLayout(duplicate, (layout) => ({
    ...layout,
    artistCards: 'portraits',
    showAllPlaylists: false,
    shelves: { ...layout.shelves, randomArtists: { layout: 'cards', size: 'large', limit: 12 } },
    playlistGroups: [{ id: 'group-one', name: 'Morning', playlistIds: ['p3', 'missing', 'p1'] },
      { id: 'group-two', name: 'Favourites', playlistIds: ['p2'] }],
  }));
  await h.repository.change('A', () => ({ ...first, homeLayouts: changed }));
  const backup = await h.repository.exportProfile('A');
  assert.equal(backup.homeLayouts?.activeId, 'layout-morning');
  const selected = activeHomeLayout(backup.homeLayouts!);
  assert.equal(selected.name, 'Morning');
  assert.equal(selected.artistCards, 'portraits');
  assert.equal(selected.showAllPlaylists, false);
  assert.deepEqual(homeGroupPlaylists([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], selected.playlistGroups[0]!.playlistIds), [{ id: 'p3' }, { id: 'p1' }]);
  assert.deepEqual(selected.playlistGroups[0]!.playlistIds, ['p3', 'missing', 'p1']);
  const restored = activeHomeLayout(selectHomeLayout(backup.homeLayouts!, 'original'));
  assert.deepEqual(restored.shelves, first.shelves);
  assert.equal(restored.artistCards, 'circles');
  assert.deepEqual(restored.playlistGroups, []);
  h.switch('B'); await h.repository.load();
  assert.equal(h.repository.getSnapshot().data.homeLayouts, undefined);
});

test('a malformed Home layout and invalid group entries do not erase another readable layout', () => {
  const legacy = [{ key: 'playlists' as const, enabled: true }];
  const data = defaultDiscoveryPreferences();
  const layouts = createHomeLayout(currentHomeLayouts(data, legacy), 'layout-evening', 'Evening');
  const broken = parseDiscoveryPreferences({ ...data, homeLayouts: { activeId: 'damaged',
    items: [{ id: 'damaged', name: 'Unreadable', sections: 123 }, ...layouts.items,
      { ...layouts.items[1], playlistGroups: 123 }] } });
  assert.deepEqual(broken.homeLayouts?.items.map((item) => item.id), ['original', 'layout-evening']);
  assert.equal(broken.homeLayouts?.activeId, 'original');
});

test('individual Home card preferences survive a profile round-trip and are independent of layout copies', async () => {
  const h = harness();
  await h.repository.load();
  const original = currentHomeLayouts(defaultDiscoveryPreferences(), []);
  const first = updateHomeLayout(original, layout => ({ ...layout, heroVisible: true, heroStyle: 'medium',
    heroCards: updateHeroCards(undefined, '/album/river', { backdrop: 'flow' }) }));
  const copy = updateHomeLayout(createHomeLayout(first, 'second', 'Second'), layout => ({
    ...layout, heroCards: updateHeroCards(layout.heroCards, '/album/river', { backdrop: 'automatic', hideTitle: true }),
  }));
  await h.repository.change('A', data => ({ ...data, homeLayouts: copy }));
  const saved = (await h.repository.exportProfile('A')).homeLayouts!;
  assert.deepEqual(saved.items[0].heroCards, { '/album/river': { backdrop: 'flow' } });
  assert.deepEqual(activeHomeLayout(saved).heroCards, { '/album/river': { backdrop: 'automatic', hideTitle: true } });
  h.switch('B'); await h.repository.load();
  assert.equal(h.repository.getSnapshot().data.homeLayouts, undefined);
  h.switch('A'); await h.repository.load();
  assert.deepEqual(h.repository.getSnapshot().data.homeLayouts, saved);
  assert.deepEqual(parseHeroCards({ '/album/river': { backdrop: 'unknown', hideTitle: true, cover: 'secret' },
    '/playlist/one': { backdrop: 'glow', hideTitle: 'yes' }, '/favorites': {}, '/album/b?auth=token': { hideTitle: true },
    'https://host/cover': { backdrop: 'flow' }, constructor: { hideTitle: true } }),
  { '/album/river': { hideTitle: true }, '/playlist/one': { backdrop: 'glow' } });
});
