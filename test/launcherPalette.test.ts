import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { applyManifest, writeIcons } = require('../plugins/withLauncherPalette.js');
const palette = require('../src/lib/launcherPalette.json');

test('launcher selection retains deep links, the music entry and a single default icon across prebuilds', () => {
  const filter = (name: string) => ({ category: [{ $: { 'android:name': 'android.intent.category.' + name } }] });
  const main = { $: { 'android:name': '.MainActivity' },
    'intent-filter': [filter('APP_MUSIC'), filter('BROWSABLE'), filter('LAUNCHER')] };
  const app = { activity: [main], 'activity-alias': [{ $: { 'android:name': '.Other' } }] };
  const manifest = { application: [app] };
  applyManifest(manifest);
  const before = structuredClone(manifest);
  applyManifest(manifest);
  assert.deepEqual(manifest, before);
  assert.deepEqual(main['intent-filter'], [filter('APP_MUSIC'), filter('BROWSABLE')]);
  assert.equal(app['activity-alias'][0].$['android:name'], '.Other');
  const aliases = app['activity-alias'].slice(1) as any[];
  assert.deepEqual(aliases.map(a => a.$['android:name']), palette.map((p: any) => '.RenaIcon' + p.id));
  assert.deepEqual(aliases.filter(a => a.$['android:enabled'] === 'true').map(a => a.$['android:name']), ['.RenaIconClassic']);
  for (const alias of aliases) {
    assert.equal(alias.$['android:targetActivity'], '.MainActivity');
    assert.equal(alias['intent-filter'][0].category[0].$['android:name'], 'android.intent.category.LAUNCHER');
  }
});

test('adaptive launcher variants use the same palette as the picker and preserve the monochrome mark', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rena-icon-'));
  try {
    writeIcons(dir);
    for (const { id, foreground, background } of palette.slice(1)) {
      const xml = readFileSync(join(dir, 'app/src/main/res/mipmap-anydpi-v26', 'rena_launcher_' + id.toLowerCase() + '.xml'), 'utf8');
      assert.ok(xml.includes(foreground));
      assert.ok(xml.includes(background));
      assert.match(xml, /<monochrome android:drawable="@mipmap\/ic_launcher_monochrome"/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
