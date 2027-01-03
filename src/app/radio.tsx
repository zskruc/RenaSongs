/**
 * Server radio stations.
 *
 * A screen of its own and, `embedded`, the Radio section of the Explore tab.
 */
import { GlassBackdrop, GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { router } from 'expo-router';
import { useDiscoveryPreferences } from '@/store/discoveryPreferences';
import { MediaCollectionFilter, matchesMediaCollection, type CollectionFilter } from '@/components/discovery/MediaCollectionFilter';
import { isManualOffline } from '@/api/netGate';
import { publicStreamUrl } from '@/lib/discoveryPreferences';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  FlatList,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useScrollTopOnReselect } from '@/hooks/useScrollTopOnReselect';
import Animated from 'react-native-reanimated';

import {
  createRadioStation,
  deleteRadioStation,
  getRadioStations,
  updateRadioStation,
  type RadioStation,
} from '@/api/backend';
import { COVER, coverArtUrl } from '@/api/data';
import { uploadCoverImage } from '@/api/navidrome';
import { Cover } from '@/components/Cover';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { Message } from '@/components/Message';
import { MenuGlassCardFrame, MenuGlassCardHeader } from '@/components/MenuGlassCard';
import { RadioEditSheet, type RadioEdit } from '@/components/RadioEditSheet';
import { useT } from '@/i18n';
import { usePopupMorphPresence } from '@/hooks/usePopupMorphPresence';
import { useAppleMusicStyle } from '@/hooks/useAppleMusicStyle';
import { appleMusicStyles } from '@/theme/appleMusic';
import { queryClient } from '@/lib/query';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { MAX_PINS, usePins } from '@/store/pins';
import { currentSong, usePlayerStore } from '@/store/player';
import { useToast } from '@/store/toast';
import { colors, fontSize, radius, SCREEN_BOTTOM_PADDING, spacing, themed, useTheme, tracking } from '@/theme';
import { BackChevron } from '@/components/BackChevron';
import { BrowseFrame, useSearchBox, type BrowserProps } from '@/components/BrowseFrame';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';
import { listPerf } from '@/lib/listPerf';
import { resolveStationPlayback } from '@/lib/radioStationPlayback';

const EMPTY_EDIT: RadioEdit = { name: '', streamUrl: '', homePageUrl: '' };

/** Stations from which the list stops being read at a glance. */
const SEARCH_FROM = 8;

export default function RadioScreen() {
  return <RadioBrowser />;
}

export function RadioBrowser(props: BrowserProps) {
  useAuthStore((state) => state.auth); useAuthStore((state) => state.offlineSource);
  return <RadioBrowserContent key={profileScopeId()} {...props} />;
}
function RadioBrowserContent({ embedded, actionRef, searchOpen }: BrowserProps) {
  const listRef = useRef<FlatList<RadioStation>>(null);
  useScrollTopOnReselect(embedded ? 'explore' : undefined, listRef);
  const appleMusic = useAppleMusicStyle();
  const dockScroll = useLiquidDockScrollHandler();
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const bottomPad = useScreenBottomPadding();
  // Rows stop growing at a reading measure and centre themselves (#131).
  const listPad = useListPadding(spacing.lg);
  const t = useT();
  const local = useDiscoveryPreferences();
  const owns = captureLyricOwner(local.profile);
  const [collection, setCollection] = useState<CollectionFilter>({});
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const playingId = usePlayerStore((s) => currentSong(s)?.id);
  const toast = useToast((s) => s.show);

  // Jellyfin doesn't manage stations; offline mode doesn't reach the server.
  const canManage = !!auth && auth.serverType !== 'jellyfin' && !offline;
  // Covers go through Navidrome's own API, so only there can they be changed.
  const canEditCover = canManage && auth.serverType === 'navidrome';

  // `editForm` holds the open form (new or edit); `menu` the row with the
  // actions menu open; `deleting` the one awaiting confirmation.
  const [editForm, setEditForm] = useState<{ station: RadioStation | null; local?: boolean } | null>(null);
  const [menu, setMenu] = useState<RadioStation | null>(null);
  const [retainedMenu, setRetainedMenu] = useState(menu);
  if (menu && menu !== retainedMenu) setRetainedMenu(menu);
  const shownMenu = menu ?? retainedMenu;
  const menuPopup = usePopupMorphPresence(!!menu, menu?.id);
  const closeMenu = (after?: () => void) => menuPopup.close(() => { setMenu(null); after?.(); });
  const [deleting, setDeleting] = useState<RadioStation | null>(null);
  const [query, setQuery] = useState('');
  const pins = usePins((s) => s.pins);
  const togglePin = usePins((s) => s.toggle);
  const stationRequest = useRef(0);
  useEffect(() => () => { stationRequest.current++; }, []);

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['radioStations', local.profile],
    queryFn: async () => { const owner = captureLyricOwner(local.profile); const values = await getRadioStations(auth!); if (!owner()) throw new Error('Profile changed'); return values; },
    enabled: !!auth && !offline,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['radioStations', local.profile] });

  async function playStation(station: RadioStation) {
    if (!owns() || isManualOffline()) return;
    const request = ++stationRequest.current;
    const previousPlayback = usePlayerStore.getState().queue;
    const current = () => owns() && !isManualOffline() && request === stationRequest.current &&
      usePlayerStore.getState().queue === previousPlayback;
    try {
      const song = await resolveStationPlayback(station, auth);
      if (!current()) return;
      if (!song) throw new Error('No playable radio source');
      playQueue([{ ...song, artist: t('Radio') }], 0, station.name, '/radio');
    } catch {
      if (current()) toast(t("Couldn't complete the action"));
    }
  }

  /**
   * Pinned first, then whatever the search leaves.
   *
   * Pinning is ours, not the server's, so it works on any server and offline;
   * editing a station is what needs Navidrome behind it.
   */
  const stations = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = [...local.data.stations, ...(data ?? [])].filter((station) => matchesMediaCollection(local.data, `radio:${station.id}`, collection));
    const matches = q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all;
    const pinnedFirst = matches
      .filter((s) => pins[`radio:${s.id}`])
      .sort((a, b) => pins[`radio:${a.id}`] - pins[`radio:${b.id}`]);
    return [...pinnedFirst, ...matches.filter((s) => !pins[`radio:${s.id}`])];
  }, [data, query, pins, local.data, collection]);

  // A handful of stations is read at a glance, and a search box over three rows
  // is furniture. It appears once the list is long enough to be scanned.
  const showSearch = (data?.length ?? 0) + local.data.stations.length > SEARCH_FROM || query !== '';

  // Embedded the tab's magnifier is what asks for the box, and then the count
  // is beside the point: it is there because it was asked for.
  const boxOpen = useSearchBox(embedded, searchOpen, () => setQuery(''));

  async function saveStation(changes: RadioEdit, pendingCoverUri?: string) {
    const station = editForm?.station ?? null;
    const localOnly = editForm?.local || station?.id.startsWith('localradio:');
    setEditForm(null);
    if (!owns()) return;
    if (localOnly) {
      const streamUrl = publicStreamUrl(changes.streamUrl);
      if (!streamUrl || !changes.name.trim()) { toast(t("Couldn't complete the action")); return; }
      const value = { id: station?.id ?? `localradio:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: changes.name.trim(), streamUrl, homePageUrl: publicStreamUrl(changes.homePageUrl) };
      const saved = await local.change((preferences) => ({ ...preferences, stations: [...preferences.stations.filter((item) => item.id !== value.id), value] }));
      if (!saved && owns()) toast(t('Could not save changes. Please try again.'));
      return;
    }
    try {
      if (station) {
        await updateRadioStation(
          auth!,
          station.id,
          changes.name,
          changes.streamUrl,
          changes.homePageUrl,
        );
      } else {
        const newId = await createRadioStation(
          auth!,
          changes.name,
          changes.streamUrl,
          changes.homePageUrl,
        );
        // Cover chosen while creating: uploaded now that the station has an id.
        // A failure here doesn't undo the station, which is already created.
        if (newId && pendingCoverUri && canEditCover) {
          await uploadCoverImage(auth!, 'radio', newId, {
            uri: pendingCoverUri,
            type: 'image/jpeg',
          }).catch(() => toast(t("Couldn't update the cover")));
        }
      }
      await refresh();
    } catch {
      toast(t("Couldn't complete the action"));
    }
  }

  async function confirmDelete() {
    const station = deleting;
    setDeleting(null);
    if (!station || !owns()) return;
    if (station.id.startsWith('localradio:')) {
      await local.change((preferences) => ({ ...preferences, stations: preferences.stations.filter((item) => item.id !== station.id), assignments: Object.fromEntries(Object.entries(preferences.assignments).filter(([key]) => key !== `radio:${station.id}`)) }));
      if (owns()) usePins.getState().unpin(`radio:${station.id}`);
      return;
    }
    try {
      await deleteRadioStation(auth!, station.id);
      usePins.getState().unpin(`radio:${station.id}`);
      await refresh();
    } catch {
      toast(t("Couldn't complete the action"));
    }
  }

  // Embedded, the Explore tab draws this in its own header; the form it opens
  // stays down here with the rest of the station editing.
  useEffect(() => {
    if (actionRef) actionRef.current = () => setEditForm({ station: null });
  });

  const addButton = canManage ? (
    <GlassPressable variant="subtle"
      hitSlop={10}
      onPress={() => setEditForm({ station: null })}
      accessibilityLabel={t('Add station')}
    >
      <Icon name="add" size={28} color={colors.text} />
    </GlassPressable>
  ) : null;

  return (
    <BrowseFrame embedded={embedded}>
      {embedded ? null : (
        <View style={[styles.header, appleMusic && appleMusicStyles.settingsHeader]}>
          <BackChevron />
          <Text style={[styles.title, appleMusic && appleMusicStyles.settingsTitle]}>{t('Radio')}</Text>
          {addButton ?? <View style={{ width: 28 }} />}
        </View>
      )}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: listPad, marginBottom: 12 }}>
        <GlassPressable onPress={() => router.push('/radio-discover')} style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, backgroundColor: colors.surfaceHighlight }}><Text style={{ color: colors.accent }}>{t('Discover radio')}</Text></GlassPressable>
        <GlassPressable onPress={() => setEditForm({ station: null, local: true })} style={{ paddingVertical: 10, paddingHorizontal: 14 }}><Text style={{ color: colors.accent }}>{t('Add local station')}</Text></GlassPressable>
        <GlassPressable onPress={() => router.push('/radio-history')} style={{ paddingVertical: 10, paddingHorizontal: 14 }}><Text style={{ color: colors.accent }}>{t('Radio track history')}</Text></GlassPressable>
      </View>
      <MediaCollectionFilter kind="radio" value={collection} onChange={setCollection} />
      {(embedded ? boxOpen : showSearch) ? (
        <View collapsable={false} style={styles.searchBar}>
          <GlassBackdrop radius={radius.pill} tint={colors.surfaceHighlight} variant="regular" />
          <Icon name="search" size={18} color={colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder={t('Find a station')}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            value={query}
            onChangeText={setQuery}
            autoFocus={embedded}
          />
          {query ? (
            <GlassPressable variant="subtle" hitSlop={8} onPress={() => setQuery('')} accessibilityLabel={t('Clear')}>
              <Icon name="close-circle" size={18} color={colors.textMuted} />
            </GlassPressable>
          ) : null}
        </View>
      ) : null}

      {isLoading && !local.data.stations.length ? (
        <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.accent} />
      ) : isError && !data && !local.data.stations.length ? (
        <Message text={t("Couldn't load radio stations.")} onRetry={() => refetch()} />
      ) : (
        <Animated.FlatList
          ref={listRef}
      onScroll={dockScroll}
      scrollEventThrottle={16}
          {...listPerf}
          // With the filter box open, a tap opens the row instead of only closing the keyboard.
          keyboardShouldPersistTaps="handled"
          data={stations}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: bottomPad, paddingHorizontal: listPad },
          ]}
          refreshControl={
            <RefreshControl refreshing={isFetching} onRefresh={refetch} tintColor={colors.accent} />
          }
          renderItem={({ item }: { item: RadioStation }) => {
            const playing = playingId === item.id;
            return (
              <Pressable
                style={styles.row}
                onPress={() => void playStation(item)}
                onLongPress={() => setMenu(item)}
              >
                <Cover
                  uri={'imageUrl' in item ? item.imageUrl as string : coverArtUrl(item.coverArt, COVER.thumb)}
                  size={52}
                  rounded
                  placeholderIcon="radio"
                />
                <View style={{ flex: 1 }}>
                  <View style={styles.rowTitleLine}>
                    {pins[`radio:${item.id}`] ? (
                      <Icon
                        name="pin"
                        size={13}
                        color={colors.accent}
                      />
                    ) : null}
                    <Text
                      style={[styles.rowTitle, playing && { color: colors.accent }]}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                  </View>
                  {item.homePageUrl ? (
                    <Text style={styles.rowSub} numberOfLines={1}>{item.homePageUrl}</Text>
                  ) : null}
                </View>
                {/* Always: pinning is ours and works on any server, so there is
                    always something in the menu even where editing is not. */}
                <Pressable hitSlop={8} onPress={() => setMenu(item)} accessibilityLabel={t('More')}>
                  <Icon name="ellipsis-horizontal" size={22} color={colors.textSecondary} />
                </Pressable>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <EmptyState
              icon="radio-outline"
              title={t('No radio stations')}
              subtitle={
                canManage
                  ? t('Tap + to add an internet radio station.')
                  : t("Add internet radio stations on your server and they'll show up here.")
              }
            />
          }
        />
      )}

      <RadioEditSheet
        visible={!!editForm}
        editing={!!editForm?.station}
        initial={
          editForm?.station
            ? {
                name: editForm.station.name,
                streamUrl: editForm.station.streamUrl,
                homePageUrl: editForm.station.homePageUrl ?? '',
              }
            : EMPTY_EDIT
        }
        coverId={canEditCover ? editForm?.station?.id : undefined}
        coverEditable={canEditCover && !editForm?.local && !editForm?.station?.id.startsWith('localradio:')}
        serverCoverUri={coverArtUrl(editForm?.station?.coverArt, COVER.card)}
        onCancel={() => setEditForm(null)}
        onSave={(changes, pendingCoverUri) => void saveStation(changes, pendingCoverUri)}
      />

      <Modal
        transparent
        statusBarTranslucent
        visible={menuPopup.mounted}
        animationType="none"
        onShow={menuPopup.animation.onModalShow}
        onRequestClose={() => closeMenu()}
      >
        {menuPopup.mounted ? (
          <MenuGlassCardFrame onClose={() => closeMenu()} motion={menuPopup.animation.motion}
            backdropStyle={menuPopup.animation.backdropStyle} cardStyle={menuPopup.animation.sheetStyle} onLayout={menuPopup.animation.onSheetLayout}>
            <MenuGlassCardHeader title={shownMenu?.name ?? ''} onClose={() => closeMenu()} />
            <ScrollView style={{ flexShrink: 1, minHeight: 0 }} keyboardShouldPersistTaps="handled">
              <Pressable
                style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
                onPress={() => {
                  const station = shownMenu;
                  if (!station) return;
                  closeMenu(() => {
                    if (!togglePin(`radio:${station.id}`)) toast(t('You can pin up to {n} items.', { n: MAX_PINS }));
                  });
                }}
              >
                <Icon
                  name={shownMenu && pins[`radio:${shownMenu.id}`] ? 'pin' : 'pin-outline'}
                  size={24}
                  color={colors.text}
                />
                <Text style={styles.actionText}>
                  {shownMenu && pins[`radio:${shownMenu.id}`] ? t('Unpin') : t('Pin to top')}
                </Text>
              </Pressable>
              {canManage || shownMenu?.id.startsWith('localradio:') ? (
                <>
                  <Pressable
                    style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
                    onPress={() => {
                      const station = shownMenu;
                      closeMenu(() => setEditForm({ station }));
                    }}
                  >
                    <Icon name="create-outline" size={24} color={colors.text} />
                    <Text style={styles.actionText}>{t('Edit station')}</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
                    onPress={() => {
                      const station = shownMenu;
                      closeMenu(() => setDeleting(station));
                    }}
                  >
                    <Icon name="trash-outline" size={24} color={colors.danger} />
                    <Text style={[styles.actionText, { color: colors.danger }]}>
                      {t('Delete station')}
                    </Text>
                  </Pressable>
                </>
              ) : null}
            </ScrollView>
          </MenuGlassCardFrame>
        ) : null}

      </Modal>

        <Dialog
          visible={!!deleting}
          title={t('Delete station')}
          message={t('Remove “{name}” from your server?', { name: deleting?.name ?? '' })}
          confirmLabel={t('Delete')}
          destructive
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirmDelete()}
        />
    </BrowseFrame>
  );
}

const styles = themed((colors) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  title: { color: colors.text, fontSize: fontSize.lg, letterSpacing: tracking.heading, fontWeight: '500' },
  list: { paddingHorizontal: spacing.lg, paddingBottom: SCREEN_BOTTOM_PADDING, gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '500', flexShrink: 1 },
  // The MCI pin comes vertical; rotated 45° it looks like Spotify's, which is
  // how it is drawn everywhere else in the app.
  rowSub: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 2 },
  // The box "Your library" has, to the same measurements, which is what every
  // section of Explore now opens.
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: 'transparent',
  },
  searchInput: { flex: 1, color: colors.text, fontSize: fontSize.md, padding: 0 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  actionText: { color: colors.text, fontSize: fontSize.md },
}));
