import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { CACHED_COVER, COVER, songCoverUrl } from '@/api/data';
import { cachedArtworkAccent, readArtworkAccent } from '@/hooks/useDominantColor';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { lyricArtworkTint } from '@/lib/lyricArtworkTint';
import { metadataArtworkRevision, subscribeMetadataArtwork } from '@/lib/metadata/artworkRegistry';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { currentSong, usePlayerStore } from '@/store/player';

const noSubscription = () => () => {};

/** Share the player artwork cache even when the app accent is set manually. */
export function useLyricArtworkTint(enabled: boolean, darkBackground: boolean): string | undefined {
  const song = usePlayerStore((s) => enabled ? currentSong(s) : null);
  const offline = useAuthStore((s) => enabled && s.offline);
  const scope = useAuthStore((s) => enabled && !s.hydrating && (s.auth || s.offline) ? profileScopeId() : undefined);
  useSyncExternalStore(enabled ? subscribeMetadataArtwork : noSubscription, metadataArtworkRevision);
  const art = song && scope ? songCoverUrl(song, COVER.thumb) : undefined;
  const uri = offline && art && /^https?:\/\//i.test(art) ? CACHED_COVER + art : art;
  const [sample, setSample] = useState<{ uri: string; scope: string; color: string | null }>();
  const cached = uri ? cachedArtworkAccent(uri) : undefined;

  useForegroundEffect(useCallback(() => {
    if (!uri || !scope || cached !== undefined) return;
    let active = true;
    void readArtworkAccent(uri).then((color) => {
      if (active) setSample({ uri, scope, color });
    }, () => { /* Missing art uses the default foreground. */ });
    return () => { active = false; };
  }, [uri, scope, cached, setSample]));

  // Never hold the previous track's hue while a different cover loads.
  const seed = cached !== undefined ? cached : sample && sample.scope === scope && sample.uri === uri ? sample.color : undefined;
  return useMemo(() => lyricArtworkTint(seed, darkBackground), [seed, darkBackground]);
}
