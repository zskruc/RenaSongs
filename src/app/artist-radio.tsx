import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import { useMemo, useRef } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { COVER, getArtistInfo, getSimilarSongs, getTopSongs, markUnplayableOffline, searchSongs, songCoverUrl } from '@/api/data';
import type { Song } from '@/api/subsonic';
import { EmptyState } from '@/components/EmptyState';
import { TrackListView } from '@/components/TrackListView';
import { songsLabel, useT } from '@/i18n';
import { ARTIST_RADIO_AGE, artistRadioKey, artistRadioTracks } from '@/lib/artistRadio';
import { currentContentClassifier } from '@/lib/currentContentKind';
import { readArtistRadio, saveArtistRadio } from '@/lib/listeningDb';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { resolveRecommendationQueue } from '@/lib/recommendationPlayback';
import { currentRecommendationSongs } from '@/lib/recommendationPlaybackSource';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useDownloads } from '@/store/downloads';
import { enabledFolderIds, useLibraries } from '@/store/libraries';
import { isDislikedSong, usePlaybackAdaptations } from '@/store/playbackAdaptations';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { recommendationProfileScope } from '@/store/shufflePreferences';
import { useToast } from '@/store/toast';
import { colors, spacing, useTheme } from '@/theme';

const EMPTY: Song[] = [];

export default function ArtistRadioScreen() {
  useTheme();
  const focused = useIsFocused(), t = useT();
  const navigation = useNavigation(), client = useQueryClient(), playIntent = useRef(0);
  const params = useLocalSearchParams<{ profile?: string; artist?: string; artistId?: string; seedId?: string }>();
  const profile = profileScopeId(), source = useAuthStore((state) => state.offlineSource);
  const auth = useAuthStore((state) => state.auth), offline = useAuthStore((state) => state.offline);
  useLibraries((state) => state.disabled);
  useLibraries((state) => state.folders);
  const files = useDownloads((state) => state.files), language = useSettings((state) => state.language);
  const currentId = usePlayerStore((state) => currentSong(state)?.id);
  const disliked = usePlaybackAdaptations((state) => state.disliked);
  const scope = recommendationProfileScope(), folders = enabledFolderIds(auth)?.sort();
  const folderKey = JSON.stringify(folders ?? []);
  const artist = typeof params.artist === 'string' ? params.artist.trim().slice(0, 300) : '';
  const artistId = typeof params.artistId === 'string' ? params.artistId : undefined;
  const seedId = typeof params.seedId === 'string' ? params.seedId : undefined;
  const valid = !!artist && params.profile === scope;
  const owns = useMemo(() => captureLyricOwner(profile),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, auth, offline, source]);
  const key = JSON.stringify([scope, folderKey, artistRadioKey(artist, artistId)]);
  const cacheKey = ['artist-radio-saved', profile, key];
  const mine = () => owns() && recommendationProfileScope() === scope
    && JSON.stringify(enabledFolderIds(auth)?.sort() ?? []) === folderKey;
  const cache = useQuery({
    queryKey: cacheKey,
    enabled: valid && focused,
    queryFn: async ({ signal }) => {
      const snapshot = await readArtistRadio(profile, key, () => !signal.aborted && mine());
      return { ...snapshot, stale: Date.now() - snapshot.refreshedAt > ARTIST_RADIO_AGE };
    },
    staleTime: 10 * 60_000,
  });
  const cached = cache.data;
  const stale = cached?.stale ?? true;
  const canGenerate = !offline || !auth && !!source;
  const fresh = useQuery({
    queryKey: ['artist-radio-tracks', profile, key, offline],
    enabled: valid && focused && canGenerate && cache.isFetched && stale,
    queryFn: async ({ signal }) => {
      const current = () => !signal.aborted && mine();
      if (!current()) throw new Error('Radio profile changed');
      const fallback = () => getTopSongs(artist, 24, artistId);
      const [own, similar, related] = await Promise.all([
        auth && folders?.length ? searchSongs(artist, 50).then((tracks) => tracks.filter((song) =>
          artistId && song.artistId ? song.artistId === artistId : song.artist?.trim().toLowerCase() === artist.toLowerCase()))
          : fallback(),
        auth && !offline && !folders?.length && seedId ? getSimilarSongs(seedId, 24).catch(() => EMPTY) : EMPTY,
        auth && !offline && !folders?.length && seedId && artistId
          ? getArtistInfo(artistId).then((info) => info.similarArtists).catch(() => []) : [],
      ]);
      if (!current()) throw new Error('Radio profile changed');
      const classify = currentContentClassifier();
      const tracks = artistRadioTracks(own, similar, { related, eligible: (song) => classify(song) === 'music' && !isDislikedSong(song) });
      if (tracks.length) await saveArtistRadio(profile, key, tracks, current);
      if (!current()) throw new Error('Radio profile changed');
      if (tracks.length) client.setQueryData(cacheKey, { tracks, refreshedAt: Date.now(), stale: false });
      return tracks;
    },
    staleTime: ARTIST_RADIO_AGE,
    retry: false,
  });
  const tracks = valid ? fresh.data?.length ? fresh.data : cached?.tracks ?? EMPTY : EMPTY;
  const songs = useMemo(() => {
    const allowed = disliked.size ? tracks.filter((song) => !isDislikedSong(song)) : tracks;
    return auth && offline ? markUnplayableOffline(allowed) : allowed;
  },
    // Reading the download index recomputes playability when a download finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [auth, offline, tracks, files, disliked]);
  const title = artist ? t('Radio for {artist}', { artist }) : t('Artist radios');
  const sourceHref = `/artist-radio?profile=${encodeURIComponent(scope)}&artist=${encodeURIComponent(artist)}`
    + (artistId ? `&artistId=${encodeURIComponent(artistId)}` : '') + (seedId ? `&seedId=${encodeURIComponent(seedId)}` : '');
  const checking = valid && (cache.isFetching || fresh.isFetching || canGenerate && !cache.isFetched);

  return <TrackListView title={title} playlistPresentation playbackSourceHref={sourceHref} songs={songs}
    meta={songsLabel(songs.length, language)} coverUri={songs[0] ? songCoverUrl(songs[0], COVER.card) : undefined}
    currentId={currentId} showArtwork searchable
    addAction={valid && canGenerate ? { label: t('Refresh radio'), icon: 'refresh', onPress: () => {
      if (!checking && mine()) void fresh.refetch();
    } } : undefined}
    footer={fresh.isError && songs.length ? <Text style={{ color: colors.textSecondary, padding: spacing.lg }}>
      {t('Could not refresh the radio. Your saved tracks are kept.')}
    </Text> : undefined}
    emptyState={checking ? <ActivityIndicator style={{ margin: spacing.lg }} color={colors.accent} />
      : <EmptyState icon="radio-outline" title={t(fresh.isError ? 'Could not load the radio' : 'No tracks available for this radio')} />}
    onPlay={async (start, options) => {
      const intent = ++playIntent.current;
      const current = () => intent === playIntent.current && navigation.isFocused() && valid && mine();
      try {
        const ready = await resolveRecommendationQueue(songs, start, currentRecommendationSongs, current);
        if (!current()) return;
        if (!ready) { useToast.getState().show(t("Couldn't load songs.")); return; }
        return usePlayerStore.getState().playQueue(ready.songs, ready.index, title, sourceHref, options);
      } catch { if (current()) useToast.getState().show(t("Couldn't load songs.")); }
    }} />;
}
