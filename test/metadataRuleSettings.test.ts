import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_METADATA_SETTINGS, fieldPlan, RULE_FIELDS, validMetadataSettings } from '../src/lib/metadata/models';
import { validateMetadataArchive } from '../src/lib/metadata/archiveModels';

test('field policies round trip through a local backup and old settings stay valid', () => {
  const value = { ...DEFAULT_METADATA_SETTINGS, rules: {
    albumArtist: { mode: 'skip' }, artist: { mode: 'fillMissing', preferredSource: 'itunes' },
    cover: { mode: 'overwrite', preferredSource: 'custom_art' }, lyrics: { mode: 'inherit', preferredSource: 'amll' },
  } };
  assert.ok(validMetadataSettings(DEFAULT_METADATA_SETTINGS));
  assert.ok(validMetadataSettings(value));
  const entry = { source: 'device', kind: 'settings', id: 'main', value };
  assert.deepEqual(validateMetadataArchive({ version: 1, entries: [entry] }).entries[0], entry);
  assert.equal(RULE_FIELDS.length, 10);
  const { selected, overwrite } = fieldPlan(RULE_FIELDS, value.rules, false);
  assert.ok(!selected.includes('albumArtist') && selected.includes('artist'));
  assert.deepEqual(overwrite, ['cover']);
  assert.deepEqual(fieldPlan(RULE_FIELDS, value.rules, true, true).overwrite, []);
  assert.deepEqual(fieldPlan(['title','artist','albumArtist'], value.rules, true).overwrite, ['title']);
});

test('field rules reject unknown fields, unsafe source identifiers and extra keys', () => {
  for (const rules of [null, [], { title: null }, { bogus: { mode: 'skip' } }, { mediaKind: { mode: 'overwrite' } },
    { year: { mode: 'replaceAll' } }, { cover: { mode: 'inherit', preferredSource: 'https://example.invalid' } },
    { lyrics: { mode: 'inherit', cookie: 'private' } }]) {
    assert.equal(validMetadataSettings({ ...DEFAULT_METADATA_SETTINGS, rules }), false);
  }
});
