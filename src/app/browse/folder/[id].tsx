/**
 * Folder browsing for local music and Subsonic. Shows the contents of a
 * directory: subfolders (navigable) and songs. The root of a library uses
 * `getIndexes`; inner directories use `getMusicDirectory`. Reached from the
 * Library's "Folders" section (hidden by default).
 */
import Animated from 'react-native-reanimated';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import Icon from '@/components/Icon';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { GlassScreen as SafeAreaView } from '@/components/glass';

import { COVER, coverArtUrl, getFolderIndexes, getLocalMusicDirectorySongs, getMusicDirectoryPage, type Song } from '@/api/data';
import { Cover } from '@/components/Cover';
import { Message } from '@/components/Message';
import { TrackRow } from '@/components/TrackRow';
import { useT } from '@/i18n';
import { listPerf } from '@/lib/listPerf';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { colors, fontSize, spacing, SCREEN_BOTTOM_PADDING, themed, useTheme, tracking } from '@/theme';
import { BackChevron } from '@/components/BackChevron';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';

type Row =
  | { kind: 'dir'; id: string; name: string; year?: number; coverArt?: string }
  | { kind: 'song'; song: Song; index: number };

export default function FolderBrowseScreen() {
  const dockScroll = useLiquidDockScrollHandler();
  const bottomPad = useScreenBottomPadding();
  // Rows stop growing at a reading measure and centre themselves (#131).
  const listPad = useListPadding(spacing.lg);
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  useSettings((s) => s.appFont); // re-render when font changes
  const router = useRouter();
  const t = useT();
  const { id, name, root } = useLocalSearchParams<{ id: string; name?: string; root?: string }>();
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const profile = useAuthStore(profileScopeId);
  const localSource = useAuthStore((s) => s.auth ? null : s.offlineSource);
  const showListArtwork = useSettings((s) => s.showListArtwork);
  const playing = usePlayerStore(currentSong);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const isFocused = useIsFocused();
  const playbackRequest = useRef(0);

  const isRoot = root === '1';
  const directoryId = root === 'local' ? '' : id;
  // At the root, `id` is the library id ('root' = unfiltered).
  const musicFolderId = id === 'root' ? undefined : id;

  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetching, isFetchNextPageError } = useInfiniteQuery({
    queryKey: ['folder', profile, localSource, id, root],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (isRoot) {
        const dirs = await getFolderIndexes(musicFolderId);
        return { name: name ?? '', dirs, songs: [] as Song[], nextOffset: undefined };
      }
      return getMusicDirectoryPage(directoryId, pageParam);
    },
    getNextPageParam: (last) => last.nextOffset,
    enabled: canFetch && !!id,
  });

  const title = data?.pages[0]?.name || name || t('Folders');
  const songs = useMemo(() => data?.pages.flatMap((page) => page.songs) ?? [], [data]);
  const rows: Row[] = useMemo(() => [
    ...(data?.pages.flatMap((page) => page.dirs) ?? []).map((d) => ({
      kind: 'dir' as const,
      id: d.id,
      name: d.name,
      year: d.year,
      coverArt: d.coverArt,
    })),
    ...songs.map((song, index) => ({ kind: 'song' as const, song, index })),
  ], [data, songs]);
  useEffect(() => () => { playbackRequest.current++; }, [isFocused, id, localSource, profile]);

  async function playFolderSong(song: Song, index: number) {
    const request = ++playbackRequest.current;
    try {
      // Browse only the current page; expand to the full folder when the user
      // actually starts playback, so later tracks are still in the queue.
      const queue = localSource && hasNextPage ? await getLocalMusicDirectorySongs(directoryId) : songs;
      if (request !== playbackRequest.current) return;
      const start = queue === songs ? index : queue.findIndex((entry) => entry.id === song.id);
      if (start >= 0) void playQueue(queue, start, title, `/folder/${id}`);
    } catch {
      if (request === playbackRequest.current) useToast.getState().show(t("Couldn't load the folder."));
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <BackChevron />
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {localSource ? <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel={t('Reread embedded tags')}
          onPress={() => router.push({ pathname: '/metadata/bulk', params: {
            method: 'embedded', kind: 'folder', id, title, ...(root === 'local' ? { root: '1' } : {}),
          } })}><Icon name="pricetag-outline" size={23} color={colors.text} /></Pressable> : <View style={{ width: 26 }} />}
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : isError && !data ? (
        <Message text={t("Couldn't load the folder.")} onRetry={() => refetch()} />
      ) : (
        <Animated.FlatList
          onScroll={dockScroll}
          scrollEventThrottle={16}
          {...listPerf}
          data={rows}
          onEndReachedThreshold={0.45}
          onEndReached={() => { if (hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage(); }}
          keyExtractor={(item) => (item.kind === 'dir' ? `d:${item.id}` : `s:${item.song.id}`)}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: bottomPad, paddingHorizontal: listPad },
          ]}
          renderItem={({ item }) =>
            item.kind === 'dir' ? (
              <Pressable
                style={({ pressed }) => [styles.dirRow, pressed && styles.pressed]}
                onPress={() =>
                  router.push({
                    pathname: '/browse/folder/[id]',
                    params: { id: item.id, name: item.name },
                  })
                }
              >
                <Cover
                  uri={showListArtwork ? coverArtUrl(item.coverArt, COVER.thumb) : undefined}
                  size={44}
                  placeholderIcon="folder"
                />
                <View style={styles.dirInfo}>
                  <Text style={styles.dirName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  {item.year ? <Text style={styles.dirYear}>{item.year}</Text> : null}
                </View>
                <Icon name="chevron-forward" size={20} color={colors.textMuted} />
              </Pressable>
            ) : (
              <TrackRow
                song={item.song}
                isCurrent={playing?.id === item.song.id}
                showArtwork={showListArtwork}
                onPress={() => { void playFolderSong(item.song, item.index); }}
              />
            )
          }
          ListEmptyComponent={<Text style={styles.empty}>{t('This folder is empty.')}</Text>}
          ListFooterComponent={isFetchNextPageError
            ? <Message text={t("Couldn't load the folder.")} onRetry={() => fetchNextPage()} />
            : hasNextPage && isFetching ? <ActivityIndicator color={colors.accent} /> : null}
        />
      )}
    </SafeAreaView>
  );
}

const styles = themed((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  title: { flex: 1, color: colors.text, fontSize: fontSize.lg, letterSpacing: tracking.heading, fontWeight: '500', textAlign: 'center' },
  list: { paddingHorizontal: spacing.lg, paddingBottom: SCREEN_BOTTOM_PADDING },
  // Same rhythm as TrackRow so folders and songs line up when a directory
  // holds both.
  dirRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  pressed: { opacity: 0.6 },
  dirInfo: { flex: 1 },
  dirName: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  // The year of an album folder, under its name: the folder view sorts by it,
  // and until now there was no way to see it (#97).
  dirYear: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 2 },
  empty: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
}));
