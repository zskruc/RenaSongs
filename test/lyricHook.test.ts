import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { Song } from '@/api/backend';

const h = { profile: 'A', offsetProfile: 'A', offset: 250, settings: { lyricsSource: 'off', lyricFilePriority: 'auto' },
  edit: null as any, filePriority: '',
  raw: { synced: true, lines: [{ start: 1000, value: 'line', words: [{ start: 1000, end: 2000, value: 'line' }] }] },
  option: undefined as any, prefetched: undefined as any, hydrated: [] as string[] };
Object.assign(globalThis, { __lyricHookHarness: h });
const stubs = new Map([
  ['./useLocalLyricEdit', `export const useLocalLyricEdit = () => ({data:globalThis.__lyricHookHarness.edit,isPending:false});
    export const localLyricEditQuery = () => ({enabled:true}); export const editedLyrics = (value, edit) => edit?.lyrics ?? value`],
  ['react', 'export const useEffect = effect => { effect() }; export const useCallback = value => value; export const useMemo = compute => compute()'],
  ['@tanstack/react-query', `export const useQuery = options => {
    const h = globalThis.__lyricHookHarness; h.option = options;
    return { data: options.select(h.raw), isLoading: false };
  }`],
  ['@/api/data', `export const getSongLyrics = async (song, source, opts) => {
    const h = globalThis.__lyricHookHarness; h.filePriority = opts.filePriority; return h.raw;
  }`],
  ['@/api/backend', 'export {}'],
  ['@/lib/lyricOwner', 'export const captureLyricOwner = profile => () => globalThis.__lyricHookHarness.profile === profile'],
  ['@/lib/query', `export const queryClient = { fetchQuery: async () => globalThis.__lyricHookHarness.edit,
      prefetchQuery: options => { globalThis.__lyricHookHarness.prefetched = options } }`],
  ['@/store/auth', `export const profileScopeId = () => globalThis.__lyricHookHarness.profile;
    export const useAuthStore = Object.assign(selector => selector({ auth: {}, offline: false }), { getState: () => ({ auth: {} }) })`],
  ['@/store/settings', `const getState = () => globalThis.__lyricHookHarness.settings;
    export const useSettings = Object.assign(selector => selector(getState()), { getState })`],
  ['@/store/lyricOffsets', `export const useLyricOffsets = Object.assign(selector => {
    const h = globalThis.__lyricHookHarness; return selector({ profile: h.offsetProfile, offsets: { song: h.offset } });
  }, { getState: () => ({ hydrate: async profile => { globalThis.__lyricHookHarness.hydrated.push(profile) } }) })`],
]);
const hook = registerHooks({ resolve(specifier, context, next) {
  const stub = stubs.get(specifier);
  return stub ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true } : next(specifier, context);
} });
const { useLyrics, prefetchLyrics } = await import('@/hooks/useLyrics');
hook.deregister();

test('all lyric consumers receive a derived timing view while the prefetched query stays raw and profile keyed', async () => {
  const song = { id: 'song', title: 'song' } as Song;
  const result = useLyrics(song);
  assert.equal(result.data!.lines[0].start, 1250);
  assert.equal(result.data!.lines[0].words![0].end, 2250);
  assert.equal(h.raw.lines[0].start, 1000);
  assert.deepEqual(h.option.queryKey, ['lyrics', 'song', 'off', 'A', 'auto']);
  prefetchLyrics(song);
  await Promise.resolve();
  assert.equal('select' in h.prefetched, false);
  assert.equal(await h.prefetched.queryFn(), h.raw);
  assert.deepEqual(h.prefetched.queryKey, h.option.queryKey);
  assert.equal(h.filePriority, 'auto');
  h.profile = 'B'; h.offsetProfile = 'A';
  const replacement = useLyrics(song);
  assert.equal(replacement.data!.lines[0].start, 1000, 'never reuse the other profile timing');
  assert.deepEqual(h.option.queryKey, ['lyrics', 'song', 'off', 'B', 'auto']);
  assert.deepEqual(h.hydrated, ['A', 'B']);
});

test('file priority keys track the actual source, including offset displays and local edit precedence', async () => {
  const song = { id: 'song', title: 'song', localUri: 'file:///song.mp3' } as Song;
  h.profile = h.offsetProfile = 'local';
  Object.defineProperty(h.raw, 'origin', { value: 'embedded' });
  h.settings.lyricFilePriority = 'embedded';
  const result = useLyrics(song);
  assert.equal(result.origin, 'embedded');
  assert.equal(result.data?.lines[0].start, 1250);
  assert.deepEqual(h.option.queryKey, ['lyrics', 'song', 'off', 'local', 'embedded']);
  await h.option.queryFn();
  assert.equal(h.filePriority, 'embedded');
  h.settings.lyricFilePriority = 'lrc';
  h.prefetched = undefined;
  const prefetched = () => h.prefetched;
  h.edit = { lyrics: { synced: false, lines: [{ value: 'Edited' }] } };
  const edited = useLyrics(song);
  assert.equal(edited.origin, 'edited');
  assert.equal(edited.data?.lines[0].value, 'Edited');
  assert.equal(h.option.enabled, false);
  prefetchLyrics(song);
  await Promise.resolve();
  assert.equal(prefetched(), undefined);
  h.edit = null;
  prefetchLyrics(song);
  h.profile = 'new';
  await Promise.resolve();
  assert.equal(prefetched(), undefined);
  prefetchLyrics(song);
  h.settings.lyricFilePriority = 'timing';
  await Promise.resolve();
  assert.equal(prefetched(), undefined);
  prefetchLyrics(song);
  await Promise.resolve();
  assert.deepEqual(prefetched()?.queryKey, ['lyrics', 'song', 'off', 'new', 'timing']);
});
