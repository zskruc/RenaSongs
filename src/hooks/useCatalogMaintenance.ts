import { useEffect } from 'react';
import { AppState } from 'react-native';

import { maintainCatalog } from '@/lib/catalog/maintenance';
import { openedDownloadDb } from '@/lib/downloadsDb';
import { whenIdle } from '@/lib/idle';
import { openedLocalDatabases } from '@/lib/localDb';
import { hashKey } from '@/lib/localLibrary';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { setThumbnailBudget, trimMirrorCoverBudget } from '@/lib/mirrorCovers';
import { useSettings } from '@/store/settings';
import { openedMediaCacheDb } from '@/lib/mediaCacheDb';
import { backfillPlaylistIndex, openedMirrorDb, releaseMirrorMemory } from '@/lib/mirrorDb';
import { openedSongCacheDb } from '@/lib/songCacheDb';
import { getItem, setItemStrict } from '@/lib/storage';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { activeServerDir, useDownloads } from '@/store/downloads';
import { active, useLibraryMirror } from '@/store/libraryMirror';
import { songCacheDir, useSongCache } from '@/store/songCache';

const idle = () => new Promise<void>(resolve => whenIdle(resolve));

/** Keep startup, queue restoration and interrupted downloads ahead of all
 * optional work. No interval or background service for storage housekeeping. */
export function useCatalogMaintenance(enabled: boolean) {
  const auth = useAuthStore(state => state.auth);
  const scope = profileScopeId();
  const loaded = useLibraryMirror(state => state.profile);
  const limit = useSettings(s => s.mirrorCacheLimitMb);
  useEffect(() => {
    if (enabled && auth && scope !== 'default') return setThumbnailBudget(hashKey(scope), limit);
  }, [enabled, auth, scope, limit]);
  const ready = useDownloads(state => state.catalogReady);
  useEffect(() => {
    let epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (state: string) => {
      clearTimeout(timer);
      const token = ++epoch;
      if (state === 'background') releaseMirrorMemory();
      if (!enabled || state !== 'active' || scope === 'default') return;
      const profile = hashKey(scope);
      if (auth && (!ready || loaded !== profile)) return;
      const run = async () => {
        const owns = captureLyricOwner(scope);
        const current = () => token === epoch && owns() && AppState.currentState === 'active'
          && useAuthStore.getState().auth === auth && (!auth || (useDownloads.getState().catalogReady
            && useLibraryMirror.getState().profile === profile));
        await idle();
        if (!current()) return;
        const mirror = active(), dir = activeServerDir();
        if (auth && (!dir || mirror?.profile !== profile)) return;
        await maintainCatalog({
          profile, current, read: getItem, write: setItemStrict,
          opened: () => auth && dir ? [
            openedMirrorDb(profile), openedMediaCacheDb(profile),
            openedDownloadDb(dir), openedSongCacheDb(songCacheDir(auth)),
          ] : openedLocalDatabases(),
          tidy: async () => {
            if (!auth || !current()) return;
            await useLibraryMirror.getState().prune(useDownloads.getState(), current);
            if (!current() || !useSettings.getState().hydrated) return;
            const mb = useSettings.getState().mirrorCacheLimitMb;
            if (mb) await trimMirrorCoverBudget(profile, mb, () => current() && useSettings.getState().mirrorCacheLimitMb === mb);
            if (current() && useSettings.getState().songCache && !useAuthStore.getState().offline) await useSongCache.getState().trim();
          },
        });
        // The absence of an ID summary is the durable resume marker. Limit
        // each foreground pass, even if an old record cannot be decoded.
        if (!auth || !mirror) return;
        for (let i = 0; i < 8 && current(); i++) {
          await idle();
          if (!current() || !openedMirrorDb(profile)) break;
          const progress = await backfillPlaylistIndex(mirror.dir, profile, current, 4);
          if (progress === 0 && i > 0) break;
        }
      };
      timer = setTimeout(() => { void run().catch(() => {}); }, 30_000);
    };
    schedule(AppState.currentState);
    const change = AppState.addEventListener('change', schedule);
    const warning = AppState.addEventListener('memoryWarning', releaseMirrorMemory);
    return () => { epoch++; clearTimeout(timer); change.remove(); warning.remove(); };
  }, [enabled, scope, auth, loaded, ready]);
}
