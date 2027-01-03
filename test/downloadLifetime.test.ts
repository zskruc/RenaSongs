import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Run the patched SDK entry used by Metro. Never access a device or network.
const sdk = dirname(createRequire(import.meta.url).resolve('expo-file-system/legacy'));
const compiled = ts.transpileModule(readFileSync(join(sdk, 'FileSystem.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function harness() {
  const handles = new Set<(event: { uuid: string; data: string }) => void>();
  const calls: { resolve(value: unknown): void; reject(error: Error): void }[] = [];
  let tick = 0, progress = 0;
  const native = {
    addListener(_event: string, handler: (event: { uuid: string; data: string }) => void) {
      handles.add(handler);
      return { remove() { handles.delete(handler); } };
    },
    downloadResumableStartAsync: () => new Promise((resolve, reject) => calls.push({ resolve, reject })),
    downloadResumablePauseAsync: async () => ({ resumeData: '40' }),
    networkTaskCancelAsync: async () => {},
  };
  const modules: Record<string, unknown> = {
    'react-native': { Platform: { OS: 'android' } }, 'expo-modules-core': { uuid: { v4: () => String(++tick) } },
    './FileSystem.types': {}, './ExponentFileSystem': { __esModule: true, default: native },
  };
  const api: Record<string, any> = {};
  runInNewContext(compiled, { exports: api, require: (name: string) => {
    assert.ok(Object.hasOwn(modules, name), name); return modules[name];
  } });
  return { handles, calls, create: () => api.createDownloadResumable('https://invalid.test', 'file:///test/audio', {},
    () => { progress++; }), progress: () => progress };
}

test('completed and failed Expo transfers release their progress subscriptions', async () => {
  const h = harness();
  for (let i = 0; i < 50; i++) {
    const work = h.create().downloadAsync();
    assert.equal(h.handles.size, 1);
    if (i % 2) {
      h.calls[i].reject(new Error('offline')); await assert.rejects(work, /offline/);
    } else {
      h.calls[i].resolve({ status: 200 }); await work;
    }
    assert.equal(h.handles.size, 0);
  }
});

test('a late callback from the paused generation cannot remove progress from its resume', async () => {
  const h = harness(), task = h.create(), old = task.downloadAsync();
  assert.equal((await task.pauseAsync()).resumeData, '40');
  assert.equal(h.handles.size, 0);
  const resumed = task.resumeAsync();
  h.calls[0].resolve(null); await old;
  assert.equal(h.handles.size, 1);
  for (const handle of h.handles) handle({ uuid: '1', data: 'resumed' });
  assert.equal(h.progress(), 1);
  h.calls[1].resolve({ status: 206 }); await resumed;
  assert.equal(h.handles.size, 0);
});
