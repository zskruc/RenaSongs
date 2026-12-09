import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';

// Run the actual repair worker with controlled filesystem, account and catalog.
const source = readFileSync(new URL('../src/store/downloads.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('downloads.ts', source, ts.ScriptTarget.Latest, true);
const functions = new Set([
  'worthRetrying', 'header', 'isErrorBody', 'fileSize', 'fetchReplacementArtwork',
  'removeDownloadCover', 'repairAlbumArtwork', 'repairOfflineArtwork',
]);
const variables = new Set(['artworkRepairRunning', 'artworkRepairEpoch', 'artworkRepairSequence']);
const selected = ast.statements.filter((node) =>
  ts.isFunctionDeclaration(node) && functions.has(node.name?.text ?? '')
  || ts.isVariableStatement(node) && node.declarationList.declarations.some((decl) => variables.has(decl.name.getText(ast))),
);
const code = ts.transpileModule(selected.map((node) => node.getText(ast)).join('\n'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const dir = 'file:///downloads/account/';
const albumArt = `${dir}covers/album.jpg`;
const trackArt = `${dir}covers/track.jpg`;
const audio = `${dir}files/song.flac`;

function harness({ trackMissing = false, failed = false, switchAccount = false, rejectCommit = false } = {}) {
  const owner = { username: 'original' };
  const auth = createStore(() => ({ auth: owner, offline: false }));
  const files = new Map([
    [albumArt, { size: 8, md5: 'existing-album' }],
    [audio, { size: 3000, md5: 'original-audio' }],
  ]);
  const album = { id: 'album', coverUri: albumArt, trackCovers: trackMissing ? { 'track-cover': trackArt } : undefined };
  const row = { id: 'song', coverArt: trackMissing ? trackArt : 'album', localUri: audio };
  const hits: string[] = [];
  const deletes: string[] = [];
  const albumWrites: { coverUri?: string; trackCovers?: Record<string, string>; songCovers: Map<string, string> }[] = [];
  const invalidations: string[] = [];
  const exports: Record<string, any> = {};
  runInNewContext(code, {
    exports,
    Date,
    RETRY_PAUSE_MS: 1,
    setTimeout,
    activeServerDir: () => dir,
    serverDir: () => dir,
    netTally: () => {},
    coverArtUrl: (_auth: unknown, id: string) => id,
    COVER: { card: 600 },
    onMobileData: async () => false,
    useAuthStore: auth,
    useDownloads: { getState: () => ({ files: { song: audio } }) },
    useLibraryMirror: { getState: () => ({
      albumDetail: async () => undefined,
      ownCoverSongs: async () => trackMissing ? [{ id: 'song', cover: 'track-cover', album: 'album' }] : [],
    }) },
    useSettings: { getState: () => ({ downloadWifiOnly: false }) },
    getAlbum: async () => ({ album: { id: 'album', coverArt: 'server-album-cover' }, songs: [] }),
    invalidate: () => invalidations.push(dir),
    replaceCover: () => {},
    locked: (fn: () => unknown) => fn(),
    Db: {
      allAlbums: async () => [album],
      allArtists: async () => [],
      albumSongs: async () => [row],
      applyAlbumArtwork: async (_dir: string, _before: unknown, art: typeof album, songCovers: Map<string, string>, current: () => boolean) => {
        assert.ok(current());
        if (rejectCommit) return false;
        albumWrites.push({ ...art, songCovers });
        return true;
      },
    },
    FileSystem: {
      makeDirectoryAsync: async () => {},
      readDirectoryAsync: async () => [],
      getInfoAsync: async (path: string) => ({ exists: files.has(path), isDirectory: false, ...files.get(path) }),
      downloadAsync: async (url: string, uri: string) => {
        hits.push(url);
        files.set(uri, { size: 54, md5: 'replacement-image' });
        if (switchAccount) {
          auth.setState({ auth: { username: 'other' } });
          auth.setState({ auth: owner });
        }
        return { status: 200, headers: { 'Content-Type': failed ? 'application/json' : 'image/jpeg' } };
      },
      moveAsync: async ({ from, to }: { from: string; to: string }) => {
        files.set(to, files.get(from)!);
        files.delete(from);
      },
      deleteAsync: async (path: string) => {
        deletes.push(path);
        files.delete(path);
      },
    },
  });
  return { run: (mode: 'missing' | 'refresh') => exports.repairOfflineArtwork(mode, () => {}),
    files, hits, deletes, albumWrites, invalidations };
}

test('missing artwork checks disk and repairs the track without refreshing the still-valid album image', async () => {
  const h = harness({ trackMissing: true });
  const result = await h.run('missing');
  assert.equal(result.updated, 1);
  assert.deepEqual(h.hits, ['track-cover']);
  assert.equal(h.albumWrites[0].coverUri, albumArt);
  const repaired = h.albumWrites[0].trackCovers!['track-cover'];
  assert.equal(h.albumWrites[0].songCovers.get('song'), repaired);
  assert.equal(h.files.get(repaired)?.md5, 'replacement-image');
  assert.equal(h.files.get(audio)?.md5, 'original-audio');
  assert.deepEqual(h.invalidations, [dir]);
});

test('a successful refresh switches the catalog URI before retiring the old album cover', async () => {
  const h = harness();
  const result = await h.run('refresh');
  assert.equal(result.updated, 1);
  assert.deepEqual(h.hits, ['server-album-cover']);
  const saved = h.albumWrites[0].coverUri!;
  assert.notEqual(saved, albumArt);
  assert.equal(h.files.get(saved)?.md5, 'replacement-image');
  assert.ok(h.deletes.includes(albumArt));
  assert.ok(!h.deletes.includes(audio));
});

test('an error payload or a lost catalog race leaves the working cover and downloaded audio intact', async () => {
  for (const h of [harness({ failed: true }), harness({ rejectCommit: true })]) {
    const result = await h.run('refresh');
    assert.equal(result.updated, 0);
    assert.equal(h.albumWrites.length, 0);
    assert.deepEqual([...h.files.keys()], [albumArt, audio]);
    assert.deepEqual(h.invalidations, []);
  }
});

test('switching profiles during the transfer drops the result even when the original profile returns', async () => {
  const h = harness({ switchAccount: true });
  const result = await h.run('refresh');
  assert.equal(result.stopped, true);
  assert.equal(h.albumWrites.length, 0);
  assert.deepEqual([...h.files.keys()], [albumArt, audio]);
});
