import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Song } from '../src/api/subsonic';
import * as duplicateSongs from '../src/lib/duplicateSongs';
import type { LocalTagFile } from '../modules/listening-tools';

const program = ts.transpileModule(readFileSync(new URL('../src/lib/duplicateLocalInfo.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function load(openLocalTagFile: (uri: string) => Promise<LocalTagFile | null>) {
  const exports = {} as typeof import('../src/lib/duplicateLocalInfo');
  runInNewContext(program, {
    exports, setTimeout,
    require: (name: string) => {
      if (name === '../../modules/listening-tools') return { openLocalTagFile };
      if (name === './duplicateSongs') return duplicateSongs;
      throw new Error('Unexpected dependency ' + name);
    },
  });
  return exports.enrichDuplicateCopies;
}

function track(file: string): Song {
  return { id: 'local:' + file, localUri: 'file:///Music/' + file, title: 'Example', duration: 40 };
}
function tagFile(data: Buffer, size = data.length): LocalTagFile {
  return { size, read: async (position, length) => data.subarray(position, position + length), close: async () => {} };
}
const current = () => true;

test('reads STREAMINFO and skips a large ID3 artwork tag to rank a local FLAC against MP3 without mutating the catalogue', async () => {
  const a = track('a.mp3'), b = { ...track('b'), localUri: 'content://com.android.externalstorage.documents/tree/a/document/a%2Fb%2EFLAC' };
  const mp3 = Buffer.alloc(400064);
  mp3.set([73,68,51,4,0,0,0,24,52,118]); // 399990-byte body plus 10-byte header
  mp3.set([255,251,144,192], 400000);
  const flac = Buffer.alloc(42);
  flac.write('fLaC');
  flac.writeUInt32BE(34, 4);
  flac.writeUInt32BE(48000 * 4096 + 512 + 23 * 16, 18);
  const offsets: number[] = [];
  const enrich = load(async uri => {
    if (uri === b.localUri) return tagFile(flac, 3750000);
    return { ...tagFile(mp3), read: async (i, n) => { offsets.push(i); assert.ok(n <= 256); return mp3.subarray(i, i+n); } };
  });
  const result = await enrich([a, b], current);
  assert.deepEqual(offsets, [0, 400000]);
  assert.deepEqual(result[0].id, a.id);
  assert.equal(result[0].bitRate, 128);
  assert.equal(result[0].samplingRate, 44100);
  assert.equal(result[1].suffix, 'flac');
  assert.equal(result[1].bitDepth, 24);
  assert.equal(result[1].samplingRate, 48000);
  assert.equal(result[1].channelCount, 2);
  assert.equal(result[1].bitRate, 750);
  assert.equal(duplicateSongs.duplicateSongBytes(result[1]), 3750000);
  assert.equal(duplicateSongs.rankDuplicateSongs(result, 'quality')[0].id, b.id);
  assert.equal(b.suffix, undefined);
  assert.equal(a.bitRate, undefined);
});

test('Xing uses average audio kbps excluding leading tags, while explicit PCM reports bit depth', async () => {
  const mp3 = Buffer.alloc(244);
  mp3.set([73,68,51,4,0,0,0,0,1,42]);
  mp3.set([255,251,144,0], 180);
  mp3.write('Xing', 216);
  const wave = Buffer.alloc(44);
  wave.write('RIFF'); wave.write('WAVEfmt ', 8);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(2, 22);
  wave.writeUInt32LE(96000, 24); wave.writeUInt16LE(24, 34);
  const enrich = load(async uri => uri.endsWith('wav') ? tagFile(wave) : tagFile(mp3, 1200180));
  const [a, b] = await enrich([track('vbr.mp3'), track('sample.wav')], current);
  assert.equal(a.bitRate, 240);
  assert.equal(b.bitDepth, 24);
  assert.equal(b.samplingRate, 96000);
});

test('ALAC and AAC in an m4a container are distinguished without reading the mdat payload', async () => {
  const chunks: number[] = [];
  const enrich = load(async uri => {
    const bytes = Buffer.alloc(128);
    for (const [n, id] of ['trak', 'mdia', 'minf', 'stbl', 'stsd'].entries()) {
      bytes.writeUInt32BE(128 - 8*n, n*8);
      bytes.write(id, n*8+4);
    }
    bytes.writeUInt32BE(72, 48); bytes.write(uri.endsWith('a.m4a') ? 'alac' : 'mp4a', 52);
    bytes.writeUInt16BE(2, 72); bytes.writeUInt16BE(16, 74); bytes.writeUInt16BE(44100, 80);
    bytes.writeUInt32BE(36, 84); bytes.write('alac', 88); bytes[101] = 24; bytes[105] = 2; bytes.writeUInt32BE(96000, 116);
    const box = (size: number, kind: string) => { const b = Buffer.alloc(16); b.writeUInt32BE(size); b.write(kind, 4); return b; };
    return { ...tagFile(bytes, 6000152), read: async (offset, n) => {
      chunks.push(offset);
      if (offset === 0) return box(16,'ftyp');
      if (offset === 16) return box(6000000,'mdat');
      if (offset === 6000016) return box(136,'moov');
      assert.equal(n, 128);
      return bytes;
    }};
  });
  const [alac, aac] = await enrich([track('a.m4a'), track('b.m4a')], current);
  assert.deepEqual([...new Set(chunks)], [0,16,6000016,6000024]);
  assert.equal(alac.bitDepth, 24);
  assert.equal(alac.samplingRate, 96000);
  assert.equal(aac.samplingRate, 44100);
  assert.equal(aac.bitDepth, undefined);
});

test('no network, third-party providers, virtual CUE tracks, transcodes or server placeholders are opened', async () => {
  const base = track('a.mp3');
  let calls = 0;
  const songs = ['https://example.org/a', 'content://cloud.provider/tree/b', 'file://host/a'].map(localUri => ({ ...base, localUri }));
  const enrich = load(async () => { calls++; return null; });
  const input = [...songs, { ...base, cueStartSec: 0 }, { ...base, dlBitRate: 96 }, { ...base, id: 'server' }];
  const out = await enrich(input, current);
  assert.equal(calls, 0);
  input.forEach((song, index) => assert.equal(song, out[index]));
});

test('permission failures, malformed bytes and concurrent cancellation always close descriptors and leave no partial result', async () => {
  let opened = 0, closed = 0, live = true;
  const enrich = load(async uri => {
    if (uri.endsWith('forbidden.mp3')) throw new Error('denied');
    const file = tagFile(Buffer.alloc(1), 2323);
    return { ...file, read: async () => {
      if (uri.endsWith('bad.mp3')) throw new Error('seek failed');
      return Buffer.alloc(1);
    }, close: async () => { closed++; } };
  });
  const output = await enrich(['bad.mp3','forbidden.mp3','short.wav'].map(track), current);
  assert.equal(closed, 2);
  assert.equal(duplicateSongs.duplicateSongBytes(output[0]), 2323);
  assert.equal(duplicateSongs.duplicateSongBytes(output[1]), 0);
  assert.equal(output[2].bitDepth, undefined);
  closed = 0;
  const stop = load(async () => {
    opened++;
    return { ...tagFile(Buffer.alloc(1)), read: async () => { live = false; return Buffer.alloc(0); }, close: async () => { closed++; } };
  });
  await assert.rejects(stop(Array.from({length: 500}, (_,i) => track(i+'.flac')), () => live), /cancelled/i);
  assert.ok(opened > 0 && opened <= 4);
  assert.equal(closed, opened);
});
