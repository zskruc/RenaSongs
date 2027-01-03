import { useQuery } from '@tanstack/react-query';
import { Link } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { memo, useMemo, useRef, useState } from 'react';
import { listAddedChannels, podcastCover, queueEpisode } from '@/api/podcasts';
import { isManualOffline } from '@/api/netGate';
import { useFavoritePodcasts, type FavoritePodcastItem } from '@/hooks/useFavoritePodcasts';
import { useLibraryPullRefresh } from '@/hooks/useLibraryPullRefresh';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';
import { useScrollTopOnReselect } from '@/hooks/useScrollTopOnReselect';
import { useT } from '@/i18n';
import { matches, sortItems } from '@/lib/librarySort';
import { listPerf } from '@/lib/listPerf';
import { hashKey } from '@/lib/localLibrary';
import { guardDownloadedRead } from '@/lib/downloadedBrowse';
import { downloadedPodcastChannelIds } from '@/lib/podcastDb';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useSettings } from '@/store/settings';
import { getPodcastEpisodeFiles, usePodcastDownloads, usePodcastEpisodeDownloaded } from '@/store/podcastDownloads';
import { useToast } from '@/store/toast';
import { colors, fontSize, spacing, themed, useTheme } from '@/theme';
import { Cover } from './Cover';
import { DownloadedFavoritesFilter } from './DownloadedFavoritesFilter';
import { EmptyState } from './EmptyState';
import { Message } from './Message';
import { openPodcastEpisodeMenu, openPodcastMenu } from './PodcastMenuSheet';

const EMPTY_FILES: Record<string, string> = {};

const FavoritePodcastRow = memo(function FavoritePodcastRow({ item, profile, offline }: {
  item: FavoritePodcastItem; profile: string; offline: boolean;
}) {
  const t = useT();
  const episode = item.episode;
  const downloaded = usePodcastEpisodeDownloaded(profile, offline && episode ? item.id : undefined);
  const row = <Pressable style={[styles.row, offline && !!episode && !downloaded && { opacity: 0.4 }]}
    onPress={episode ? () => {
      if (profileScopeId() !== profile) return;
      if (isManualOffline() && !getPodcastEpisodeFiles(profile)[item.id]) useToast.getState().show(t('Not available offline'));
      else queueEpisode(episode, item.channel);
    } : undefined}
    onLongPress={() => {
      if (profileScopeId() !== profile) return;
      if (episode) openPodcastEpisodeMenu(item.channel, episode);
      else openPodcastMenu(item.channel);
    }}>
    <Cover uri={podcastCover(item.channel)} size={56} />
    <View style={styles.info}><Text style={styles.title} numberOfLines={1}>{item.name}</Text>
      <Text style={styles.subtitle} numberOfLines={1}>{item.by ?? t('Podcast')}</Text></View>
  </Pressable>;
  return episode ? row : <Link href={item.href} asChild>{row}</Link>;
});

export function PodcastLibrary({ query = '', favoritesOnly = true, inLibraryTab }: {
  query?: string; favoritesOnly?: boolean; inLibraryTab?: boolean;
}) {
  const listRef = useRef<FlatList<FavoritePodcastItem>>(null);
  useScrollTopOnReselect(inLibraryTab ? 'library' : undefined, listRef);
  useTheme(); const t = useT(), scroll = useLiquidDockScrollHandler(), bottom = useScreenBottomPadding();
  const padding = useListPadding(spacing.lg), sort = useSettings((state) => state.librarySort);
  const profile = useAuthStore(() => profileScopeId());
  const [filterProfile, setFilterProfile] = useState<string>();
  const onlyDownloaded = filterProfile === profile;
  const favorites = useFavoritePodcasts(onlyDownloaded, favoritesOnly);
  const catalog = useQuery({
    queryKey: ['podcastChannels', profile],
    queryFn: () => guardDownloadedRead(listAddedChannels, profile),
    enabled: !favoritesOnly,
  });
  const hidden = useSettings((state) => state.hideUnavailableOffline);
  const profileHash = hashKey(profile);
  const downloads = useQuery({
    queryKey: ['podcastDownloads', profile, 'channels'],
    queryFn: () => guardDownloadedRead(() => downloadedPodcastChannelIds(profileHash), profile),
    enabled: !favoritesOnly && onlyDownloaded,
  });
  const activeQueries = favoritesOnly ? [favorites.channels, favorites.episodes] : onlyDownloaded ? [catalog, downloads] : [catalog];
  const pull = useLibraryPullRefresh(...activeQueries);
  const isLoading = activeQueries.some((query) => query.isLoading);
  const isError = activeQueries.some((query) => query.isError);
  const offline = useAuthStore((state) => state.offline && !state.autoOffline);
  const files = usePodcastDownloads((state) => hidden && offline && state.scope === profileHash ? state.files : EMPTY_FILES);
  const catalogItems = useMemo<FavoritePodcastItem[]>(() => {
    if (favoritesOnly) return [];
    return (catalog.data ?? []).filter((channel) => !onlyDownloaded || downloads.data?.has(channel.id))
      .map((channel) => ({ kind: 'podcast', id: channel.id, name: channel.title, by: channel.author,
        href: `/podcast/${channel.id}`, recent: channel.listenedAt, added: channel.addedAt, channel }));
  }, [favoritesOnly, catalog.data, onlyDownloaded, downloads.data]);
  const items = favoritesOnly ? favorites.items : catalogItems;
  const rows = useMemo(() => sortItems(items.filter((item) => matches(query, item.name, item.by)
    && !(hidden && offline && item.episode && !files[item.id])), sort, (item) => item.name,
  (item) => sort === 'recent' ? item.recent : item.added), [items, query, sort, hidden, offline, files]);
  return <Animated.FlatList ref={listRef} {...listPerf} data={rows} keyExtractor={(item) => `${item.kind}:${item.id}`}
    contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: bottom, gap: spacing.md }}
    onScroll={scroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
    ListHeaderComponent={<DownloadedFavoritesFilter enabled={onlyDownloaded}
      onToggle={() => setFilterProfile(onlyDownloaded ? undefined : profile)} />}
    refreshControl={<RefreshControl {...pull} tintColor={colors.accent} />}
    renderItem={({ item }) => <FavoritePodcastRow item={item} profile={profile} offline={offline} />}
    ListEmptyComponent={isLoading
      ? <ActivityIndicator style={{ marginTop: spacing.lg }} color={colors.accent} />
      : isError
        ? <Message text={t("Couldn't load your library.")} onRetry={() => void pull.onRefresh()} />
        : query ? <EmptyState icon="search-outline" title={t('No results')} />
        : onlyDownloaded ? <EmptyState icon="arrow-down-circle-outline"
          title={favoritesOnly ? t('No downloaded favorites') : t('Nothing here is downloaded')} />
        : <EmptyState icon="headset-outline" title={favoritesOnly ? t('No favorite podcasts') : t('No podcasts')}
          subtitle={favoritesOnly ? t('Favorite shows or episodes to see them here.') : undefined} />} />;
}
const styles = themed((color) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64 },
  info: { flex: 1 }, title: { color: color.text, fontSize: fontSize.md, fontWeight: '500' },
  subtitle: { color: color.textSecondary, fontSize: fontSize.xs, marginTop: 3 },
}));
