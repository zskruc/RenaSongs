import { useNavigation, useRouter, type NativeStackNavigationProp } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Clipboard, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CommentSheetGrip } from '../../modules/liquid-glass';

import { COVER, songCoverUrl } from '@/api/data';
import { Cover } from '@/components/Cover';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import Icon from '@/components/Icon';
import { MenuMorphItem } from '@/components/MenuMorphItem';
import { MenuTriggerPressable } from '@/components/MenuTriggerPressable';
import { CommentMaterial, CommentSkeleton } from '@/components/primuse/CommentMaterial';
import { CommentRow } from '@/components/primuse/CommentRow';
import { SheetModal } from '@/components/SheetModal';
import { usePrimuseAlbumPalette } from '@/hooks/usePrimuseAlbumPalette';
import { useSongCommentFeed } from '@/hooks/useSongCommentFeed';
import { useT, type TFunction } from '@/i18n';
import { commentPalette, compactCommentCount, type CommentPalette } from '@/lib/commentPresentation';
import type { CommentReply, SongComment } from '@/lib/songComments';
import { useSettings } from '@/store/settings';
import { useSongComments } from '@/store/songComments';
import { useToast } from '@/store/toast';
import { fontSize, spacing, themed, useTheme, useThemeMode } from '@/theme';

type Feed = ReturnType<typeof useSongCommentFeed>;
type Entry = SongComment | CommentReply;
type Menu = 'servers' | Entry;

function displayName(item: Entry, t: TFunction) {
  return item.authorName && item.authorName !== 'Anonymous' ? item.authorName : t('Anonymous');
}

// Layout reference: Primuse iOS SongCommentsView & SongCommentsStream (74ad58d).
// Keep the sort control mounted when the feed changes or its first page loads.
function SortPill({ feed, palette }: { feed: Feed; palette: CommentPalette }) {
  const t = useT();
  const offset = useSharedValue(feed.sort === 'hot' ? 0 : 1);
  const first = useSharedValue(0);
  const second = useSharedValue(0);
  useEffect(() => {
    offset.set(withSpring(feed.sort === 'hot' ? 0 : 1, { duration: 240, dampingRatio: 0.86 }));
  }, [feed.sort, offset]);
  const slider = useAnimatedStyle(() => ({
    width: first.get() + (second.get() - first.get()) * offset.get(),
    transform: [{ translateX: (first.get() + 2) * offset.get() }],
  }));
  return <View style={[styles.segments, { backgroundColor: palette.subtle }]}>
    <Animated.View pointerEvents="none" style={[styles.slider, { backgroundColor: palette.highlight }, slider]} />
    {(['hot', 'latest'] as const).map((value) => <Pressable key={value} accessibilityRole="tab"
      onLayout={(event) => (value === 'hot' ? first : second).set(event.nativeEvent.layout.width)}
      accessibilityState={{ selected: value === feed.sort }} hitSlop={{ top: 5, bottom: 5 }}
      onPress={() => { if (feed.sort !== value) feed.setSort(value); }}
      style={({ pressed }) => [styles.segment, pressed && styles.pressed]}>
      <Text numberOfLines={1} style={[styles.sort, { color: value === feed.sort ? palette.primary : palette.secondary },
        value === feed.sort && styles.chosen]}>{value === 'hot' ? t('Top::comments') : t('Latest::comments')}</Text>
    </Pressable>)}
  </View>;
}

function SectionTitle({ hot, palette }: { hot: boolean; palette: CommentPalette }) {
  const t = useT();
  return <View style={styles.label}>
    <Icon name={hot ? 'flame' : 'chatbox-ellipses-outline'} size={14} color={hot ? palette.orange : palette.secondary} />
    <Text accessibilityRole="header" style={[styles.section, { color: palette.primary }]}>{hot ? t('Top comments') : t('All comments')}</Text>
  </View>;
}

export default function SongCommentsScreen() {
  const feed = useSongCommentFeed();
  const router = useRouter();
  // As in Primuse, leave the sheet before managing services. A covered
  // form sheet can be detached on Android and lose its private song session.
  const settings = () => router.replace('/settings/comments');
  const { song, data, error, loading, offline, paging, refreshing } = feed;
  const t = useT(), theme = useTheme();
  const language = useSettings((s) => s.language);
  // The full-screen AMLL player uses light controls even with a light app
  // theme. Its sheet should inherit that appearance until settings take focus.
  const amll = useSettings((s) => s.playerPresentation === 'amll');
  const dark = useThemeMode() === 'dark' || (feed.fromPlayer && amll);
  const palette = useMemo(() => commentPalette(dark, theme.accent), [dark, theme.accent]);
  const uri = song ? songCoverUrl(song, COVER.thumb) : undefined;
  const artwork = usePrimuseAlbumPalette(uri, offline, 0.087);
  const { bottom } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [sheetWidth, setSheetWidth] = useState(width);
  const wide = sheetWidth >= 700 && height >= 480;
  const listKey = JSON.stringify([song?.id, feed.sort, feed.selectedId, feed.server?.id]);
  const allServers = useSongComments((s) => s.servers);
  const ready = useSongComments((s) => s.hydrated);
  const storeError = useSongComments((s) => s.error);
  const servers = allServers.filter((s) => s.enabled);
  const selected = servers.find((s) => s.id === feed.selectedId);
  const toast = useToast((s) => s.show);
  const dragged = useRef<string | undefined>(undefined);
  // Android's form sheet uses the first nested scroller it finds. At half
  // height both the list and its SwipeRefreshLayout must yield to the sheet,
  // even with too few comments to make the list scroll. Do not change owners
  // in the middle of a drag or a snap back to the previous detent.
  const navigation = useNavigation<NativeStackNavigationProp<{ 'song-comments': { session?: string } }>>();
  const [canScroll, setCanScroll] = useState(Platform.OS !== 'android');
  useLayoutEffect(() => {
    if (Platform.OS !== 'android') return;
    return navigation.addListener('sheetDetentChange', ({ data: { index, stable } }) => {
      if (!stable || index < 0) return;
      if (index === 0) dragged.current = undefined;
      setCanScroll(index > 0);
    });
  }, [navigation]);
  const sheet = useRef<() => void>(() => {});
  const [menu, setMenu] = useState<Menu>('servers');
  const [blocking, setBlocking] = useState<Entry>();
  const open = useCallback((target: Menu) => { setMenu(target); sheet.current(); }, []);
  const copy = async (item: Entry) => {
    try {
      if (Platform.OS === 'web') await globalThis.navigator.clipboard.writeText(item.content);
      else Clipboard.setString(item.content);
      toast(t('Copied'));
    } catch { toast(t("Couldn't copy the comment")); }
  };
  const moderate = async (item: Entry, block: boolean) => {
    try {
      if (block) await feed.block(item);
      else if ('replies' in item) await feed.hide(item);
      toast(block ? t('User blocked') : t('Comment hidden'));
    } catch { toast(t("Couldn't save the change")); }
  };

  const hotCount = data?.hotComments.length ?? 0;
  const rows = useMemo(() => data ? [...data.hotComments, ...data.comments] : [], [data]);
  const configured = ready && !storeError && servers.length > 0;
  const active = configured && !!song && !offline && error !== 'unavailable';
  const canLoad = active && !paging && !refreshing && !loading && !feed.stoppedAtLimit && !!data?.hasMore;
  const retry = { label: t('Retry'), onPress: feed.refresh };
  const spinner = <ActivityIndicator style={styles.spinner} color={palette.accent} accessibilityLabel={t('Loading…')} />;
  const empty = () => {
    if (storeError) return <EmptyState ink={palette} icon="alert-circle" title={t("Couldn't read comment settings")}
      action={{ label: t('Comment settings'), onPress: settings }} />;
    if (!ready) return <CommentSkeleton palette={palette} />;
    if (!configured) return <EmptyState ink={palette} icon="chatbubbles-outline" title={t('No comment service enabled')}
      subtitle={t('Add or enable a service to read comments about this song.')}
      action={{ label: t('Set up comments'), onPress: settings }} />;
    if (offline) return <EmptyState ink={palette} icon="cloud-offline-outline" title={t("You're offline")} subtitle={t('Go online to load song comments.')} />;
    if (loading || refreshing) return <CommentSkeleton palette={palette} />;
    if (!song || error === 'unavailable') return <EmptyState ink={palette} icon="musical-notes-outline"
      title={song ? t('Comments are unavailable for this track') : t('Choose a song first.')} />;
    if (error === 'request') return <EmptyState ink={palette} icon="alert-circle" title={t("Couldn't load comments")} action={retry} />;
    if (error === 'noMatch') return <EmptyState ink={palette} icon="search-outline" title={t('No match for this song')}
      subtitle={t('Try a different comment service.')} action={{ label: t('Comment services'), onPress: () => open('servers') }} />;
    if (data?.hasMore) return null;
    return <EmptyState ink={palette} icon="chatbubble-outline" title={t('No comments to show')} />;
  };
  const footer = () => {
    if (!active) return null;
    if (paging) return spinner;
    if (error === 'next' || error === 'request' && rows.length) return <View style={styles.footer}>
      <Text style={[styles.meta, { color: palette.secondary }]}>{t("Couldn't load comments")}</Text>
      <Pressable accessibilityRole="button" onPress={error === 'next' ? feed.loadMore : feed.refresh} style={styles.expand}>
        <Text style={[styles.link, { color: palette.accent }]}>{t('Retry')}</Text>
      </Pressable>
    </View>;
    if (feed.stoppedAtLimit) return <View style={styles.footer}>
      <Text style={[styles.meta, { color: palette.secondary }]}>{t('Showing the first {count} comments', { count: 500 })}</Text>
    </View>;
    if (canLoad) return <Pressable accessibilityRole="button" onPress={feed.loadMore} style={styles.loadMore}>
      <Text style={[styles.link, { color: palette.accent }]}>{t('Load more')}</Text>
    </Pressable>;
    return null;
  };


  const dismiss = <Pressable accessibilityRole="button" accessibilityLabel={t('Close')} onPress={() => router.back()}
    hitSlop={7} style={({ pressed }) => [styles.close, { backgroundColor: palette.chip }, pressed && styles.pressed]}>
    <Icon name="close" size={17} color={palette.secondary} />
  </Pressable>;
  const header = <>
    <View style={styles.header}>
      {song ? <View style={styles.shadow}>
        <Cover uri={uri} resetKey={song.id} size={40} style={styles.art}
          onImageDisplay={artwork.onArtworkLoad} onImageError={artwork.onArtworkError} />
      </View> : null}
      <View style={[styles.flex, styles.heading]}>
        <View style={styles.label}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.primary }]} numberOfLines={1}>{t('Song comments')}</Text>
          {data?.total != null && data.total > 0 ? <View style={[styles.pill, { backgroundColor: palette.chip }]}>
            <Text style={[styles.count, { color: palette.secondary }]} accessibilityLabel={t('Song comments') + ' ' + data.total}>
              {compactCommentCount(data.total, language)}
            </Text>
          </View> : null}
        </View>
        {song ? <Text style={[styles.subtitle, { color: palette.secondary }]} numberOfLines={1}>
          {[song.title, song.artist].filter(Boolean).join(' · ')}
        </Text> : null}
      </View>
      {!wide && dismiss}
    </View>
    {configured && song ? <View style={styles.toolbar}>
      <SortPill feed={feed} palette={palette} />
      {servers.length > 1 ? <MenuTriggerPressable accessibilityRole="button" accessibilityLabel={t('Comment services')}
        accessibilityValue={{ text: selected?.name ?? feed.server?.name ?? t('Automatic') }}
        onPress={() => open('servers')} hitSlop={7}
        style={({ pressed }) => [styles.server, { backgroundColor: palette.chip }, pressed && styles.pressed]}>
        <Icon name="server-outline" size={13} color={palette.secondary} />
        <Text style={[styles.serverText, { color: palette.secondary }]} numberOfLines={1}>{selected?.name ?? feed.server?.name ?? t('Automatic')}</Text>
        <Icon name="chevron-expand" size={12} color={palette.secondary} />
      </MenuTriggerPressable> : <Pressable accessibilityRole="button" accessibilityLabel={t('Comment settings')}
        onPress={settings} hitSlop={8} style={({ pressed }) => [styles.manage, { backgroundColor: palette.chip }, pressed && styles.pressed]}>
        <Icon name="options-outline" size={16} color={palette.secondary} />
      </Pressable>}
    </View> : null}
    <View style={[styles.divider, { backgroundColor: palette.divider }]} />
  </>;

  const list = (leading: boolean) => {
    const items = wide ? (leading ? data?.hotComments : data?.comments) ?? [] : rows;
    const showHot = hotCount > 0 && (!wide || leading);
    const canRefresh = canScroll && !leading && active && !loading && !paging;
    // Keep the native refresh wrapper mounted across detents and pagination.
    // Removing it replaces the Android ScrollView and resets the reading position.
    const refreshControl = Platform.OS === 'android' && (CommentSheetGrip || canScroll) && !leading
      ? <RefreshControl enabled={canRefresh} refreshing={refreshing} onRefresh={canRefresh ? feed.refresh : undefined} />
      : undefined;
    // SwipeRefreshLayout is already a nested child. Chaining the inner list
    // as well forwards downward pre-scroll as if the list were at row zero,
    // so the sheet collapses instead of scrolling back to earlier comments.
    const nested = canScroll && !refreshControl;
    return <FlatList key={listKey} data={items} keyExtractor={(item) => item.id}
      scrollEnabled={canScroll} nestedScrollEnabled={nested}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: bottom + 28 }}
      refreshing={!leading && refreshing} onRefresh={canRefresh ? feed.refresh : undefined} refreshControl={refreshControl}
      onScrollBeginDrag={() => { if (canScroll && !leading) dragged.current = listKey; }}
      onEndReachedThreshold={0.45}
      onEndReached={() => {
        if (!canScroll || leading || dragged.current !== listKey || !canLoad || error) return;
        dragged.current = undefined;
        feed.loadMore();
      }}
      initialNumToRender={7} maxToRenderPerBatch={6} windowSize={7}
      ListEmptyComponent={leading ? null : empty()} ListFooterComponent={leading ? null : footer()}
      renderItem={({ item, index }) => <>
        {showHot && (index === 0 || index === hotCount) ? <View style={styles.sectionBar}>
          <SectionTitle hot={index === 0} palette={palette} />
        </View> : null}
        <CommentRow item={item} offline={offline} language={language} open={open}
          divider={index < items.length - 1} palette={palette} />
      </>} />;
  };

  const gripStyle = [styles.handle, { backgroundColor: dark ? '#ffffff54' : '#10101442' }];
  return <View style={styles.surface} onLayout={(event) => setSheetWidth(event.nativeEvent.layout.width)}>
    <CommentMaterial artwork={artwork} dark={dark} />
    {Platform.OS === 'android' && (CommentSheetGrip
      ? <CommentSheetGrip style={gripStyle} collapsed={!canScroll} importantForAccessibility="no-hide-descendants" />
      : <View pointerEvents="none" style={gripStyle} />)}
    {wide ? <View style={styles.columns}>
      <View style={{ width: Math.max(320, Math.min(420, sheetWidth * 0.44)) }}>{header}{list(true)}</View>
      <View style={[styles.rule, { backgroundColor: palette.divider }]} />
      <View style={styles.flex}>
        <View style={styles.trailing}>
          {configured ? <SectionTitle hot={false} palette={palette} /> : <View />}{dismiss}
        </View>
        {list(false)}
      </View>
    </View> : <>{header}{list(false)}</>}
    <SheetModal openRef={sheet}>
      {(close) => menu === 'servers' ? <>
        <Text style={styles.menuTitle}>{t('Comment services')}</Text>
        {[{ id: undefined, name: t('Automatic') }, ...servers].map((server) => (
          <MenuMorphItem key={server.id ?? ''} style={({ pressed }) => [styles.menuAction, pressed && styles.pressed]} selected={server.id === feed.selectedId}
            onPress={() => close(() => feed.selectServer(server.id))}>
            <Text style={styles.actionText}>{server.name}</Text>
            {server.id === feed.selectedId ? <Icon name="checkmark" size={20} color={theme.accent} /> : null}
          </MenuMorphItem>
        ))}
        <MenuMorphItem style={({ pressed }) => [styles.menuAction, pressed && styles.pressed]} onPress={() => close(settings)}>
          <Icon name="settings-outline" size={19} color={theme.text} />
          <Text style={styles.actionText}>{t('Comment settings')}</Text>
        </MenuMorphItem>
      </> : <>
        <Text style={styles.menuTitle} numberOfLines={1}>{displayName(menu, t)}</Text>
        <MenuMorphItem style={({ pressed }) => [styles.menuAction, pressed && styles.pressed]} onPress={() => close.select(() => void copy(menu))}>
          <Icon name="duplicate" size={19} color={theme.text} />
          <Text style={styles.actionText}>{t('Copy text')}</Text>
        </MenuMorphItem>
        {'replies' in menu ? <MenuMorphItem style={({ pressed }) => [styles.menuAction, pressed && styles.pressed]} onPress={() => close(() => void moderate(menu, false))}>
          <Icon name="eye-off-outline" size={19} color={theme.text} />
          <Text style={styles.actionText}>{t('Hide comment')}</Text>
        </MenuMorphItem> : null}
        {menu.authorID || menu.authorName.trim() && menu.authorName !== 'Anonymous' ? <MenuMorphItem style={({ pressed }) => [styles.menuAction, pressed && styles.pressed]} onPress={() => close(() => setBlocking(menu))}>
          <Icon name="ban-outline" size={19} color={theme.text} />
          <Text style={styles.actionText}>{t('Block user')}</Text>
        </MenuMorphItem> : null}
      </>}
    </SheetModal>
    <Dialog visible={!!blocking} title={t('Block user')}
      message={t('Hide comments and replies from {name} on this device?', { name: blocking ? displayName(blocking, t) : '' })}
      confirmLabel={t('Block user')} destructive onCancel={() => setBlocking(undefined)}
      onConfirm={() => { if (blocking) void moderate(blocking, true); setBlocking(undefined); }} />
  </View>;
}

const styles = themed((c) => ({
  // Android's native sheet owns its top corners. A second clipPath on
  // the scrolling subtree can rasterize a screen-sized mask every frame.
  surface: { flex: 1, ...(Platform.OS === 'android' && CommentSheetGrip
    ? {} : { overflow: 'hidden' as const, borderTopLeftRadius: 28, borderTopRightRadius: 28 }) },
  handle: { position: 'absolute', alignSelf: 'center', top: 6, height: 5, width: 36, borderRadius: 3 },
  columns: { flex: 1, flexDirection: 'row' },
  trailing: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18, paddingBottom: 8 },
  rule: { width: StyleSheet.hairlineWidth },
  divider: { height: StyleSheet.hairlineWidth },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.55 },
  header: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 18, paddingBottom: 12 },
  shadow: { boxShadow: '0px 2px 5px rgba(0,0,0,0.16)', borderRadius: 9 },
  art: { borderRadius: 9 },
  heading: { gap: 2 },
  label: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 17, lineHeight: 21, fontWeight: '600', flexShrink: 1 },
  subtitle: { fontSize: 12, lineHeight: 16 },
  pill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 30 },
  count: { fontSize: 12, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  toolbar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingBottom: 10, justifyContent: 'space-between', gap: 10 },
  segments: { flexDirection: 'row', gap: 2, borderRadius: 40, padding: 3, maxWidth: '70%' },
  segment: { flexShrink: 1, paddingHorizontal: 12, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  slider: { position: 'absolute', start: 3, top: 3, bottom: 3, borderRadius: 40 },
  sort: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  chosen: { fontWeight: '600' },
  manage: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  server: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 30 },
  serverText: { fontSize: 12, fontWeight: '500', flexShrink: 1 },
  sectionBar: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 6 },
  section: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: fontSize.sm },
  expand: { paddingVertical: 12 },
  link: { fontSize: fontSize.sm, fontWeight: '600' },
  spinner: { margin: spacing.xl },
  footer: { alignItems: 'center', paddingTop: spacing.lg },
  loadMore: { alignItems: 'center', justifyContent: 'center', minHeight: 56 },
  menuTitle: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, color: c.textSecondary,
    fontSize: fontSize.sm, fontWeight: '600' },
  menuAction: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, minHeight: 48, gap: spacing.md,
    flexDirection: 'row', alignItems: 'center' },
  actionText: { flex: 1, color: c.text, fontSize: fontSize.md, fontWeight: '500' },
}));
