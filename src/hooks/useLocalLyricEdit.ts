import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Song, SongLyrics } from '@/api/subsonic';
import { lyricRecordingKey } from '@/lib/lyricDocuments';
import { captureCustomizationOwner, customizationRevision, customizationScope, readLocalCustomization, subscribeCustomizations } from '@/lib/localCustomizations';
import type { LocalLyricEdit } from '@/lib/localCustomizationModels';
import { validCustomizationValue } from '@/lib/localCustomizationModels';
import { useAuthStore } from '@/store/auth';

/** Prefetch and the player must agree about edits before either asks a provider. */
export function localLyricEditQuery(song?: Song, scope = customizationScope()) {
  const recording = song ? lyricRecordingKey(song) : '';
  return {
    queryKey: ['localLyricEdit', scope.profile, scope.source, song?.id, recording] as const,
    enabled: !!song && scope.profile !== 'default',
    staleTime: Infinity,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const current = captureCustomizationOwner(scope, () => !signal.aborted);
      const value = await readLocalCustomization<LocalLyricEdit>(scope, 'lyric-edit', song!.id, current);
      return value && validCustomizationValue('lyric-edit', value) && value.recording === recording ? value : null;
    },
  };
}

export function useLocalLyricEdit(song?: Song) {
  const auth = useAuthStore((state) => state.auth), source = useAuthStore((state) => state.offlineSource);
  useAuthStore((state) => state.offline);
  const scope = customizationScope(), client = useQueryClient();
  const revision = useSyncExternalStore(subscribeCustomizations, customizationRevision), previous = useRef(revision);
  const options = localLyricEditQuery(song, scope);
  const result = useQuery(options);
  useEffect(() => { if (revision !== previous.current) { previous.current = revision; void client.invalidateQueries({ queryKey: options.queryKey, exact: true }); } }, [revision, options.queryKey, client, auth, source]);
  return { ...result, scope };
}
export function editedLyrics(source: SongLyrics | null | undefined, edit: LocalLyricEdit | null | undefined): SongLyrics | null | undefined {
  return edit?.lyrics ?? source;
}
