import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Song } from '../src/api/subsonic';
import * as display from '../src/lib/localMetadata';
import * as customizations from '../src/lib/localCustomizationModels';
import * as models from '../src/lib/metadata/models';

type Metadata = customizations.LocalSongMetadata;
const raw: Song = { id: 'song', title: 'Catalogue name', artist: 'Catalogue artist', albumId: 'album', localUri: 'file:///owned.flac' };
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

function harness(initial?: Metadata) {
  let record = initial;
  let uri: string | undefined = raw.localUri;
  const reads: string[] = [], artworks: string[] = [];
  const op = { current: () => true, scope: { profile: 'profile', source: 'source' } };
  let readTags = async () => ({ title: 'Embedded name', artist: 'Embedded artist', track: 3, discNumber: 2, genre: 'Jazz', coverBase64: 'Z2lm' });
  const imports: Record<string, unknown> = {
    '@/api/data': { getSong: async () => raw },
    '@/lib/localLibrary': { readTags: async (target: string) => { reads.push(target); return readTags(); } },
    '@/lib/ownedAudio': { ownedAudioUri: () => uri },
    '@/lib/localMetadata': display,
    '@/lib/localCustomizationModels': customizations,
    '@/lib/localCustomizations': {
      readLocalCustomization: async () => record,
      writeLocalCustomization: async (_scope: unknown, _kind: string, id: string, value: Metadata,
        current: () => boolean, options: { expected: Metadata | undefined; notify?: boolean }) => {
        assert.ok(current());
        assert.equal(id, raw.id);
        assert.equal(options.expected, record);
        assert.equal(customizations.validCustomizationValue('song-metadata', value), true);
        record = value;
      },
    },
    './artwork': { saveEmbeddedMetadataArtwork: async (_base64: string, kind: string, id: string) => {
      artworks.push(`${kind}:${id}`);
      return true;
    } },
    './models': models,
  };
  const api: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/metadata/embedded.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: api, require(name: string) { assert.ok(name in imports, name); return imports[name]; } });
  return { api, op, reads, artworks, record: () => record, setUri: (value: string | undefined) => { uri = value; },
    setReader: (value: typeof readTags) => { readTags = value; } };
}

test('embedded refresh updates the separate layer while preserving edits, raw IDs and album-cover reuse', async () => {
  const manual = { version: 1 as const, original: {}, patch: { title: 'My title' } };
  const h = harness(manual), covers = new Set<string>();
  const fields = ['title', 'artist', 'discNumber', 'genres', 'cover'];
  let published = 0;
  const refresh = () => h.api.refreshEmbeddedMetadata(raw, fields, h.op, covers, () => { published++; });
  assert.equal((await refresh()).status, 'done');
  const value = h.record()!;
  assert.deepEqual(plain(value.patch), manual.patch);
  assert.deepEqual(plain(value.embedded), {
    title: 'Embedded name', artist: 'Embedded artist', discNumber: 2, genres: [{ name: 'Jazz' }], genre: 'Jazz',
  });
  const song = display.applySongDisplay(raw, { [raw.id]: value }, []);
  assert.equal(song.title, 'My title');
  assert.equal(song.artist, 'Embedded artist');
  assert.equal(display.sourceSong(song), raw);
  assert.equal((await refresh()).status, 'skipped');
  assert.deepEqual(h.artworks, ['album:album']);
  assert.equal(published, 1);
});

test('embedded refresh checks ownership after the read and never applies tags from the replaced audio', async () => {
  const h = harness();
  h.setReader(async () => {
    h.setUri('file:///replacement.flac');
    return { title: 'Wrong file', artist: 'Embedded artist', track: 1, discNumber: 1, genre: '', coverBase64: '' };
  });
  await assert.rejects(h.api.refreshEmbeddedMetadata(raw, ['title'], h.op, new Set(), () => {}), /Local metadata changed/);
  assert.equal(h.record(), undefined);
  assert.deepEqual(h.artworks, []);
});

test('embedded refresh keeps CUE sheet track identity and layers only file-level data', async () => {
  const h = harness();
  const song = { ...raw, cueSourceId: 'disc-image', title: 'Second movement', artist: 'Track performer', track: 2 };
  await h.api.refreshEmbeddedMetadata(song, ['title', 'artist', 'track', 'discNumber'], h.op, new Set(), () => {});
  assert.deepEqual(plain(h.record()?.embedded), { discNumber: 2 });
  const shown = display.applySongDisplay(song, { [song.id]: h.record()! }, []);
  assert.equal(shown.title, 'Second movement');
  assert.equal(shown.artist, 'Track performer');
  assert.equal(shown.track, 2);
});
