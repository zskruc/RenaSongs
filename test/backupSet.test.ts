import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as bytes from '../src/lib/backupBytes';
import * as archive from '../src/lib/metadata/archiveModels';
import * as choices from '../src/lib/backup/choices';
import { allCategories, filterExtras } from '../src/lib/backup/categories';
import { hashKey } from '../src/lib/hashKey';

function harness(module: string, deps: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/backup/' + module + '.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require(name: string) {
    assert.ok(Object.hasOwn(deps, name), name); return deps[name];
  } }); return exports;
}
test('folder backs up playlists incrementally and verifies old parts on export and import', async () => {
  const files = new Map<string,string>();
  const no = () => {};
  const root = 'content://folder/';
  const api = harness('parts', {
    '../../../modules/listening-tools': { listLocalMusicDirectory:async () => [...files.keys()].map(uri => ({ uri, name:uri.slice(root.length) })) },
    'expo-crypto': { CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_: string, text: string) => createHash('sha256').update(text).digest('hex') },
    'expo-file-system/legacy': {
      StorageAccessFramework: { readDirectoryAsync: async () => ['other%name', ...files.keys()] },
      getInfoAsync: async (uri: string) => ({ exists: files.has(uri), size: bytes.utf8Bytes(files.get(uri) ?? '') }),
      readAsStringAsync: async (uri: string) => files.get(uri),
    },
    '../localLibrary': { pickFolder: async () => root, writeTextToFolder: async (_: string, n: string, mime: string, text: string) => {
      assert.equal(mime,'application/json');
      const uri = root + n + '.json'; assert.equal(files.has(uri), false); files.set(uri,text); return uri;
    } },
    '../backupBytes': bytes, '../metadata/archiveModels': archive, './choices': choices,
  });
  const save = async (n: number, name: string) => {
    const set = await api.beginSet(no);
    return set.finish({ library: 'a', createdAt: new Date(n).toISOString(), playlists: [{ name }, { name: '二' }] });
  };
  assert.equal((await save(1,'一')).added, 3);
  assert.equal((await save(2,'一')).reused, 3);
  assert.equal((await save(3,'三')).added, 1);
  const manifest = JSON.parse([...files.values()].at(-1)!);
  const read = await api.openSet(manifest, no);
  assert.equal(read.core.playlists[0].name, '三');
  const target = root + 'RenaSongs-part-' + manifest.parts[1].digest + '.json';
  files.set(target, files.get(target)!.replace('三','二'));
  await assert.rejects(api.openSet(manifest, no), /damaged/);
  await assert.rejects(save(4, '三'), /damaged/);
  files.delete(target); await assert.rejects(api.openSet(manifest, no), /damaged/);
});
test('more than a thousand artwork references stay valid and categories are isolated', () => {
  const omitted = Array.from({ length: 1234 }, (_, n) => ({ source:'server',kind:'album',id:String(n),reason:'backup-budget' }));
  assert.equal(archive.validateMetadataBackupSnapshot({ version:1, metadata:{version:1,entries:[]},assets:[],omitted }).omitted.length, omitted.length);
  assert.deepEqual(filterExtras({glass:{}, chosenLyrics:[], pendingSongMarks:[], pins:[1]}, {...allCategories,appearance:false,lyrics:false,collection:false}), {pins:[1]});
});
test('local undo is source-scoped, replaces older points, and rolls back cancellation without server API', async () => {
  const files = new Map<string,string>();
  const applied: unknown[] = [];
  const api = harness('point', {
    'expo-file-system/legacy': {
      documentDirectory: 'file://local/',
      getInfoAsync: async (uri: string) => ({ exists: [...files.keys()].some(s => s.startsWith(uri)), size: bytes.utf8Bytes(files.get(uri) ?? '') }),
      readAsStringAsync: async (uri: string) => files.get(uri),
      readDirectoryAsync: async (uri: string) => [...files.keys()].filter(s=>s.startsWith(uri)).map(s=>s.slice(uri.length).split('/')[0]),
      writeAsStringAsync: async (uri:string, text:string) => files.set(uri,text),
      makeDirectoryAsync: async () => {},
      moveAsync: async ({from,to}:{from:string;to:string}) => {
        files.set(to+'point.json',files.get(from+'point.json')!); files.delete(from+'point.json');
      },
      deleteAsync: async (uri:string) => { for(const key of files.keys()) if (key.startsWith(uri)) files.delete(key); },
    },
    '../hashKey': {hashKey}, '../backupBytes': bytes, '../query': { queryClient:{invalidateQueries:()=>{}} },
    '../restoreLocalExtras': { rollbackLocalExtras: async (data: {pins: number[]}) => applied.push(data.pins[0]) },
    '../lyricLibraryDb':{ finishLyricRestore:async()=>{} }, '../metadata/repository':{ finishMetadataRestore:async()=>{} },
    '@/store/glassTuning':{}, '@/store/settings':{}, '../customFont':{},
  });
  const owner = { profile:'local', source:'device', library:'abc', current:()=>true, check:()=>{} };
  const save = (n: number, work:()=>Promise<void>) => api.protectedRestore(owner,{history:true},
    {library:'abc',createdAt:'date',extras:{pins:[n]}}, owner.check, work);
  await save(1,async()=>{}); await save(2,async()=>{});
  assert.equal(files.size,1);
  assert.equal(await api.restorePointDate({...owner,source:'folders:a'}),undefined);
  await assert.rejects(save(3,async()=>{throw Error('Cancelled');}),/rolled back/);
  await api.undoPersonalRestore(owner);
  assert.deepEqual(applied,[3,2]); assert.equal(files.size,0);
});
