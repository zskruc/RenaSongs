import { useMemo } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import Animated from 'react-native-reanimated';
import { HomeArtistRankRow } from '@/components/discovery/HomeArtistRankRow';
import { SettingsPage } from '@/components/SettingsUI';
import { GlassPressable } from '@/components/glass';
import { useHomeArtistRanks } from '@/hooks/useHomeArtistRanks';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { listPerf } from '@/lib/listPerf';
import { spacing, useTheme } from '@/theme';

export default function HomeTopArtists() {
  const t = useT(), theme = useTheme();
  const query = useHomeArtistRanks();
  const dockScroll = useLiquidDockScrollHandler();
  const sidePadding = useListPadding(spacing.lg);
  const bottomPadding = useScreenBottomPadding();
  const artists = useMemo(() => {
    const seen = new Set<string>();
    return query.data?.pages.flatMap((page) => page.filter((artist) => {
      if (seen.has(artist.key)) return false;
      seen.add(artist.key); return true;
    })) ?? [];
  }, [query.data]);
  const retry = <GlassPressable variant="subtle" style={{ alignSelf: 'center', padding: spacing.md }}
    onPress={() => { void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch()); }}>
    <Text style={{ color: theme.accent }}>{t('Try again')}</Text>
  </GlassPressable>;
  return <SettingsPage title={t('Most played artists')}>
    <Animated.FlatList {...listPerf} data={artists} keyExtractor={(item) => item.key}
      renderItem={({ item, index }) => <HomeArtistRankRow item={item} index={index} />}
      onScroll={dockScroll} scrollEventThrottle={16}
      contentContainerStyle={{ paddingHorizontal: sidePadding, paddingBottom: bottomPadding }}
      onEndReachedThreshold={0.75} onEndReached={() => {
        if (query.hasNextPage && !query.isFetching && !query.isFetchNextPageError) void query.fetchNextPage();
      }}
      ListEmptyComponent={query.isPending ? <ActivityIndicator style={{ marginTop: spacing.xl }} color={theme.accent} />
        : query.isError ? retry : <Text style={{ color: theme.textSecondary, textAlign: 'center', padding: spacing.lg }}>
          {t('No artists in your listening history yet')}
        </Text>}
      ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator color={theme.accent} /> : query.isFetchNextPageError ? retry : null}
    />
  </SettingsPage>;
}
