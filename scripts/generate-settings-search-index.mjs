/** Index only labels attached to real settings controls; no setting values or account data. */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { SETTINGS_CATEGORY_PAGES, SETTINGS_HOME_GROUPS, SETTINGS_MAINTENANCE_GROUP } from '../src/lib/settingsNavigation.ts';
const root = new URL('../', import.meta.url);
const chinese = JSON.parse(readFileSync(new URL('src/i18n/locales/zh-CN.json', root), 'utf8'));
const titleOf = (key) => chinese[key] ?? chinese[key.split('::')[0]] ?? key.split('::')[0];
function translated(expression) {
  if (ts.isParenthesizedExpression(expression)) return translated(expression.expression);
  // The false branch is the base screen; previews/offline headings are transient variants.
  if (ts.isConditionalExpression(expression)) return translated(expression.whenFalse) ?? translated(expression.whenTrue);
  return ts.isCallExpression(expression) && expression.expression.getText() === 't'
    && expression.arguments[0] && ts.isStringLiteral(expression.arguments[0]) ? expression.arguments[0].text : undefined;
}
const attr = (node, key) => node.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.text === key)?.initializer;
/** Only a direct, unconditional navigation callback proves a row is a link.
 * Do not guess from its text or from a router call hidden in another action. */
function navigationTarget(initializer, source) {
  let expression = initializer && ts.isJsxExpression(initializer) ? initializer.expression : undefined;
  while (expression && ts.isParenthesizedExpression(expression)) expression = expression.expression;
  if (!expression || !ts.isArrowFunction(expression)) return undefined;
  let body = expression.body;
  if (ts.isBlock(body)) {
    if (body.statements.length !== 1) return undefined;
    const statement = body.statements[0];
    body = ts.isExpressionStatement(statement) ? statement.expression : ts.isReturnStatement(statement) ? statement.expression : undefined;
  }
  while (body && ts.isParenthesizedExpression(body)) body = body.expression;
  return body && ts.isCallExpression(body) && body.expression.getText(source) === 'router.push'
    && body.arguments.length === 1 && ts.isStringLiteral(body.arguments[0]) ? body.arguments[0].text : undefined;
}
/** Keep previous category names searchable, but never display them as navigation paths. */
const previousCategories = {
  'This device': ['car'],
  'Playback & sound': ['playback', 'playback-assists', 'equalizer', 'scrobbling', 'shuffle', 'shuffle-links', 'silence-trim', 'loudness-analysis'],
  'Player & lyrics': ['player', 'comments', 'customize-player', 'player-layout', 'player-buttons', 'player-menu', 'lyrics', 'lyrics-tools', 'lyric-fonts', 'lyric-sources'],
  'Podcasts & long audio': ['longform', 'audiobooks', 'long-audio', 'chapters', 'listening-tools'],
  'Appearance & layout': ['personalization', 'page-layouts', 'home-layout', 'home-editor', 'interface', 'theme', 'glass', 'font', 'language', 'discovery-layout', 'home-title', 'home-buttons', 'home-sections', 'home-playlist-groups', 'home-chips', 'quick-grid', 'greeting', 'home-widgets', 'navigation-bar', 'explore-sections', 'library-chips', 'song-lists'],
  'Library & metadata': ['music-tools', 'library', 'music-search', 'listening-stats', 'listening-year', 'smart-playlists', 'duplicates', 'local-customizations'],
  'Downloads & storage': ['storage', 'downloads', 'download-manager', 'cache', 'media-cache', 'podcast-storage'],
  'Backup & transfer': ['data-tools', 'personal-backup', 'preferences-file', 'playlist-recovery', 'playlist-exchange', 'pending-marks', 'recently-deleted', 'wifi-transfer'],
  'About & diagnostics': ['about', 'diagnostics', 'whats-new'],
  Account: ['account', 'network'],
};
const externalPages = [
  { file: 'metadata/index.tsx', route: '/metadata', category: 'Library & metadata',
    previousTitles: ['Metadata centre', 'Metadata center', 'Metadata and local artwork', 'Find metadata for this song'] },
  { file: 'metadata/bulk.tsx', route: '/metadata/bulk', category: 'Library & metadata' },
  { file: 'metadata/rules.tsx', route: '/metadata/rules', category: 'Library & metadata' },
  { file: 'metadata/sources.tsx', route: '/metadata/sources', category: 'Library & metadata' },
  { file: 'playback-range.tsx', route: '/playback-range', category: 'Playback & sound' },
  { file: 'cue-import.tsx', route: '/cue-import', category: 'Library & metadata' },
  { file: 'media-collections.tsx', route: '/media-collections', category: 'Library & metadata' },
  { file: 'listening-intents.tsx', route: '/listening-intents', category: 'Podcasts & long audio' },
  { file: 'local-podcasts.tsx', route: '/local-podcasts', category: 'Podcasts & long audio' },
  { file: 'radio-discover.tsx', route: '/radio-discover', category: 'Podcasts & long audio' },
];
const pages = readdirSync(new URL('src/app/settings/', root))
  .filter((name) => name.endsWith('.tsx') && !['index.tsx', 'search.tsx'].includes(name)).sort()
  .map((file) => {
    const slug = file.slice(0, -4);
    const category = Object.entries(previousCategories).find(([, routes]) => routes.includes(slug))?.[0];
    return { file: `settings/${file}`, route: `/settings/${slug}`, category };
  });
const movedPreferenceLabels = new Set(['Export settings', 'Import settings', 'Restore default settings']);
const movedLyricLabels = new Set(['Lyrics source', 'Lyrics size', 'Lyrics weight', 'Lyrics alignment',
  'Blur inactive lyrics', 'Show lyrics card', 'Lyrics background', 'Lyrics card background']);
// A home shortcut wins over a nested link. Other paths remain searchable.
const directory = new Map(), directoryAliases = new Map();
function addDestination(route, path, keywords = []) {
  if (!directory.has(route)) directory.set(route, path);
  directoryAliases.set(route, [...(directoryAliases.get(route) ?? []), ...path, ...keywords]);
}
// Keep the old section names searchable after moving the shortcuts.
const previousSections = new Map([
  ['download-manager', 'Quick access'],
  ['playback', 'Listening'], ['player', 'Listening'], ['longform', 'Listening'],
  ['personalization', 'Interface & library'], ['music-tools', 'Interface & library'],
  ['about', 'Maintenance'], ['data-tools', 'Maintenance'],
]);
for (const group of [...SETTINGS_HOME_GROUPS, SETTINGS_MAINTENANCE_GROUP]) {
  for (const row of group.rows) {
    const previous = previousSections.get(row.route.split('/').at(-1));
    addDestination(row.route, [group.title, row.title], previous ? [previous] : []);
  }
}
for (const page of Object.values(SETTINGS_CATEGORY_PAGES)) {
  const parent = [...directory.values()].find((path) => path.at(-1) === page.title);
  if (!parent) throw new Error(`Missing Settings home entry for ${page.title}`);
  for (const group of page.groups) {
    for (const row of group.rows) addDestination(row.route, [...parent, row.title], [group.title]);
  }
}
// This expandable row is rendered by the settings directory itself.
addDestination('/settings/account', ['Library', 'Account & connection', 'Server account']);
addDestination('/settings/network', ['Library', 'Account & connection', 'Network']);
const entries = [], navigationTargets = new Map();
// Shared preview controls stay indexed under their original standalone pages.
const sharedControls = {
  'settings/downloads.tsx': 'WholeLibraryDownload.tsx',
  'settings/player.tsx': 'PlayerPreferenceSections.tsx',
  'settings/lyrics.tsx': 'LyricsPreferenceSections.tsx',
  'settings/player-buttons.tsx': 'PlayerButtonsEditor.tsx',
};
for (const { file, route, category, previousTitles = [] } of [...pages, ...externalPages]) {
  const fileText = readFileSync(new URL(`src/app/${file}`, root), 'utf8');
  const controls = sharedControls[file] ? readFileSync(new URL(`src/components/${sharedControls[file]}`, root), 'utf8') : '';
  const source = ts.createSourceFile(file, `${fileText}\n${controls}`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const labels = new Set(), optionAliases = new Map(), labelDestinations = new Map(); let heading;
  function recordLabel(label, destination) {
    if (route === '/settings/customize-player') return;
    labels.add(label);
    const destinations = labelDestinations.get(label) ?? new Set();
    destinations.add(destination);
    labelDestinations.set(label, destinations);
  }
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(source);
      if (['SettingsPage', 'ScreenHeader'].includes(name)) {
        const title = attr(node, 'title');
        if (title && ts.isJsxExpression(title) && title.expression) {
          const expression = title.expression;
          heading ??= translated(expression);
          // t(embedded ? 'Reread embedded tags' : 'Batch scrape metadata')
          if (!heading && ts.isCallExpression(expression) && expression.expression.getText(source) === 't') {
            const key = expression.arguments[0];
            if (key && ts.isConditionalExpression(key) && ts.isStringLiteral(key.whenFalse)) heading = key.whenFalse.text;
          }
        }
      }
      if (['SettingRow', 'Field', 'SliderRow', 'TextRow', 'SelectList', 'ListeningSegments'].includes(name)) {
        const label = attr(node, 'label');
        if (label && ts.isJsxExpression(label) && label.expression) {
          const key = translated(label.expression);
          if (key) recordLabel(key, name === 'SettingRow' ? navigationTarget(attr(node, 'onPress'), source) : undefined);
        }
      }
      if (name === 'SelectList' || name === 'ListeningSegments') {
        const label = attr(node, 'label'), options = attr(node, 'options');
        const key = label && ts.isJsxExpression(label) && label.expression ? translated(label.expression) : undefined;
        if (key && options) {
          const choices = new Set();
          const scan = (child) => {
            if (ts.isPropertyAssignment(child) && child.name.getText(source) === 'label') {
              const choice = translated(child.initializer); if (choice) choices.add(choice);
            }
            child.forEachChild(scan);
          };
          scan(options); optionAliases.set(key, [...choices]);
        }
      }
      const collapsible = attr(node, 'collapsible');
      if (name === 'SwitchList' || (name === 'SelectList' && collapsible?.getText(source) === '{false}')) {
        const options = attr(node, 'options');
        const walk = (child) => {
          if (ts.isPropertyAssignment(child) && child.name.getText(source) === 'label') { const key = translated(child.initializer); if (key) recordLabel(key); }
          child.forEachChild(walk);
        };
        if (options) walk(options);
      }
    }
    node.forEachChild(visit);
  }
  visit(source);
  if (file === 'settings/downloads.tsx') {
    // These controls live in ProfileStorage and StorageBudgets. Keep the
    // original delete row's search/history ID even though its label is a prop.
    for (const label of ['Refresh storage usage', 'Check downloads and offline covers', 'Check local music',
      'Automatic cover images', 'Podcast catalog', 'Apply limits now', 'Delete all downloads']) recordLabel(label);
    optionAliases.set('Refresh storage usage', ['Storage usage', 'Library health']);
    optionAliases.set('Apply limits now', ['Cache limits']);
  }
  if (file === 'settings/lyrics.tsx') {
    // The color chooser owns a single anchor. Options inside the chooser
    // and expanding sections should open their always-visible parent.
    recordLabel('Current lyric color');
    optionAliases.set('Current lyric color', ['From artwork', 'Gradient', 'Custom color']);
    for (const [key, children] of [
      ['Syllable wave', ['Wave feel']],
      ['Show lyric translations', ['Translate missing lyrics offline', 'Source language', 'Target language', 'Clear translation cache']],
      ['Show romanization', ['Use romanization in place of original']],
      ['Match translation size to original', ['Translation size']],
      ['Interlude dots', ['Include short interludes']],
    ]) {
      children.forEach(label => labels.delete(label));
      optionAliases.set(key, children);
    }
  }
  if (file === 'settings/glass.tsx') {
    // ParameterSlider explicitly wraps these labels with SettingAnchor.
    const findParameters = (node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'PARAMETERS' && node.initializer) {
        const scan = (child) => {
          if (ts.isPropertyAssignment(child) && child.name.getText(source) === 'label' && ts.isStringLiteral(child.initializer)) recordLabel(child.initializer.text);
          child.forEachChild(scan);
        };
        scan(node.initializer);
      }
      node.forEachChild(findParameters);
    };
    findParameters(source);
  }
  const slug = route.split('/').at(-1), words = slug.replaceAll('-', ' ');
  const screenTitle = heading, breadcrumbs = directory.get(route);
  heading = breadcrumbs?.at(-1) ?? heading
    ?? ({ cache: 'Cached songs', glass: 'Glass lab', player: 'Player', theme: 'Theme', 'long-audio': 'Long audio', shuffle: 'Shuffle preferences' })[slug]
    ?? words.charAt(0).toUpperCase() + words.slice(1);
  if (route === '/settings/home-editor') {
    // These rows only exist in a transient modal. Navigate to the editor instead of an unmounted anchor.
    previousTitles.push(...labels, 'Cover carousel', 'Cover wall', 'Arrange sections', 'Preview and edit Home');
    labels.clear();
  }
  // The draggable header icons share one screen with no individual row anchors.
  if (route === '/settings/home-buttons') previousTitles.push(
    'Home icons', 'Home header', 'Top bar', 'Cloud icon', 'Server status', 'Queue icon', 'Search icon', 'History icon', 'Settings icon',
    '首页图标', '主页图标', '首页顶栏', '顶部图标', '云朵图标', '云图标', '队列图标', '搜索图标', '历史图标', '设置图标', '齿轮',
  );
  if (route === '/settings/player') previousTitles.push('Player carousel', 'Now playing strip');
  if (route === '/settings/theme') previousTitles.push('App icon');
  const aliases = [category, screenTitle, ...previousTitles].filter(Boolean).flatMap((title) => [title, titleOf(title)]);
  entries.push({ id: route, route, title: heading, chinese: titleOf(heading), section: heading, breadcrumbs, aliases });
  for (const label of labels) {
    const oldRoute = route === '/settings/preferences-file' && movedPreferenceLabels.has(label) ? '/settings/about'
      : route === '/settings/lyrics' && movedLyricLabels.has(label) ? '/settings/player' : route;
    const choices = optionAliases.get(label) ?? [];
    const controlAliases = [...new Set([...aliases, ...choices.flatMap((choice) => [choice, titleOf(choice)])])];
    const id = `${oldRoute}#${label}`;
    entries.push({ id, route, title: label, chinese: titleOf(label), section: heading, breadcrumbs, aliases: controlAliases, anchor: label });
    const destinations = labelDestinations.get(label);
    if (destinations?.size === 1 && !destinations.has(undefined)) navigationTargets.set(id, [...destinations][0]);
  }
}
const pageEntries = new Map(entries.filter((entry) => !entry.anchor).map((entry) => [entry.route, entry]));
// Walk direct links breadth-first so deep pages follow the shortest visible
// path. The year review link also checks whether statistics are available.
const links = new Map([['/settings/listening-stats', ['/settings/listening-year']]]);
for (const entry of entries) {
  const target = navigationTargets.get(entry.id);
  if (pageEntries.has(target)) links.set(entry.route, [...(links.get(entry.route) ?? []), target]);
}
// Prefer the Lyrics entry over the alternate link under Local edits.
const pending = new Set(['/settings/lyrics', ...directory.keys()]);
for (const route of pending) {
  for (const child of links.get(route) ?? []) {
    if (directory.has(child)) continue;
    addDestination(child, [...directory.get(route), pageEntries.get(child).title]);
    pending.add(child);
  }
}
// A page and the row which opens it are one destination, not two settings.
// Keep the row's previous ID as a history alias so old Recent settings open
// the actual destination instead of stopping at the former intermediate page.
const canonicalEntries = entries.filter((entry) => {
  const target = pageEntries.get(navigationTargets.get(entry.id));
  if (!target || target === entry) return true;
  target.legacyIds = [...new Set([...(target.legacyIds ?? []), entry.id, ...(entry.legacyIds ?? [])])];
  target.aliases = [...new Set([...(target.aliases ?? []), entry.title, entry.chinese, ...(entry.aliases ?? [])])];
  return false;
});
entries.splice(0, entries.length, ...canonicalEntries);
// Navigation rows no longer shown on a large catch-all page should keep working
// from Recent settings without adding duplicate rows to new search results.
const byId = new Map(entries.flatMap((entry) => [entry.id, ...(entry.legacyIds ?? [])].map((id) => [id, entry])));
function keepHistory(oldRoute, labels, targetRoute, anchor) {
  for (const label of labels) {
    const oldId = `${oldRoute}#${label}`;
    if (byId.has(oldId)) continue;
    const entry = byId.get(anchor ? `${targetRoute}#${anchor}` : `${targetRoute}#${label}`) ?? byId.get(targetRoute);
    if (!entry) throw new Error(`Missing destination for previous settings result ${oldId}`);
    entry.legacyIds = [...(entry.legacyIds ?? []), oldId];
    entry.aliases = [...new Set([...(entry.aliases ?? []), label, titleOf(label)])];
  }
}
for (const [label, target] of [
  ['Listening statistics', '/settings/listening-stats'], ['Smart playlists', '/settings/smart-playlists'],
  ['Duplicates and versions', '/settings/duplicates'], ['Playlist import and export', '/settings/playlist-exchange'],
]) keepHistory('/settings/library', [label], target);
keepHistory('/settings/downloads', ['Podcast storage'], '/settings/podcast-storage');
for (const [label, target] of [['Home screen widgets', '/settings/home-widgets'], ['Wi-Fi music transfer', '/settings/wifi-transfer']]) {
  keepHistory('/settings/listening-tools', [label], target);
}
keepHistory('/settings/home-title', ['Title preview'], '/settings/home-title');
keepHistory('/settings/lyrics-tools', ['Lyric fonts'], '/settings/lyric-fonts');
keepHistory('/settings/discovery-layout', ['Home sections'], '/settings/home-sections');
keepHistory('/settings/discovery-layout', ['Listening intentions'], '/listening-intents');
for (const [label, target] of [
  ['Home and search layouts', '/settings/discovery-layout'], ['Pinyin library search', '/settings/music-search'],
  ['Listening scenes', '/listening-intents'], ['Discover internet radio', '/radio-discover'], ['Media folders and tags', '/media-collections'],
  ['Listening sessions, groups and chapters', '/settings/listening-tools'], ['Local edits and artist aliases', '/settings/local-customizations'],
  ['Lyric language fonts', '/settings/lyric-fonts'], ['Home screen widgets', '/settings/home-widgets'],
  ['Personal backup and restore', '/settings/personal-backup'], ['Wi-Fi music transfer', '/settings/wifi-transfer'],
  ['Pending favorites and ratings', '/settings/pending-marks'], ['Playlist recovery', '/settings/playlist-recovery'],
  ['Playlist import and export', '/settings/playlist-exchange'],
]) keepHistory('/settings/music-tools', [label], target);
keepHistory('/settings/personalization', ['Home and search layouts'], '/settings/discovery-layout');
keepHistory('/settings/personalization', ['Lyric language fonts'], '/settings/lyric-fonts');
keepHistory('/settings/personalization', ['Apple Music style', 'Spotify style'], '/settings/page-layouts', 'UI style');
keepHistory('/settings/personalization', ['Primuse', 'Artist page layout', 'Volta', 'Minidisc'], '/settings/page-layouts', 'Album page style');
keepHistory('/settings/personalization', ['Compact layout'], '/settings/page-layouts', 'Playlist page style');
keepHistory('/settings/personalization', ['Cover corners', 'Song lists'], '/settings/page-layouts');
keepHistory('/settings/personalization', ['Always show the navigation bar', 'Show tab names', 'Navigation bar', 'Navigation bar blur',
  'Open the app on', 'Swipe right', 'Swipe left', 'Haptic feedback'], '/settings/interface');
keepHistory('/settings/personalization', ['Explore sections', 'Your library chips', 'Folder browsing', 'Home title', 'Playing on other devices',
  'Home buttons', 'Quick grid', 'Home chips', 'Home sections', 'Greeting', 'Start on your playlists'], '/settings/home-layout');
keepHistory('/settings/player', ['Lyrics tools'], '/settings/lyrics-tools');
keepHistory('/settings/player', ['Long audio and bookmarks'], '/settings/long-audio');
keepHistory('/settings/player', ['Shuffle preference', 'Skip leading and trailing silence'], '/settings/playback');
keepHistory('/settings/theme', ['System', 'Dark', 'Light', 'Scheduled'], '/settings/theme', 'Mode');
keepHistory('/settings/theme', ['Choose a color', 'Follow album artwork'], '/settings/theme', 'Accent color');
keepHistory('/metadata', ['Only fill missing tag fields'], '/metadata/rules');
keepHistory('/metadata', ['Choose local artwork', 'Find a sourced biography', 'Reread embedded tags'], '/metadata');
keepHistory('/metadata/sources', ['Contains private headers'], '/metadata/sources', 'Contains private headers or secrets');
for (const entry of entries) {
  const breadcrumbs = directory.get(entry.route);
  if (!breadcrumbs) throw new Error(`Missing Settings directory path for ${entry.route}`);
  entry.breadcrumbs = breadcrumbs;
  const names = new Set([entry.title, entry.chinese, ...breadcrumbs]);
  const keywords = directoryAliases.get(entry.route).flatMap((title) => [title, titleOf(title)]);
  entry.aliases = [...new Set([...entry.aliases, ...keywords])].filter((term) => !names.has(term));
}
writeFileSync(new URL('src/lib/settingsSearchEntries.ts', root), `/** Generated from real SettingsUI control labels by scripts/generate-settings-search-index.mjs. */\nimport type { SettingsSearchEntry } from './settingsSearch';\nimport { SETTINGS_SEARCH_EXTRAS } from './settingsSearchExtras';\nexport const SETTINGS_SEARCH_ENTRIES: SettingsSearchEntry[] = [...${JSON.stringify(entries, null, 2)}, ...SETTINGS_SEARCH_EXTRAS];\n`);
process.stdout.write(`${entries.length} settings routes and controls indexed.\n`);
