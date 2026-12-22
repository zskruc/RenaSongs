import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { it } from 'node:test';

const state = {
  auth: { serverUrl: 'https://one.example.test', username: 'one' },
  preferences: { hydrated: true, saveSearchHistory: true },
  storage: new Map<string, string>(),
  read: async (key: string) => state.storage.get(key) ?? null,
};
Object.assign(globalThis, { __recentSearchTest: state });

const mocks: Record<string, string> = {
  './auth': 'export const useAuthStore = { getState: () => ({ auth: globalThis.__recentSearchTest.auth, offline: false }) };',
  './settings': 'export const useSettings = { getState: () => globalThis.__recentSearchTest.preferences };',
  '@/lib/serverUrls': 'export const primaryUrl = (auth) => auth.serverUrl;',
  '@/lib/storage': 'export const getItem = (key) => globalThis.__recentSearchTest.read(key); export const setItem = async (key, value) => { globalThis.__recentSearchTest.storage.set(key, value); }; export const deleteItem = async (key) => { globalThis.__recentSearchTest.storage.delete(key); };',
};
const hook = registerHooks({
  resolve(specifier, context, next) {
    const stub = mocks[specifier];
    if (stub) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const { ownsRecentSearches, useRecentSearches } = await import('@/store/recentSearches');
hook.deregister();

const result = { kind: 'song', id: '1', title: 'one', href: '/song/1' } as const;

it('keeps temporary searches out of storage and only clears the active profile', async () => {
  await useRecentSearches.getState().hydrate();
  useRecentSearches.getState().add(result);
  assert.equal(useRecentSearches.getState().items.length, 1);
  state.preferences.saveSearchHistory = false;
  useRecentSearches.getState().add({ ...result, id: '2', title: 'private' });
  assert.deepEqual(useRecentSearches.getState().items, [result]);
  state.auth = { serverUrl: 'https://two.example.test', username: 'two' };
  assert.equal(ownsRecentSearches(useRecentSearches.getState().owner), false);
  useRecentSearches.getState().clear();
  await useRecentSearches.getState().hydrate();
  assert.equal(useRecentSearches.getState().items.length, 0);
  state.auth = { serverUrl: 'https://one.example.test', username: 'one' };
  await useRecentSearches.getState().hydrate();
  assert.deepEqual(useRecentSearches.getState().items, [result]);
  useRecentSearches.getState().clear();
  assert.equal(useRecentSearches.getState().items.length, 0);
});
