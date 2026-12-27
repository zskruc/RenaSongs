import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { withDeadline } from '../src/api/deadline';
import { hasScheme, isPrivateHost } from '../src/lib/serverUrls';

const source = (name: string) => readFileSync(new URL(`../src/api/${name}.ts`, import.meta.url), 'utf8');
const compile = (body: string) => ts.transpileModule(body, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const subsonic = ts.createSourceFile('subsonic.ts', source('subsonic'), ts.ScriptTarget.Latest, true);
const normalizer = subsonic.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'normalizeUrl');
assert.ok(normalizer);
const subsonicExports = {};
runInNewContext(compile(normalizer.getText(subsonic)), { exports: subsonicExports });
const resolver = compile(source('serverAddress'));

function harness(statuses: Record<string, number>) {
  const requests: string[] = [];
  const imports: Record<string, object> = {
    '@/lib/serverUrls': { hasScheme, isPrivateHost },
    './deadline': { withDeadline },
    './subsonic': subsonicExports,
  };
  const exports = {} as { resolveServerUrl(input: string): Promise<string> };
  runInNewContext(resolver, {
    exports, require: (name: string) => imports[name],
    fetch: async (url: string, options: RequestInit) => {
      requests.push(url);
      assert.ok(options.signal);
      assert.equal(options.headers, undefined);
      if (statuses[url] === undefined) throw new Error('no response');
      return { status: statuses[url] };
    },
  });
  return { ...exports, requests };
}

test('private HTTP probes carry no credentials and prefer HTTPS when both answer', async () => {
  for (const httpsStatus of [undefined, 401]) {
    const statuses: Record<string, number> = { 'http://box.local:4533/nav/': 401 };
    if (httpsStatus) statuses['https://box.local:4533/nav/'] = httpsStatus;
    const { resolveServerUrl, requests } = harness(statuses);
    assert.equal(await resolveServerUrl('box.local:4533/nav/'), `${httpsStatus ? 'https' : 'http'}://box.local:4533/nav`);
    assert.deepEqual(requests.sort(), ['http://box.local:4533/nav/', 'https://box.local:4533/nav/']);
  }
});

test('public hosts, lookalike hosts, userinfo, and an explicit protocol skip cleartext auto-detection', async () => {
  const { resolveServerUrl, requests } = harness({});
  for (const address of ['music.example.org', '192.168.1.20.example.org', 'user@box.local', '[2606:4700::1111]']) {
    assert.equal(await resolveServerUrl(address), `https://${address}`);
  }
  assert.equal(await resolveServerUrl('http://192.168.1.20:4533/'), 'http://192.168.1.20:4533');
  assert.deepEqual(requests, []);
  assert.equal(isPrivateHost('https://[fd00::4]:4533'), true);
  assert.equal(isPrivateHost('https://100.64.0.1'), true);
});
