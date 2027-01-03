import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadLocks, hiddenCopy, isHiddenSong, ownedAudio, planCopies, toggleCopy } from '../src/lib/duplicateSelection';
import { hashKey } from '../src/lib/hashKey';
const songs = ['one', 'two', 'three'].map((id, i) => ({
  id, title: 'One', artist: 'Two', duration: 70, album: 'Example', dlBytes: 300 + i, localUri: 'file:///dir/files/' + hashKey(id) + '.mp3',
}));
const group = { title: 'One', artist: 'Two', id: 'g', songs };

test('keep checks can move to another copy, never leaving only a protected track', () => {
  const protectedIds = new Set(['one']);
  const plan = planCopies(group, 'quality', protectedIds);
  assert.deepEqual([...plan.kept].sort(), ['one', 'two']);
  assert.equal(toggleCopy(plan, 'two'), null);
  assert.equal(toggleCopy(plan, 'one'), null);
  assert.equal(toggleCopy(plan, 'unrelated'), null);
  const every = planCopies(group, 'quality', protectedIds, toggleCopy(plan, 'three')!);
  assert.equal(every.remove.length, 0);
  const switched = planCopies(group, 'quality', protectedIds, toggleCopy(every, 'two')!);
  assert.deepEqual(switched.remove, [songs[1]]);
  assert.equal(switched.bytes, 301);
  assert.equal(planCopies(group, 'size', new Set()).preferred, 'three');
  assert.equal(planCopies(group, 'size', new Set(songs.map(s => s.id))).remove.length, 0);
});

test('reapplying keep choices after one group finishes excludes retained copies from the next bulk action', () => {
  const initial = planCopies(group, 'quality', new Set());
  const override = toggleCopy(initial, 'two')!;
  const single = planCopies(group, 'quality', new Set(), override);
  assert.deepEqual(single.remove, [songs[2]]);
  const refreshed = { ...group, songs: [songs[1], songs[0]].map(s => ({ ...s })) };
  const next = planCopies(refreshed, 'quality', new Set(), override);
  assert.deepEqual(next.remove, []);
  assert.equal(next.bytes, 0);
});

test('hide never changes reused ids or persists audio locations', () => {
  const row = hiddenCopy(songs[0]), records = new Map([['one', row]]);
  assert.equal('localUri' in row, false);
  assert.equal(isHiddenSong(songs[0], records), true);
  assert.equal(isHiddenSong({...songs[0], duration:100}, records), false);
  assert.equal(isHiddenSong({...songs[0], album:'Different'}, records), false);
  assert.equal(isHiddenSong({...songs[0], title:'Live'}, records), false);
  assert.equal(isHiddenSong(songs[1], records), false);
});

test('only distinct managed audio paths for the right profile and ID qualify', () => {
  const dir = 'file:///dir/';
  const files = Object.fromEntries(songs.map(s => [s.id, s.localUri]));
  assert.deepEqual([...downloadLocks(songs, {...files, shared:files.three}, dir, ['two'])].sort(), ['three','two']);
  assert.equal(ownedAudio(dir, {...songs[0], localUri:files.one.replace('.mp3', '-123.mp3')}), true);
  assert.equal(ownedAudio(dir, {...songs[0], localUri:files.one.replace('.mp3', '.queue-123.mp3')}), false);
  assert.equal(ownedAudio(dir, {...songs[0], localUri:files.one.replace('.mp3', 'extra.mp3')}), false);
  assert.equal(ownedAudio('file:///other/', songs[0]), false);
  assert.equal(ownedAudio(dir, {...songs[0], localUri:files.two}), false);
  assert.equal(ownedAudio(dir, {...songs[0], cueStartSec:0}), false);
  assert.equal(ownedAudio(dir, {...songs[0], localUri:files.one + '/../outside'}), false);
});
