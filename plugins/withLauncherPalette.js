/** Keep deep links, music intents and pending intents on the single, always-enabled
 * MainActivity. Only the launcher filters move to mutually exclusive aliases. */
const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const palette = require('../src/lib/launcherPalette.json');
const launcher = 'android.intent.category.LAUNCHER';
const alias = id => '.RenaIcon' + id;
const key = id => 'rena_launcher_' + id.toLowerCase();
function applyManifest(manifest) {
  const app = manifest.application[0];
  const main = app.activity.find(a => a.$['android:name'] === '.MainActivity');
  if (!main) throw new Error('No MainActivity to launch');
  const filters = main['intent-filter'] ?? [];
  main['intent-filter'] = filters.filter(f => !f.category?.some(c => c.$['android:name'] === launcher));
  const other = (app['activity-alias'] ?? []).filter(a => !palette.some(item => alias(item.id) === a.$['android:name']));
  app['activity-alias'] = [...other, ...palette.map(({ id }) => ({
    $: {
      'android:name': alias(id), 'android:targetActivity': '.MainActivity',
      'android:enabled': String(id === 'Classic'), 'android:exported': 'true', 'android:label': '@string/app_name',
      'android:icon': id === 'Classic' ? '@mipmap/ic_launcher' : '@mipmap/' + key(id),
      'android:roundIcon': id === 'Classic' ? '@mipmap/ic_launcher_round' : '@mipmap/' + key(id),
    },
    'intent-filter': [{
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': launcher } }],
    }],
  }))];
}
function writeIcons(platformRoot) {
  const res = path.join(platformRoot, 'app/src/main/res');
  const icons = path.join(res, 'mipmap-anydpi-v26');
  fs.mkdirSync(icons, { recursive: true });
  for (const { id, foreground, background } of palette.slice(1)) {
    const xml = '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
      '    <background><color android:color="' + background + '"/></background>\n' +
      '    <foreground><bitmap android:src="@mipmap/ic_launcher_monochrome" android:tint="' + foreground + '" android:gravity="fill"/></foreground>\n' +
      '    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n' +
      '</adaptive-icon>\n';
    fs.writeFileSync(path.join(icons, key(id) + '.xml'), xml);
  }
}
module.exports = function withLauncherPalette(config) {
  config = withAndroidManifest(config, cfg => { applyManifest(cfg.modResults.manifest); return cfg; });
  return withDangerousMod(config, ['android', cfg => { writeIcons(cfg.modRequest.platformProjectRoot); return cfg; }]);
};
module.exports.applyManifest = applyManifest;
module.exports.writeIcons = writeIcons;
