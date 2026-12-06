import { useQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { COVER, coverArtUrl } from '@/api/data';
import { isManualOffline } from '@/api/netGate';
import { podcastCover, queueEpisode } from '@/api/podcasts';
import { Cover } from '@/components/Cover';
import { HomeShelfGrid } from '@/components/discovery/HomeShelfGrid';
import Icon from '@/components/Icon';
import { openPodcastEpisodeMenu } from '@/components/PodcastMenuSheet';
import { useDominantColor } from '@/hooks/useDominantColor';
import { useT } from '@/i18n';
import { formatDuration, formatTotalDuration } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { listPerf } from '@/lib/listPerf';
import { NEXT_PODCAST_EPISODE_LIMIT } from '@/lib/homeShelfLimits';
import { hashKey } from '@/lib/localLibrary';
import { listNextPodcastEpisodes, type PodcastLibraryEpisode } from '@/lib/podcastDb';
import { podcastListeningState } from '@/lib/podcastLibrary';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { getPodcastEpisodeFiles, usePodcastEpisodeDownloaded } from '@/store/podcastDownloads';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { spacing, useTheme } from '@/theme';

const episodeKey = (item: PodcastLibraryEpisode) => item.episode.id;

const EpisodeCard = memo(function EpisodeCard({ item, profile, width, row }: {
  item: PodcastLibraryEpisode; profile: string; width?: number; row?: boolean;
}) {
  const { episode, channel } = item;
  const { text, textSecondary } = useTheme();
  const t = useT();
  const language = useSettings((state) => state.language);
  const downloaded = usePodcastEpisodeDownloaded(profile, episode.id);
  const cover = coverArtUrl(podcastCover(channel), COVER.thumb);
  const shade = useDominantColor(cover);
  const highlights = useDominantColor(cover, true);
  const listening = podcastListeningState(episode, item);
  const date = episode.publishedAt ? new Date(episode.publishedAt).toLocaleDateString(language) : '';
  const length = listening.remaining !== undefined && listening.inProgress
    ? t('{time} left', { time: formatDuration(listening.remaining) })
    : formatTotalDuration(listening.duration);
  const meta = [date, length].filter(Boolean).join(' · ');

  return <Pressable accessibilityRole="button" accessibilityLabel={`${episode.title} · ${channel.title}`}
    onPress={() => {
      if (profileScopeId() !== profile) return;
      if ((isManualOffline() || !episode.url) && !getPodcastEpisodeFiles(profile)[episode.id]) {
        useToast.getState().show(t('Not available offline'));
        return;
      }
      haptic('light');
      queueEpisode(episode, channel);
    }}
    onLongPress={() => {
      if (profileScopeId() !== profile) return;
      haptic('light');
      openPodcastEpisodeMenu(channel, episode);
    }}
    style={({ pressed }) => [{ width }, pressed && { opacity: .7 }]}>
    <LinearGradient colors={[highlights, shade]} style={[styles.card, row && styles.row]}>
      <View style={styles.heading}>
        <Cover uri={cover} size={row ? 48 : 34} placeholderIcon="headset-outline" />
        {!row ? <Text style={[styles.show, { color: textSecondary }]} numberOfLines={1}>{channel.title}</Text> : null}
      </View>
      <View style={styles.copy}>
        <Text style={[styles.title, { color: text }]} numberOfLines={2}>{episode.title}</Text>
        {row ? <Text style={{ color: textSecondary }} numberOfLines={1}>{channel.title}</Text> : null}
        <Text style={[styles.notes, { color: textSecondary }]} numberOfLines={row ? 1 : 4}>
          {meta ? <Text style={styles.metadata}>{meta}{episode.description && !row ? '  ' : ''}</Text> : null}
          {!row ? episode.description : null}
        </Text>
      </View>
      <View style={[styles.actions, row && { flexDirection: 'column' }]}>
        <Icon name="play" size={18} color={text} />
        {downloaded ? <Icon name="arrow-down-circle" size={16} color={textSecondary} /> : null}
        {!row && listening.inProgress ? <View style={[styles.progress, { backgroundColor: textSecondary + '30' }]} accessible={false}>
          <View style={{ height: 3, width: `${listening.fraction * 100}%`, backgroundColor: text }} />
        </View> : null}
      </View>
    </LinearGradient>
  </Pressable>;
});

export function NextPodcastEpisodeShelf({ title, limit, cardWidth, rows, gridRows, renderShelf }: {
  title: string; limit?: number; cardWidth: number; rows: boolean; gridRows?: 1 | 2 | 3;
  renderShelf(content: ReactNode, title: string): ReactNode;
}) {
  const profile = useAuthStore(() => profileScopeId());
  const offline = useAuthStore((state) => state.offline && !state.autoOffline);
  const { data } = useQuery({
    queryKey: ['podcastNextEpisodes', profile, offline, limit ?? NEXT_PODCAST_EPISODE_LIMIT],
    queryFn: () => listNextPodcastEpisodes(hashKey(profile), offline, limit),
    staleTime: 30_000,
  });
  if (!data?.length) return null;

  const width = Math.max(gridRows ? 148 : 210, cardWidth);
  const card = (item: PodcastLibraryEpisode) => <EpisodeCard profile={profile} item={item} width={width} />;
  return renderShelf(rows
    ? <View style={styles.items}>{data.map((item) => <EpisodeCard row key={episodeKey(item)} profile={profile} item={item} />)}</View>
    : gridRows
      ? <HomeShelfGrid items={data} rows={gridRows} cardWidth={width} keyFor={episodeKey} renderCard={card} />
      : <FlatList {...listPerf} horizontal data={data} keyExtractor={episodeKey}
        showsHorizontalScrollIndicator={false} contentContainerStyle={styles.items} renderItem={({ item }) => card(item)} />, title);
}

const styles = StyleSheet.create({
  items: { paddingHorizontal: spacing.lg, gap: spacing.md },
  card: { alignSelf: 'stretch', padding: 12, height: 200, borderRadius: 18, gap: 8, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', height: 88, gap: 12 },
  heading: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  show: { flex: 1, fontSize: 12, fontWeight: '600' },
  copy: { flex: 1, gap: 4 },
  title: { fontSize: 15, lineHeight: 19, fontWeight: '700' },
  notes: { fontSize: 12, lineHeight: 16 },
  metadata: { fontWeight: '600' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  progress: { flex: 1, height: 3, borderRadius: 2, overflow: 'hidden' },
});
