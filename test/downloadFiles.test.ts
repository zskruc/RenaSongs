import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptsRange, audioPart, finalAudioPath, inspectCheckpoint, musicFileOwned, reconcileMusicFiles } from '../src/lib/downloadFiles';

const dir = 'file:///test/downloads/A/';
const part = audioPart(dir, 'abc', '999', 'flac');
const name = part.slice((dir + 'files/').length);
function storage() {
  const files = new Map<string, number>();
  const contents = new Map<string, string>();
  const recent = new Set<string>();
  const fs = {
    getInfoAsync: async (uri: string) => uri === dir + 'files/' ? { exists: true, isDirectory: true }
      : files.has(uri) ? { exists: true, size: files.get(uri), modificationTime: recent.has(uri) ? Date.now() / 1000 : 1 }
      : { exists: false },
    readAsStringAsync: async (uri: string) => contents.get(uri) ?? '',
    readDirectoryAsync: async (base: string) => [...files.keys()].filter(uri => uri.startsWith(base)).map(uri => uri.slice(base.length)),
    deleteAsync: async (uri: string) => { files.delete(uri); },
  } as unknown as typeof import('expo-file-system/legacy');
  return { fs, files, contents, recent };
}

test('resume requires a private named partial and a small strong validator, tied to the exact response range', async () => {
  const { fs, files, contents } = storage(), marker = part + '.resume';
  const inspect = (filename = name, key = 'abc', ext = 'flac') => inspectCheckpoint(fs, dir, key, ext, filename);
  files.set(part, 39); files.set(marker, 12); contents.set(marker, '100\n"track-v1"');
  const checkpoint = await inspect();
  assert.deepEqual(checkpoint, { part, tag: '"track-v1"', total: 100, offset: 39 });
  assert.equal(acceptsRange(39, 'bytes 39-99/100', '"track-v1"', checkpoint), 100);
  assert.equal(acceptsRange(39, 'bytes 39-99/100', '"track-v2"', checkpoint), 0);
  for (const range of ['bytes 39-100/101', 'bytes 39-98/100', 'bytes 0-99/100', 'bytes 39-99/*', '']) {
    assert.equal(acceptsRange(39, range, '"track-v1"', checkpoint), 0);
  }
  assert.equal(await inspect('../' + name), undefined);
  assert.equal(await inspect(name, 'other'), undefined);
  assert.equal(await inspect(name, 'abc', 'mp3'), undefined);
  files.set(marker, 513);
  assert.equal(await inspect(), undefined);
  files.set(marker, 12);
  for (const content of ['100\nW/"v1"', '100\n"v1"\r\nX: test', '100', '39\n"v1"', '1\n"v1"', '9999999999999999\n"v1"']) {
    contents.set(marker, content);
    assert.equal(await inspect(), undefined);
  }
  assert.equal(musicFileOwned(dir, 'file:///test/downloads/B/files/abc.flac'), false);
  assert.equal(musicFileOwned(dir, dir + 'files/../abc.flac'), false);
});

test('inspection never deletes files, cleanup excludes live, recent, foreign and unindexed finished files', async () => {
  const { fs, files, recent } = storage();
  const live = audioPart(dir, 'def', '22', 'mp3');
  const protectedNames = new Set([live.slice((dir + 'files/').length)]);
  const indexed = finalAudioPath(part);
  const own = { a: indexed, b: dir + 'files/gone.flac' };
  const keep = [indexed, live, live + '.resume', live.replace('.mp3', '.lrc'), finalAudioPath(live),
    dir + 'files/free.mp3', dir + 'files/new.queue-23.mp3', dir + 'files/unknown.queue-x.mp3',
    'file:///test/downloads/B/files/abc.queue-999.flac'];
  for (const file of [...keep, part, part + '.resume']) files.set(file, 40);
  recent.add(dir + 'files/new.queue-23.mp3');
  for (const clean of [false, true]) {
    const report = await reconcileMusicFiles(fs, dir, own, { protectedNames, pendingDeletes: 2 }, () => true, clean);
    assert.deepEqual(report, { checked: 2, missing: 1, unindexed: 1, temporary: 2, temporaryBytes: 80, pendingDeletes: 2 });
    assert.equal(files.has(part), !clean);
    assert.equal(files.has(part + '.resume'), !clean);
    assert.ok(keep.every(path => files.has(path)));
  }
});

test('cleanup checks the profile again after awaiting a file stat', async () => {
  const { fs, files } = storage();
  files.set(part, 7);
  let onOwner = true;
  const check = { ...fs, getInfoAsync: async (uri: string) => {
    const info = await fs.getInfoAsync(uri);
    if (uri === part) onOwner = false;
    return info;
  } };
  await assert.rejects(reconcileMusicFiles(check, dir, {}, { protectedNames: new Set(), pendingDeletes: 0 },
    () => onOwner, true), /interrupted/);
  assert.equal(files.get(part), 7);
});
