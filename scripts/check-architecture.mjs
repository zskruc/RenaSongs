/** Run alongside the production tests, without loading React Native. */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import ts from 'typescript';

const failures = [], edges = new Map();
const modules = ['catalog', 'downloads', 'playback', 'preferences', 'storage'];
const owners = ['src/lib/downloadFiles.ts', 'src/lib/downloadsDb.ts', 'src/lib/mirrorDb.ts',
  'src/lib/mediaCacheDb.ts', 'src/lib/songCacheDb.ts', 'src/lib/localDb.ts',
  'src/lib/localScanPlan.ts', 'src/lib/backupBytes.ts', 'src/lib/metadata/imageHeader.ts'];
for (const name of modules) {
  const dir = 'src/lib/' + name;
  for (const leaf of readdirSync(dir, { recursive: true })) {
    if (/\.tsx?$/.test(leaf)) owners.push(dir + '/' + leaf.replaceAll('\\', '/'));
  }
}
function parse(path) {
  const text = readFileSync(path, 'utf8');
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
}
for (const file of owners) {
  const node = parse(file);
  const links = [];
  if (file.split('/').length > 3 && node.getLineAndCharacterOfPosition(node.end).line > 500) {
    failures.push(file + ' exceeds the 500-line limit for extracted modules');
  }
  function visit(n) {
    let literal;
    if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) literal = n.moduleSpecifier;
    if (ts.isExportDeclaration(n) && !n.isTypeOnly) literal = n.moduleSpecifier;
    if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) literal = n.arguments[0];
    if (literal && ts.isStringLiteralLike(literal)) {
      const id = literal.text;
      const link = id.startsWith('.') ? posix.normalize(posix.join(dirname(file), id)) : id.replace(/^@\//, 'src/');
      if (/^(src\/(app|components|hooks|store)\/|react$|expo-router|zustand)/.test(link)) {
        failures.push(file + ' cannot depend on ' + id);
      }
      if (/^src\/lib\/(catalog|preferences|playback)\//.test(file)
          && /^(expo-|react-native|src\/api\/|src\/lib\/(storage|query)$)/.test(link)) {
        failures.push(file + ' needs its platform dependencies injected, found ' + id);
      }
      links.push(link.replace(/\.tsx?$/, ''));
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  edges.set(file.replace(/\.tsx?$/, ''), links);
}
const visited = new Set();
function walk(id, trail = []) {
  if (trail.includes(id)) { failures.push('Cycle ' + [...trail, id].join(' -> ')); return; }
  if (visited.has(id)) return;
  for (const next of edges.get(id) ?? []) if (edges.has(next)) walk(next, [...trail, id]);
  visited.add(id);
}
for (const id of edges.keys()) walk(id);

// Keep account deletion at its explicit entry point. A settings action
// targeting a single account cannot erase the shared music/podcast roots.
for (const file of ['src/store/downloads.ts', 'src/store/songCache.ts', 'src/app/settings/downloads.tsx',
  'src/components/storage/ProfileStorage.tsx']) {
  const node = parse(file);
  const roots = new Set(['ROOT_DIR', 'DOWNLOADS_DIR', 'PODCASTS_DIR']);
  function visit(n) {
    if (ts.isCallExpression(n) && /(?:^|\.)(deleteAsync|clearAllPodcastDownloads|deleteAllPodcastDownloads)$/.test(n.expression.getText())) {
      const path = n.arguments[0]?.getText() ?? '';
      if (!path || roots.has(path) || /documentDirectory.*(?:downloads|song-cache)\/['"\x60]$/.test(path)) {
        failures.push(file + ' attempts to erase shared data at ' + path);
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
}
if (!readFileSync('src/lib/profileData.ts', 'utf8').includes("'resonus.catalogMaintenance'")) {
  failures.push('Account removal must retire the catalog maintenance key');
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Architecture check passed for ' + owners.length + ' modules and account cleanup boundaries.');
}
