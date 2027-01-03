import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import { bundledInstalledRelease, installedReleaseContent, ownReleaseMediaUrl, readableReleaseBody, releaseHighlights } from '../src/lib/releaseNews';

test('release screenshots stay inside the own repository and never reuse upstream or generic attachments', () => {
  const own = 'https://github.com/zskruc/RenaSongs/releases/download/v1.2.3/home.webp';
  const source = 'https://raw.githubusercontent.com/zskruc/RenaSongs/glass/release-notes/1.2.3/home.png';
  assert.equal(ownReleaseMediaUrl(own), own); assert.equal(ownReleaseMediaUrl(source), source);
  for (const url of [own.replace('zskruc/RenaSongs', 'juananzzz/resonus'),
    'https://github.com/user-attachments/assets/screenshot.png', 'https://example.test/home.png',
    'https://github.com/zskruc/RenaSongs.evil/releases/download/a/home.png',
    'https://evil.test/zskruc/RenaSongs/releases/download/a/home.png', source.replace('/release-notes/', '/unknown/'),
    'http://github.com/zskruc/RenaSongs/releases/download/a/home.png']) assert.equal(ownReleaseMediaUrl(url), undefined);
  const cards = releaseHighlights(`![Own image](${own})\n![Duplicate](${own})\n![External](https://evil.test/image.png)`);
  assert.deepEqual(cards, [{ title: 'Own image', imageUrl: own }]);
  assert.deepEqual(releaseHighlights('### Fixed\n- Notes only.'), []);
});

test('unpublished APK notes are bound to this exact version and stay localized, not latest-release placeholders', () => {
  assert.equal(bundledInstalledRelease('0.8.10.1-preview.5', 'zh-CN'), null);
  assert.match(bundledInstalledRelease('0.8.10.1-preview.4', 'zh-CN')!.body, /双语歌词/);
  assert.match(bundledInstalledRelease('0.8.10.1-preview.3', 'zh-CN')!.body, /播客统计/);
  assert.match(bundledInstalledRelease('0.8.10.1-preview.2', 'zh-CN')!.body, /年度回顾/);
  const zh = bundledInstalledRelease('0.8.10.1-preview.1', 'zh-CN')!, en = bundledInstalledRelease('0.8.10.1-preview.1', 'en')!;
  assert.match(zh.body, /最近播放的歌曲/); assert.match(en.body, /on-device history/);
  assert.match(zh.pageUrl, /zskruc\/RenaSongs\/releases\/tag\/v0\.8\.10\.1-preview\.1$/);
  assert.equal(readableReleaseBody('### Added\n- Read [the notes](https://example.test).\n![image](https://example.test/a.png)'), 'Added\n- Read the notes.');
});

function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function ticks() { for (let n = 0; n < 8; n++) await Promise.resolve(); }
function updater() {
  const release = { version: '1.0.0', apkUrl: 'https://github.com/zskruc/RenaSongs/releases/download/v1.0.0/app.apk', pageUrl: 'https://github.com/zskruc/RenaSongs/releases/tag/v1.0.0' };
  let offered = release;
  const downloads: { progress(value: number): void; signal: AbortSignal; result: ReturnType<typeof deferred<string>> }[] = [], installed: string[] = [], notices: string[] = [];
  const exports: Record<string, any> = {};
  const imports: Record<string, unknown> = {
    'react-native': { Linking: { openURL() {} } }, zustand: { create: createStore }, '@/i18n': { tg: (key: string) => key },
    '@/lib/appUpdate': { checkForUpdate: async () => offered, canInstallApks: () => true, canInstallNow: () => true,
      downloadApk: (_release: unknown, progress: (value: number) => void, signal: AbortSignal) => {
        const result = deferred<string>(); downloads.push({ progress, signal, result }); return result.promise;
      }, installApk: (uri: string) => { installed.push(uri); return true; } },
    './settings': { useSettings: { getState: () => ({ updateChannel: 'stable', updateCheck: true }) } },
    './toast': { useToast: { getState: () => ({ show: (message: string) => notices.push(message) }) } },
  };
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/store/update.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, AbortController, require: (key: string) => { assert.ok(Object.hasOwn(imports, key), key); return imports[key]; } });
  return { store: exports.useUpdate, downloads, installed, notices, offer: () => { offered = { ...release, version: '2.0.0' }; } };
}

test('cancelled downloads cannot install late, rewrite progress or clear a newer download controller', async () => {
  const h = updater(); await h.store.getState().check(true); h.store.getState().start(); h.store.getState().start();
  assert.equal(h.downloads.length, 1); h.store.getState().close(); assert.equal(h.downloads[0].signal.aborted, true);
  h.offer(); await h.store.getState().check(true); h.store.getState().start();
  h.downloads[1].progress(.6); assert.equal(h.store.getState().progress, .6);
  h.downloads[0].progress(.9); h.downloads[0].result.resolve('file:///cancelled.apk'); await ticks();
  assert.deepEqual(h.installed, []); assert.equal(h.store.getState().progress, .6);
  h.store.getState().close(); assert.equal(h.downloads[1].signal.aborted, true);
  h.downloads[1].result.reject(new Error('cancelled')); await ticks();
  assert.equal(h.store.getState().phase, 'idle'); assert.deepEqual(h.notices, []);
});

test('the active update preserves progress and hands only the completed owned APK to the existing installer', async () => {
  const h = updater(); await h.store.getState().check(true); h.store.getState().start();
  h.downloads[0].progress(.5); assert.equal(h.store.getState().progress, .5);
  h.downloads[0].result.resolve('file:///current.apk'); await ticks();
  assert.deepEqual(h.installed, ['file:///current.apk']); assert.equal(h.store.getState().phase, 'idle');
});


test('an installed tag prefers its complete own release and screenshots over the bundled preview summary', () => {
  const version = '0.8.10.1-preview.1';
  const fetched = { version, pageUrl: 'https://github.com/zskruc/RenaSongs/releases/tag/v' + version,
    body: 'Full published notes', highlights: [{ title: 'Screenshot', imageUrl: 'https://github.com/zskruc/RenaSongs/releases/download/v' + version + '/home.webp' }] };
  assert.equal(installedReleaseContent(version, 'zh-CN', fetched), fetched);
  assert.match(installedReleaseContent(version, 'zh-CN', { ...fetched, version: 'newer' })!.body!, /最近播放的歌曲/);
});
