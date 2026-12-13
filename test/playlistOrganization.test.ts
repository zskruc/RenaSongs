import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignedPlaylistGroup,
  changePlaylistOrganization,
  EMPTY_PLAYLIST_ORGANIZATION,
  hiddenPlaylistIds,
  matchPlaylistSearch,
  parsePlaylistOrganization,
} from '../src/lib/playlistOrganization';

test('hiding a group keeps membership and separate playlist visibility', () => {
  const group = { type: 'saveGroup', id: 'work', name: ' Work ', playlistId: 'one' } as const;
  let organization = changePlaylistOrganization(EMPTY_PLAYLIST_ORGANIZATION, group);
  organization = changePlaylistOrganization(organization, { type: 'hidePlaylist', playlistId: 'one', hidden: true });
  organization = changePlaylistOrganization(organization, { type: 'assign', playlistId: 'two', groupId: 'work' });
  organization = changePlaylistOrganization(organization, { type: 'hideGroup', id: 'work', hidden: true });
  assert.deepEqual([...hiddenPlaylistIds(organization)], ['one', 'two']);
  organization = parsePlaylistOrganization(JSON.stringify({ version: 1, ...organization }));
  assert.equal(organization.groups[0]?.name, 'Work');
  organization = changePlaylistOrganization(organization, { type: 'hideGroup', id: 'work', hidden: false });
  assert.deepEqual([...hiddenPlaylistIds(organization)], ['one']);
  assert.equal(assignedPlaylistGroup(organization, 'two'), 'work');
  organization = changePlaylistOrganization(organization, { type: 'removeGroup', id: 'work' });
  assert.equal(assignedPlaylistGroup(organization, 'two'), undefined);
  assert.deepEqual([...hiddenPlaylistIds(organization)], ['one']);
});

test('playlist organization retains explicit groups and guards names and special playlist ids', () => {
  const group = changePlaylistOrganization(EMPTY_PLAYLIST_ORGANIZATION, { type: 'saveGroup', id: 'g', name: 'Group' });
  assert.throws(() => changePlaylistOrganization(group, { type: 'saveGroup', id: 'g2', name: 'group' }));
  assert.equal(changePlaylistOrganization(group, { type: 'assign', playlistId: 'p', groupId: 'missing' }), group);
  assert.equal(assignedPlaylistGroup(group, 'toString'), undefined);
  const special = changePlaylistOrganization(group, { type: 'assign', playlistId: '__proto__', groupId: 'g' });
  assert.equal(assignedPlaylistGroup(parsePlaylistOrganization(JSON.stringify({ version: 1, ...special })), '__proto__'), 'g');
  assert.throws(() => parsePlaylistOrganization('{"version":2}'));
});

test('an offline-created playlist keeps its group and hidden status under its server ID', () => {
  let organization = changePlaylistOrganization(EMPTY_PLAYLIST_ORGANIZATION,
    { type: 'saveGroup', id: 'g', name: 'Work', playlistId: 'tmp_local' });
  organization = changePlaylistOrganization(organization, { type: 'hidePlaylist', playlistId: 'tmp_local', hidden: true });
  const move = { type: 'remapPlaylist', from: 'tmp_local', to: 'real' } as const;
  const moved = changePlaylistOrganization(organization, move);
  assert.equal(assignedPlaylistGroup(moved, 'real'), 'g');
  assert.equal(assignedPlaylistGroup(moved, 'tmp_local'), undefined);
  assert.deepEqual([...hiddenPlaylistIds(moved)], ['real']);
  assert.equal(changePlaylistOrganization(moved, move), moved);
});

test('search opens song matches at the best occurrence and keeps ordinary name matches', () => {
  const playlists = ['first', 'second', 'third', 'fourth'].map((id) => ({ id, name: id === 'second' ? 'Road Set' : id }));
  const songs = [{ id: 'one', title: 'Road' }, { id: 'two', title: 'Old Road' }];
  const cached = new Map([['first', ['two', 'one']], ['third', ['two']], ['fourth', ['other']]]);
  const checked = new Map([['third', []], ['fourth', ['two']]]);
  const matches = matchPlaylistSearch(playlists, 'Road', songs, cached, checked);
  assert.deepEqual(matches.map(({ playlist, song }) => [playlist.id, song?.id]),
    [['first', 'one'], ['second', undefined], ['fourth', 'two']]);
});
