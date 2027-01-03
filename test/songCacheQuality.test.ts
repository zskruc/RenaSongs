import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { transcodeTarget } from '../src/lib/audioQuality';
import type { Song } from '../src/api/subsonic';

const source = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('player.ts', source, ts.ScriptTarget.Latest, true);
const selected = new Set(['effectiveMaxBitRate', 'effectiveStreamFormat', 'streamTargetFor', 'cacheUpcoming', 'cachedSourceFor']);
const extracted = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && selected.has(node.name!.text))
  .map((node) => node.getText(ast)).join('\n');
const code = ts.transpileModule(`${extracted}\nexports.cache = cacheUpcoming; exports.pick = cachedSourceFor;`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test('playback cache follows each network by default and an independent transcode never downgrades a live stream', () => {
  const song = { id: 'flac', title: 'Test', suffix: 'flac' };
  const settings = { songCache: true, songCacheBitRate: -1, songCacheFormat: 'aac', maxBitRateCellular: 128,
    streamFormatCellular: 'mp3', maxBitRate: 0, streamFormat: '', downloadBitRate: 320, downloadFormat: 'opus' };
  const network = { cellular: true };
  const api: Record<string, any> = {};
  const targets: unknown[] = [];
  runInNewContext(code, {
    exports: api, transcodeTarget, bootQuiet: false, nextIndex: () => null, remoteKind: () => false,
    useAuthStore: { getState: () => ({ auth: {}, offline: false }) },
    useSettings: { getState: () => settings }, useNetworkType: { getState: () => network },
    usePlayerStore: { getState: () => ({ queue: [song], index: 0 }) },
    useSongCache: { getState: () => ({
      entries: { flac: { uri: 'file:///cache', bitRate: 96 } },
      want: (songs: Song[], target: (s: Song) => unknown) => targets.push(target(songs[0])),
    }) },
  });
  api.cache();
  network.cellular = false;
  api.cache();
  settings.songCacheBitRate = 96;
  api.cache();
  settings.songCacheBitRate = 0;
  api.cache();
  assert.deepEqual(targets, [{ bitRate: 128, format: 'mp3' }, { bitRate: 0, format: '' },
    { bitRate: 96, format: 'aac' }, { bitRate: 0, format: '' }]);
  assert.equal(api.pick(song, false), undefined);
  assert.equal(api.pick(song, true), 'file:///cache');
  assert.equal(settings.downloadBitRate, 320);
  assert.equal(settings.downloadFormat, 'opus');
});
