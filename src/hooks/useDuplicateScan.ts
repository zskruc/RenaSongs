import { useEffect, useMemo, useState } from 'react';
import type { Song } from '@/api/subsonic';
import { useMusicToolsCatalog } from './useMusicToolsCatalog';
import { useHiddenCopies } from './useHiddenCopies';
import { captureCustomizationOwner } from '@/lib/localCustomizations';
import { findDuplicateSongs, rankDuplicateSongs, type DuplicateSongGroup } from '@/lib/duplicateSongs';
import { enrichDuplicateCopies } from '@/lib/duplicateLocalInfo';
import { downloadLocks, isHiddenSong } from '@/lib/duplicateSelection';
import { findDuplicateCandidates } from '@/lib/smartRules';
import { useAuthStore } from '@/store/auth';
import { useLibraries } from '@/store/libraries';
import { usePlayerStore } from '@/store/player';
import { activeServerDir, getDownloadsCatalog, useDownloads } from '@/store/downloads';
import { inUseCopyIds } from '@/lib/duplicateCleanup';

export type DuplicateScope = 'library' | 'downloads' | 'versions' | 'hidden';
type Scan = { token: object; groups: DuplicateSongGroup[]; count: number; failed?: boolean };
const empty = new Set<string>();

async function enrich(groups: DuplicateSongGroup[], current: () => boolean) {
  // Read only confirmed candidates. Keep all the original song ids.
  const songs = await enrichDuplicateCopies(groups.flatMap(g => g.songs), current);
  const enriched = new Map(songs.map(s => [s.id, s]));
  return groups.map(g => ({ ...g, songs: rankDuplicateSongs(g.songs.map(s => enriched.get(s.id) ?? s), 'quality') }));
}

export function useDuplicateScan(mode: DuplicateScope, removing: boolean) {
  const downloads = mode === 'downloads';
  const needsCatalog = mode === 'library' || mode === 'versions';
  const hidden = useHiddenCopies();
  const auth = useAuthStore(s => s.auth);
  const networkMode = useAuthStore(s => s.offline ? 'offline' : s.autoOffline ? 'auto' : 'online');
  // deleteSongs updates the file map before committing SQLite. Resume after
  // the last batch, including a cancellation with partial progress.
  const catalog = useMusicToolsCatalog(needsCatalog && !(removing && networkMode !== 'online'));
  const ready = useDownloads(s => !downloads || (s.hydrated && !removing));
  const files = useDownloads(s => downloads ? s.files : undefined);
  const downloading = useDownloads(s => downloads ? s.queue : undefined);
  const queue = usePlayerStore(s => downloads ? s.queue : undefined);
  const libraryTask = useDownloads(s => downloads && !!s.libraryTask);
  const [revision, setRevision] = useState(0);
  const [scan, setScan] = useState<Scan>();
  const source = needsCatalog ? catalog.catalog : undefined;
  const entries = mode === 'library' ? hidden.data : undefined;
  const {profile, source: location} = hidden.scope;
  const folders = useLibraries(s => s.disabled);
  // A completed group changes the scan, not the user's other keep choices.
  // Scope those to this review. Confirmations still require the exact scan.
  const reviewKey = useMemo(() => ({ mode, profile, location, folders, networkMode, revision }),
    [mode, profile, location, folders, networkMode, revision]);
  // Avoid retaining a full previous library through an expanded row or selection.
  const input = useMemo(() => ({ mode, source, files, revision, entries, profile, location, ready, auth, networkMode, token: {} }),
    [mode, source, files, revision, entries, profile, location, ready, auth, networkMode]);
  const {token} = input;
  useEffect(() => {
    const { mode, source, entries, profile, location, ready, auth, files, token } = input;
    if (mode === 'hidden' || (mode === 'downloads' ? !ready || !auth : !source || (mode === 'library' && !entries))) return;
    let mounted = true;
    const current = captureCustomizationOwner({ profile, source: location }, () => mounted);
    void (async () => {
      let songs: Song[] = source ? source.songs : (await getDownloadsCatalog()).songs;
      if (files) songs = songs.filter(song => !!files[song.id]);
      const count = songs.length;
      if (entries?.size) songs = songs.filter(song => !isHiddenSong(song, entries));
      let groups = mode === 'versions'
        ? (await findDuplicateCandidates(songs, current)).filter(group => group.versions)
        : await findDuplicateSongs(songs, current);
      if (current() && !auth && groups.length) groups = await enrich(groups, current);
      if (current()) setScan({ token, groups, count });
    })().catch(() => { if (current()) setScan({token, groups: [], count: 0, failed: true}); });
    return () => { mounted = false; };
  }, [input]);
  const result = scan?.token === token ? scan : undefined;
  const locks = useMemo(() => {
    if (!files || !result || !queue || !downloading) return empty;
    return downloadLocks(result.groups.flatMap(g => g.songs), files, activeServerDir() ?? '', inUseCopyIds());
  }, [result, files, queue, downloading]);
  const error = (needsCatalog && catalog.error) || ((mode === 'hidden' || mode === 'library') && hidden.isError) || !!result?.failed;
  return {
    scope: hidden.scope, token, reviewKey, locks, libraryTask, hidden: hidden.data, error,
    loading: !error && (mode === 'hidden' ? hidden.isPending : !result),
    count: result?.count ?? (needsCatalog ? catalog.count : 0),
    groups: result?.groups,
    refresh: () => {
      if (needsCatalog) catalog.refresh();
      if (mode === 'hidden' || mode === 'library') void hidden.refetch();
      setRevision(n => n + 1);
    },
  };
}
