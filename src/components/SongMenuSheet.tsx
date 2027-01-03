import { MenuMorphItem } from '@/components/MenuMorphItem';
import { removeSongDownloads } from '@/lib/downloadRemoval';
/** Shared floating card with actions for a song (⋯ menu). */
import Icon from '@/components/Icon';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'expo-router';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewProps,
} from 'react-native';

import { GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useBottomSheetAnim } from '@/hooks/useBottomSheetAnim';
import { useScreenSize } from '@/hooks/useScreenSize';
import {
  canGoIntoPlaylist,
  songCoverUrl,
  replacePlaylistTracklist,
  star,
  unstar,
  type Song,
  COVER,
} from '@/api/data';
import { useCanShare } from '@/hooks/useCanShare';
import { useFavoriteIds } from '@/hooks/useFavoriteIds';
import { applyStarChange, resyncFavorites } from '@/lib/favoritesCache';
import { songAlbumHref } from '@/lib/albumHref';
import { artistTargets } from '@/lib/artistNav';
import { exportToFolder, shareSongFile } from '@/lib/exportSong';
import { isOpenListUrl } from '@/lib/openListLibrary';
import { canShowComments, openComments } from '@/store/songComments';
import { useShareCard } from '@/store/shareCard';
import { useSharePicker } from '@/store/sharePicker';
import { normKey, pickFolder } from '@/lib/localLibrary';
import { MenuRequestScope } from '@/lib/menuRequest';
import { type MusicMenuAction } from '@/lib/playerMenuActions';
import { isAudiobookTrack } from '@/store/albumProgress';
import { useArtistPicker } from '@/store/artistPicker';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { samePlaylistSequence } from '@/lib/playlistReorderRules';
import { usePlaylistPicker } from '@/store/playlistPicker';
import { captureCustomizationOwner } from '@/lib/localCustomizations';
import { openMetadataTarget } from '@/store/metadataScraping';
import { useLyricToolTarget } from '@/store/lyricToolTarget';
import { useLongAudioTarget } from '@/store/longAudioTarget';
import { canRememberLongAudio } from '@/lib/longAudio';
import { useDownloads } from '@/store/downloads';
import { canSetSleepSongCount, currentTrackTransitionPair, usePlayerStore } from '@/store/player';
import { isDislikedSong, usePlaybackAdaptations } from '@/store/playbackAdaptations';
import { usePlayerMenuPrefs } from '@/store/playerMenuPrefs';
import { useSongInfo } from '@/store/songInfo';
import { useSongMenu } from '@/store/songMenu';
import { showUndoToast, useToast } from '@/store/toast';
import { useT } from '@/i18n';
import { colors, fontSize, radius, SHEET_MAX_WIDTH, spacing, themed } from '@/theme';
import { Cover } from './Cover';
import { CustomSleepTimer } from './CustomSleepTimer';
import { Dialog } from './Dialog';
import { ExplicitBadge, useExplicitBadge } from './ExplicitBadge';
import { StarRating } from './StarRating';
import { MenuGlassCardFrame } from './MenuGlassCard';
import { getChannel, getPodcastEpisode } from '@/api/podcasts';
import { openPodcastEpisodeMenu } from './PodcastMenuSheet';

const MenuCardContext = createContext(false);

function isCurrentDetail(path: string, kind: 'album' | 'artist', id: string | undefined): boolean {
  return !!id && (path === `/${kind}/${id}` || path === `/${kind}/${encodeURIComponent(id)}`);
}

/** A card scrolls as one surface, including its header and every submenu. */
function MenuContent({ card, maxHeight, contentKey, children }: {
  card: boolean;
  maxHeight: number;
  contentKey: string;
  children: ReactNode;
}) {
  return card ? (
    <ScrollView key={contentKey} style={{ maxHeight, flexShrink: 1, minHeight: 0 }} contentContainerStyle={styles.cardContent}
      keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {children}
    </ScrollView>
  ) : <>{children}</>;
}

/** Keep the sheet's existing lists; the card's outer scroll owns their drag. */
function MenuList({ card, ...props }: ScrollViewProps & { card: boolean }) {
  return card ? <View>{props.children}</View> : <ScrollView {...props} />;
}

/** Height of one action row: its vertical padding plus the icon, the tallest
 *  thing in it (`styles.action`). */
const ACTION_H = spacing.md * 2 + 24;

/**
 * How much of the action list opens without scrolling.
 *
 * The half row is the point: a row cut by the bottom edge is what tells you
 * there's more below, which a clean cut wouldn't (Spotify does the same). The
 * screen fraction caps it so the sheet doesn't swallow a short phone whole; it
 * goes up with the row count, or it would take the half row's place as the
 * limit and cut wherever it happened to land.
 */
function actionsMaxH(height: number): number {
  return Math.min(ACTION_H * 9.5, Math.round(height * 0.58));
}

/**
 * Minutes remaining until expiration, minimum 1.
 *
 * Rounded down, like any countdown: with 14:50 left it shows 14, same as a
 * clock. Rounding up would show 15 until exactly 14:00, so the first full
 * minute would repeat the chosen number — exactly what this label is meant to
 * avoid.
 *
 * The minimum of 1 is for the last minute: "0 min" would read as if the timer
 * is already gone, and it's still there.
 */
function minutesLeft(endsAt: number): number {
  return Math.max(1, Math.floor((endsAt - Date.now()) / 60_000));
}


function Action({
  icon,
  label,
  onPress,
  keepOpen = false,
}: {
  icon: keyof typeof Icon.glyphMap;
  label: string;
  onPress: () => void;
  keepOpen?: boolean;
}) {
  const card = useContext(MenuCardContext);
  return (
    <MenuMorphItem menuItemId={`song:${icon}:${label}`} keepOpen={keepOpen}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, card && styles.cardAction, pressed && { opacity: 0.6 }]}
      onPress={onPress}
    >
      <Icon name={icon} size={card ? 20 : 24} color={colors.text} />
      <Text style={[styles.actionText, card && styles.cardActionText]}>{label}</Text>
    </MenuMorphItem>
  );
}

function SongShortcut({ icon, label, accessibilityLabel, selected = false, onPress }: {
  icon: keyof typeof Icon.glyphMap;
  label: string;
  accessibilityLabel: string;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <MenuMorphItem menuItemId={`song-shortcut:${label}`} fullWidth={false} selected={selected}
      accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      onPress={onPress} style={({ pressed }) => [styles.shortcut, pressed && { opacity: 0.65 }]}>
      <View style={styles.shortcutIcon}>
        <Icon name={icon} size={22} color={selected ? colors.accent : colors.text} />
      </View>
      <Text style={styles.shortcutLabel} numberOfLines={1}>{label}</Text>
    </MenuMorphItem>
  );
}

/** Only the opt-in AMLL player adds these global playback-mode actions. */
function PlaybackModeActions({ canChange }: { canChange: () => boolean }) {
  const card = useContext(MenuCardContext);
  const t = useT();
  const shuffle = usePlayerStore((state) => state.shuffle);
  const repeat = usePlayerStore((state) => state.repeat);
  const repeatLabel = repeat === 'one' ? t('Repeat one song') : repeat === 'all' ? t('Repeat all songs') : t('Off');
  return (
    <>
      <MenuMorphItem keepOpen accessibilityRole="switch" accessibilityLabel={t('Shuffle')}
        accessibilityState={{ checked: shuffle }}
        onPress={() => { if (canChange()) usePlayerStore.getState().toggleShuffle(); }}
        style={({ pressed }) => [styles.action, card && styles.cardAction, pressed && { opacity: .6 }]}>
        <Icon name="shuffle" size={card ? 20 : 24} color={colors.text} />
        <Text style={[styles.actionText, card && styles.cardActionText, { flex: 1 }]}>{t('Shuffle')}</Text>
        <Text style={styles.modeValue}>{shuffle ? t('On') : t('Off')}</Text>
      </MenuMorphItem>
      <MenuMorphItem keepOpen accessibilityRole="button" accessibilityLabel={`${t('Repeat')}: ${repeatLabel}`}
        accessibilityValue={{ text: repeatLabel }}
        onPress={() => { if (canChange()) usePlayerStore.getState().cycleRepeat(); }}
        style={({ pressed }) => [styles.action, card && styles.cardAction, pressed && { opacity: .6 }]}>
        <Icon name={repeat === 'one' ? 'repeat-outline' : 'repeat'} size={card ? 20 : 24} color={colors.text} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.actionText, card && styles.cardActionText]}>{t('Repeat')}</Text>
          <Text style={styles.modeValue}>{repeatLabel}</Text>
        </View>
      </MenuMorphItem>
      <View style={styles.divider} />
    </>
  );
}

export function SongMenuSheet() {
  const song = useSongMenu((s) => s.song);
  const session = useSongMenu((s) => s.session);
  useEffect(() => { void usePlayerMenuPrefs.getState().hydrate(); }, []);
  return song ? song.podcastChannelId ? <PodcastMenuRedirect key={session} song={song} session={session} />
    : <SongMenuContent key={session} song={song} session={session} /> : null;
}

/** An RSS episode never mounts the music-server action panel. Resolve only
 * its two local rows, then open the same glass episode menu as its own page. */
function PodcastMenuRedirect({ song, session }: { song: Song; session: number }) {
  useEffect(() => {
    let active = true;
    const owner = profileScopeId(), auth = useAuthStore.getState().auth;
    const options = useSongMenu.getState();
    const current = () => active && owner === profileScopeId() && auth === useAuthStore.getState().auth
      && useSongMenu.getState().session === session && useSongMenu.getState().song === song;
    void Promise.all([getChannel(song.podcastChannelId!), getPodcastEpisode(song.id)]).then(([storedChannel, storedEpisode]) => {
      if (!current()) return;
      const channel = storedChannel ?? { id: song.podcastChannelId!, title: song.artist || song.album || song.title };
      const episode = storedEpisode ?? { id: song.id, channelId: channel.id, title: song.title, url: song.url, duration: song.duration };
      useSongMenu.getState().close();
      openPodcastEpisodeMenu(channel, episode, { ...options.extras, sleep: options.sleep });
    }).catch(() => { if (current()) useSongMenu.getState().close(); });
    return () => { active = false; };
  }, [song, session]);
  return null;
}

function SongMenuContent({ song, session }: { song: Song; session: number }) {
  const [menuOwner] = useState(() => ({ profile: profileScopeId(), auth: useAuthStore.getState().auth, offline: useAuthStore.getState().offline }));
  const ownsMenuProfile = () => menuOwner.profile === profileScopeId() && menuOwner.auth === useAuthStore.getState().auth
    && menuOwner.offline === useAuthStore.getState().offline;
  const mounted = useRef(true);
  const actionClosing = useRef(false);
  const exiting = useRef(false);
  const gestureTicket = useRef<number | null>(null);
  const [requests] = useState(() => new MenuRequestScope(() => {
    const current = useSongMenu.getState();
    return current.session === session && current.song !== null ||
      current.session === session + 1 && current.song === null;
  }));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = useSongMenu.getState();
      // Only the action that closed this exact window may finish after unmount.
      if (!actionClosing.current || current.session !== session + 1 || current.song !== null) {
        requests.invalidate();
      }
    };
  }, [requests, session]);
  const ownsOpenSession = () => mounted.current && useSongMenu.getState().session === session &&
    useSongMenu.getState().song !== null;
  const closeNow = () => {
    if (!ownsOpenSession()) return false;
    if (!actionClosing.current) requests.invalidate();
    useSongMenu.getState().close();
    return true;
  };
  const closeAfterGesture = () => {
    const ticket = gestureTicket.current;
    if (ticket === null || !ownsOpenSession() || !requests.owns(ticket)) return;
    actionClosing.current = false;
    closeNow();
  };
  const insets = useSafeAreaInsets();
  const { height: screenH } = useScreenSize();
  const router = useRouter();
  const pathname = usePathname();
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const queryClient = useQueryClient();
  // Every song menu uses the same floating panel as the artist picker.
  const isCard = true;
  const cardMaxHeight = Math.min(640, Math.max(0, screenH - insets.top - insets.bottom - 88));
  const actionStyle = [styles.action, isCard && styles.cardAction];
  const actionTextStyle = [styles.actionText, isCard && styles.cardActionText];
  const rowIconSize = isCard ? 20 : 24;
  const context = useSongMenu((s) => s.context);
  const showLyrics = useSongMenu((s) => s.showLyrics);
  const startInSleep = useSongMenu((s) => s.sleep);
  const extras = useSongMenu((s) => s.extras);
  const audiobook = isAudiobookTrack(song);
  const hidden = usePlayerMenuPrefs((s) => extras.playerMenu ? s.hidden[audiobook ? 'audiobook' : 'music'] : undefined);
  const visible = (action: MusicMenuAction) => !hidden?.includes(action);
  const albumTarget = song.albumId || (song.album ? `${normKey(song.album)}|${normKey(song.artist || '')}` : undefined);
  const artists = artistTargets(song);
  const artistTarget = artists[0]?.id ?? (song.artist ? normKey(song.artist) : undefined);
  const showShortcuts = (canGoIntoPlaylist(song) && visible('playlist')) ||
    visible('playNext') || visible('addToQueue') || visible('favorite');
  const disliked = usePlaybackAdaptations(() => isDislikedSong(song));
  const transitionPair = extras.playerMenu && visible('transition') ? currentTrackTransitionPair(song.id) : null;
  const { dismiss: animateDismiss, dismissing, makePan, backdropStyle, sheetStyle, onSheetLayout, motion, onModalShow } = useBottomSheetAnim(
    true,
    closeAfterGesture,
    'card',
    session,
    extras.onNativeOpen,
  );
  const dismiss = (after: () => void) => {
    exiting.current = true;
    animateDismiss(after);
  };
  const isOpenSession = () => ownsOpenSession() && !exiting.current && !dismissing.value;
  const startGesture = () => {
    // UI onStart accepted this gesture before queuing it. A normal fast
    // swipe may already be dismissing when the JS queue gets to this call.
    if (!ownsOpenSession() || exiting.current) return;
    actionClosing.current = false;
    gestureTicket.current = requests.begin();
  };
  // Gesture.onStart registers these callbacks; refs are read only after activation.
  // eslint-disable-next-line react-hooks/refs
  const pan = makePan().onStart(() => { if (!dismissing.value) scheduleOnRN(startGesture); });
  // Second drag, for the grabber and the header (see the JSX below).
  // eslint-disable-next-line react-hooks/refs
  const headerPan = makePan().enabled(!isCard).onStart(() => { if (!dismissing.value) scheduleOnRN(startGesture); });
  // Animated dismiss: the sheet slides down and then the Modal is unmounted.
  // All actions close through here.
  const close = () => {
    if (!isOpenSession()) return;
    const ticket = requests.begin();
    actionClosing.current = false;
    dismiss(() => {
      if (requests.owns(ticket)) closeNow();
    });
  };
  const addToQueue = usePlayerStore((s) => s.addToQueue);
  const playNext = usePlayerStore((s) => s.playNext);
  const startRadio = usePlayerStore((s) => s.startRadio);
  const canShareLink = useCanShare() && !song.url;
  const canShareImage = Platform.OS !== 'web' && (!song.url || isOpenListUrl(song.url));
  const canSharePlatforms = !audiobook && !song.podcastChannelId && song.mediaKind !== 'podcast' &&
    (!song.url || isOpenListUrl(song.url)) && !!song.title.trim();
  const serverType = useAuthStore((s) => s.auth?.serverType);
  const rateSong = usePlayerStore((s) => s.rateSong);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const setSleepAtSongEnd = usePlayerStore((s) => s.setSleepAtSongEnd);
  const cancelSleepTimer = usePlayerStore((s) => s.cancelSleepTimer);
  const sleepEndsAt = usePlayerStore((s) => s.sleepEndsAt);
  const sleepAtSongEnd = usePlayerStore((s) => s.sleepAtSongEnd);
  const sleepSongsLeft = usePlayerStore((s) => s.sleepSongsLeft);
  const canCountSleepSongs = usePlayerStore(canSetSleepSongCount);
  const toast = useToast((s) => s.show);
  const t = useT();
  const downloaded = useDownloads((s) => !!(song && s.files[song.id]));
  // The downloaded file itself, and what it was made at: exporting copies what
  // is on the phone, and a transcode should not be handed over as if it were
  // the server's original.
  const dlUri = useDownloads((s) => (song ? s.files[song.id] : undefined));
  const dlBitRate = useDownloads((s) => (song ? s.dlBitRates[song.id] : undefined));
  const downloadSong = useDownloads((s) => s.downloadSong);
  const openArtistPicker = useArtistPicker((s) => s.open);
  const favIds = useFavoriteIds(!!song);
  const favorited = song ? (favIds ? favIds.has(song.id) : !!song.starred) : false;

  const [mode, updateMode] = useState<'actions' | 'sleep' | 'sleepMinutes' | 'sleepSongs' | 'rating' | 'export' | 'share'>(
    startInSleep ? 'sleep' : 'actions',
  );
  // The action list is scrolled to the top: only then does a downward drag
  // belong to the sheet (see the `pan` below).
  const [atTop, setAtTop] = useState(true);
  // Removing a download asks first, like albums and playlists do.
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const beginRequest = () => {
    actionClosing.current = false;
    setConfirmDelete(null);
    return requests.begin();
  };
  const cancelConfirmation = () => {
    if (!isOpenSession()) return;
    requests.invalidate();
    setConfirmDelete(null);
    setAtTop(true);
  };
  const ownsConfirmation = (ticket: number) => isOpenSession() && requests.owns(ticket);
  const dismissAction = (after: () => void) => {
    if (!isOpenSession()) return;
    const ticket = beginRequest();
    dismiss(() => {
      if (requests.owns(ticket) && closeNow()) after();
    });
  };
  const setMode = (next: typeof mode) => {
    if (!isOpenSession()) return;
    cancelConfirmation();
    updateMode(next);
  };

  const explicit = useExplicitBadge(song?.explicitStatus);

  const go = (path: string) =>
    dismissAction(() => {
      router.push(path);
    });

  const shareLink = () => dismissAction(() => {
    if (ownsMenuProfile()) useSharePicker.getState().open({ id: song.id, name: song.title });
  });

  const shareImage = () => dismissAction(() => {
    if (!ownsMenuProfile()) return;
    const session = useShareCard.getState().open(song);
    router.push({ pathname: '/share-card', params: { session: String(session) } });
  });

  const sharePlatforms = () => dismissAction(() => {
    if (!ownsMenuProfile()) return;
    const { id, title, artist, album, duration } = song;
    useSharePicker.getState().open({ id, name: title, platformTrack: { title, artist, album, duration } });
  });

  /**
   * Copies the download into a folder the user picks (#57).
   *
   * Finish the retained menu exit before handing focus to the system picker.
   * Cancelling that picker does not start an export. A large copy then runs on
   * its own, announced by the toast rather than keeping a popup attached.
   */
  async function saveToFolder() {
    if (!isOpenSession() || !dlUri) return;
    const ticket = beginRequest();
    actionClosing.current = true;
    dismiss(async () => {
      if (!requests.owns(ticket) || !closeNow()) return;
      const folder = await pickFolder();
      if (!folder || !requests.owns(ticket)) return;
      toast(t('Exporting…'));
      try {
        const name = await exportToFolder(song, dlUri, folder);
        if (requests.owns(ticket)) toast(t('Saved as “{name}”', { name }));
      } catch {
        if (requests.owns(ticket)) toast(t("Couldn't save the file"));
      }
    });
  }

  /** Hands the download to another app through the system share sheet (#57). */
  async function sendToApp() {
    if (!isOpenSession() || !dlUri) return;
    const ticket = beginRequest();
    actionClosing.current = true;
    dismiss(async () => {
      if (!requests.owns(ticket) || !closeNow()) return;
      try {
        // Distinguish an unavailable system share sheet from a failed send.
        if (!(await shareSongFile(song, dlUri)) && requests.owns(ticket)) {
          toast(t("Sending to another app isn't available on this device"));
        }
      } catch {
        if (requests.owns(ticket)) toast(t("Couldn't send the file"));
      }
    });
  }

  function removeFromList() {
    if ((!auth && !offline) || !context || !ownsMenuProfile()) return;
    const { playlistId, index } = context;
    const key = ['playlist', playlistId];
    // Optimistic: the song disappears from the list immediately; the real
    // deletion is delayed until the toast expires. «Undo» cancels it and
    // restores it in its position (the server never knew about it).
    const prev = queryClient.getQueryData<{ playlist: unknown; songs: Song[] }>(key);
    const prevList = queryClient.getQueryData<{ id: string; songCount?: number }[]>(['playlists']);
    if (!prev || prev.songs[index]?.id !== song.id) { toast(t("Couldn't complete the action")); return; }
    const scoped = captureLyricOwner(menuOwner.profile);
    const current = () => scoped() && ownsMenuProfile();
    close();
    const expectedIds = prev.songs.map((item) => item.id);
    const nextSongs = prev.songs.filter((_, i) => i !== index);
    const nextIds = nextSongs.map((item) => item.id);
    queryClient.setQueryData(key, { ...prev, songs: nextSongs });
    // Optimistic count in the Library (`songsLabel`).
    const prior = prevList?.find((playlist) => playlist.id === playlistId);
    const nextCount = Math.max(0, (prior?.songCount ?? prev.songs.length) - 1);
    queryClient.setQueryData<{ id: string; songCount?: number }[]>(['playlists'], (list) =>
      list?.map((p) => (p.id === playlistId ? { ...p, songCount: nextCount } : p)));
    showUndoToast(t('Removed from playlist'), t('Undo'), {
      current,
      failed: t("Couldn't complete the action"),
      commit: () => replacePlaylistTracklist(playlistId, nextIds, expectedIds),
      refresh: () => {
        void queryClient.invalidateQueries({ queryKey: key });
        void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      },
      undo: () => {
        const data = queryClient.getQueryData<typeof prev>(key);
        if (!data || !samePlaylistSequence(data.songs.map((item) => item.id), nextIds)) return;
        queryClient.setQueryData(key, { ...data, songs: prev.songs });
        if (prior) queryClient.setQueryData<typeof prevList>(['playlists'], (list) => list?.map((playlist) =>
          playlist.id === playlistId && playlist.songCount === nextCount ? { ...playlist, songCount: prior.songCount } : playlist));
      },
    });
  }

  return (
    <Modal onShow={onModalShow} transparent animationType="none" visible onRequestClose={() => {
      if (confirmDelete !== null) cancelConfirmation();
      else close();
    }}>
      {/* Gestures inside an RN Modal need a root view of their own: the
          Modal renders in a native hierarchy outside the app's. */}
      {confirmDelete === null && <MenuGlassCardFrame motion={motion} onClose={close}
        backdropStyle={backdropStyle} cardStyle={[sheetStyle, { padding: 0 }]} onLayout={onSheetLayout}>
          <MenuCardContext.Provider value={isCard}>
          <MenuContent card={isCard} maxHeight={cardMaxHeight} contentKey={`${song.id}:${mode}`}>
          {/* The header has its own drag, always enabled: it's the way out
              when the list below is scrolled and keeps the gesture for itself
              (and the only one in the playlist view, where the list owns it
              entirely). Two detectors instead of one around everything so both
              can never fire at once. */}
          <GestureDetector gesture={headerPan}>
            <View>
              {/* Spotify-style grabber: the visual cue that the sheet can be
                  dragged down to dismiss. */}
              {!isCard && <View style={styles.grabber} />}
              <View style={[styles.headerRow, isCard && styles.cardHeaderRow]}>
                <Cover uri={songCoverUrl(song, COVER.thumb)} size={isCard ? 36 : 48} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.title, isCard && styles.cardTitle]} numberOfLines={1}>
                    {song.title}
                  </Text>
                  {explicit || song.artist ? (
                    <View style={styles.subRow}>
                      <ExplicitBadge status={song.explicitStatus} />
                      {song.artist ? (
                        <Text style={[styles.artist, isCard && styles.cardArtist]} numberOfLines={1}>
                          {song.artist}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
                <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={t('Close')}
                  hitSlop={4} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="close" size={20} color={colors.textSecondary} />
                </Pressable>
              </View>
              <View style={styles.divider} />
            </View>
          </GestureDetector>

          <GestureDetector gesture={pan.enabled(!isCard && atTop)}>
            <View>
              {mode === 'sleep' ? (
                <View>
                  <MenuMorphItem keepOpen style={actionStyle} onPress={() => setMode('actions')}>
                    <Icon name="chevron-back" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('Sleep timer')}</Text>
                  </MenuMorphItem>
                  {[15, 30, 45, 60].map((m) => (
                    <MenuMorphItem
                      key={m}
                      style={({ pressed }) => [...actionStyle, pressed && { opacity: 0.6 }]}
                      onPress={() => {
                        setSleepTimer(m);
                        toast(t('Will pause in {n} min', { n: m }));
                        close();
                      }}
                    >
                      <Icon name="time-outline" size={rowIconSize} color={colors.text} />
                      <Text style={actionTextStyle}>{t('{n} minutes', { n: m })}</Text>
                    </MenuMorphItem>
                  ))}
                  <MenuMorphItem
                    style={({ pressed }) => [...actionStyle, pressed && { opacity: 0.6 }]}
                    onPress={() => {
                      setSleepAtSongEnd();
                      toast(t('Will pause when the song ends'));
                      close();
                    }}
                  >
                    <Icon name="musical-note-outline" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('When the song ends')}</Text>
                  </MenuMorphItem>
                  {canCountSleepSongs ? [3, 5, 10].map((n) => (
                    <MenuMorphItem key={n}
                      style={({ pressed }) => [...actionStyle, pressed && { opacity: 0.6 }]}
                      onPress={() => {
                        if (setSleepAtSongEnd(n)) toast(t('Will pause after {n} songs', { n }));
                        close();
                      }}>
                      <Icon name="musical-notes-outline" size={rowIconSize} color={colors.text} />
                      <Text style={actionTextStyle}>{t('After {n} songs', { n })}</Text>
                    </MenuMorphItem>
                  )) : null}
                  <MenuMorphItem keepOpen style={actionStyle} onPress={() => setMode('sleepMinutes')}>
                    <Icon name="time-outline" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('Custom minutes')}</Text>
                  </MenuMorphItem>
                  {canCountSleepSongs && <MenuMorphItem keepOpen style={actionStyle} onPress={() => setMode('sleepSongs')}>
                    <Icon name="musical-notes-outline" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('Custom song count')}</Text>
                  </MenuMorphItem>}
                  {sleepEndsAt || sleepAtSongEnd || sleepSongsLeft > 0 ? (
                    <MenuMorphItem
                      style={({ pressed }) => [...actionStyle, pressed && { opacity: 0.6 }]}
                      onPress={() => {
                        cancelSleepTimer();
                        toast(t('Sleep timer off'));
                        close();
                      }}
                    >
                      <Icon name="close-circle-outline" size={rowIconSize} color={colors.danger} />
                      <Text style={[...actionTextStyle, { color: colors.danger }]}>
                        {t('Turn off')}
                      </Text>
                    </MenuMorphItem>
                  ) : null}
                </View>
              ) : mode === 'sleepMinutes' || mode === 'sleepSongs' ? (
                <CustomSleepTimer unit={mode === 'sleepMinutes' ? 'minutes' : 'songs'}
                  onBack={() => setMode('sleep')}
                  onStart={(value) => {
                    if (!isOpenSession()) return;
                    if (mode === 'sleepMinutes') {
                      setSleepTimer(value);
                      toast(t('Will pause in {n} min', { n: value }));
                    } else {
                      if (!setSleepAtSongEnd(value)) return;
                      toast(t('Will pause after {n} songs', { n: value }));
                    }
                    close();
                  }} />
              ) : mode === 'share' ? (
                <View>
                  <MenuMorphItem keepOpen style={actionStyle} onPress={() => setMode('actions')}>
                    <Icon name="chevron-back" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('Share')}</Text>
                  </MenuMorphItem>
                  {canShareLink ? <Action icon="link-outline" label={t('Link')} onPress={shareLink} /> : null}
                  {canSharePlatforms ? <Action icon="musical-notes-outline" label={t('Music platform links')} onPress={sharePlatforms} /> : null}
                  {canShareImage ? <Action icon="image-outline" label={t('Share as image')} onPress={shareImage} /> : null}
                </View>
              ) : mode === 'export' ? (
                <View>
                  <MenuMorphItem keepOpen style={actionStyle} onPress={() => setMode('actions')}>
                    <Icon name="chevron-back" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('Export')}</Text>
                  </MenuMorphItem>
                  {/* Said before the file leaves, not after: a download made at
                      a lower bitrate is a worse copy than the server's, and the
                      only moment that matters is while deciding to hand it to
                      someone. */}
                  {dlBitRate ? (
                    <Text style={[styles.note, isCard && styles.cardNote]}>
                      {t('This download is a {n} kbps copy, not the original file.', {
                        n: dlBitRate,
                      })}
                    </Text>
                  ) : null}
                  {/* Picking a folder is the Storage Access Framework, which is
                      Android's. Elsewhere the share sheet is the only way out. */}
                  {Platform.OS === 'android' ? (
                    <Action
                      icon="folder-outline"
                      label={t('Save to a folder')}
                      onPress={() => void saveToFolder()}
                    />
                  ) : null}
                  <Action
                    icon="share-outline"
                    label={t('Send to another app')}
                    onPress={() => void sendToApp()}
                  />
                </View>
              ) : mode === 'rating' ? (
                <View>
                  <MenuMorphItem keepOpen style={actionStyle} onPress={() => setMode('actions')}>
                    <Icon name="chevron-back" size={rowIconSize} color={colors.text} />
                    <Text style={actionTextStyle}>{t('Rate')}</Text>
                  </MenuMorphItem>
                  <View style={styles.ratingRow}>
                    <StarRating
                      id={song.id}
                      rating={song.userRating}
                      size={isCard ? 28 : 34}
                      onRated={(r) => rateSong(song.id, r)}
                    />
                  </View>
                </View>
              ) : (
                // Scrolls: with every action enabled the list is taller than
                // the room a sheet should take. `onScroll` hands the drag back
                // to the sheet only at the top, so pulling down mid-list scrolls
                // instead of dismissing.
                <MenuList card={isCard}
                  style={{ maxHeight: actionsMaxH(screenH) }}
                  scrollEventThrottle={16}
                  onScroll={(e) => { if (!isCard) setAtTop(e.nativeEvent.contentOffset.y <= 0); }}
                >
                  {showShortcuts ? <><View style={styles.shortcuts}>
                    {visible('playlist') && canGoIntoPlaylist(song) ? (
                      <SongShortcut icon="add-circle-outline" label={t('Playlist')} accessibilityLabel={t('Add to a playlist')}
                        onPress={() => {
                          if (!isOpenSession() || !ownsMenuProfile()) return;
                          dismissAction(() => {
                            if (ownsMenuProfile()) usePlaylistPicker.getState().open([song]);
                          });
                        }} />
                    ) : null}
                    {visible('playNext') ? <SongShortcut icon="play-forward-outline" label={t('Next')} accessibilityLabel={t('Play next')}
                      onPress={() => {
                        if (!isOpenSession() || !ownsMenuProfile()) return;
                        playNext(song);
                        toast(t('Playing next'));
                        close();
                      }} /> : null}
                    {visible('addToQueue') ? <SongShortcut icon="list-outline" label={t('Queue')} accessibilityLabel={t('Add to queue')}
                      onPress={() => {
                        if (!isOpenSession() || !ownsMenuProfile()) return;
                        addToQueue(song);
                        toast(t('Added to queue'));
                        close();
                      }} /> : null}
                    {visible('favorite') ? <SongShortcut icon={favorited ? 'heart' : 'heart-outline'} label={t('Favorite')} selected={favorited}
                      accessibilityLabel={favorited ? t('Remove from favorites') : t('Add to favorites')}
                      onPress={() => {
                        if (!isOpenSession() || !ownsMenuProfile()) return;
                        (favorited ? unstar(song.id) : star(song.id))
                          .then(() => {
                            if (!ownsMenuProfile()) return;
                            applyStarChange('song', song.id, !favorited, song);
                            toast(favorited ? t('Removed from favorites') : t('Added to favorites'));
                          })
                          .catch(() => {
                            if (!ownsMenuProfile()) return;
                            resyncFavorites();
                            toast(t("Couldn't complete the action"));
                          });
                        close();
                      }} /> : null}
                  </View>
                  <View style={styles.divider} /></> : null}
                  {extras.playbackModes && visible('playbackModes') ? <PlaybackModeActions canChange={isOpenSession} /> : null}
                  {canGoIntoPlaylist(song) && context ? (
                    <Action icon="remove-circle-outline" label={t('Remove from playlist')}
                      keepOpen onPress={removeFromList} />
                  ) : null}
                  {visible('comments') && !audiobook && canShowComments(song) ? (
                    <Action icon="chatbubbles-outline" label={t('View comments')} onPress={() => dismissAction(() => {
                      if (!ownsMenuProfile()) return;
                      const session = openComments(song, !!extras.playerMenu);
                      router.push({ pathname: '/song-comments', params: { session } });
                    })} />
                  ) : null}
                  {visible('album') && albumTarget && !isCurrentDetail(pathname, 'album', albumTarget) ? (
                    <Action
                      icon="disc-outline"
                      label={t('Go to album')}
                      onPress={() => go(songAlbumHref(albumTarget, song.id))}
                    />
                  ) : null}
                  {visible('artist') && artistTarget && (artists.length > 1 || !isCurrentDetail(pathname, 'artist', artistTarget)) ? (
                    <Action
                      icon="person-outline"
                      label={t('Go to artist')}
                      onPress={() => {
                        if (artists.length > 1) {
                          // We close the sheet and, after its exit animation, open the
                          // picker (avoids two visible Modals at once).
                          dismissAction(() => {
                            openArtistPicker(artists);
                          });
                          return;
                        }
                        go(`/artist/${artistTarget}`);
                      }}
                    />
                  ) : null}
                  {visible('download') && downloaded ? (
                    <Action
                      icon="arrow-down-circle-outline"
                      label={t('Remove download')}
                      // Asks first, like albums and playlists do: this one used
                      // to delete on the spot (#48).
                      onPress={() => {
                        if (isOpenSession()) setConfirmDelete(beginRequest());
                      }}
                    />
                  ) : visible('download') && !offline && !song.url ? (
                    <Action
                      icon="download-outline"
                      label={t('Download')}
                      onPress={() => {
                        void downloadSong(song);
                        toast(t('Downloading…'));
                        close();
                      }}
                    />
                  ) : null}
                  {/* Downloaded songs only. Exporting one that is not on the
                      phone would be a download wearing another word: network,
                      time, data and a size worth warning about. That one is two
                      steps, Download and then Export, and both say what they
                      are (#57). */}
                  {visible('export') && downloaded ? (
                    <Action
                      icon="save-outline"
                      label={t('Export')}
                      keepOpen onPress={() => setMode('export')}
                    />
                  ) : null}
                  {showLyrics && visible('lyrics') ? (
                    <Action
                      icon="mic-outline"
                      label={t('Lyrics')}
                      onPress={() => {
                        if (extras.lyrics) dismissAction(extras.lyrics);
                        else go('/lyrics');
                      }}
                    />
                  ) : null}
                  {canGoIntoPlaylist(song) ? <>
                    {visible('lyricsTools') ? <Action icon="time-outline" label={t('Lyrics tools')} onPress={() => dismissAction(() => {
                      useLyricToolTarget.getState().open(song); router.push('/settings/lyrics-tools');
                    })} /> : null}
                    {visible('lyricSources') ? <Action icon="albums-outline" label={t('Lyric sources')} onPress={() => dismissAction(() => {
                      useLyricToolTarget.getState().open(song); router.push('/settings/lyric-sources');
                    })} /> : null}
                    {visible('lyricEditor') ? <Action icon="create-outline" label={t('Edit and export lyrics')} onPress={() => dismissAction(() => {
                      useLyricToolTarget.getState().open(song); router.push('/lyric-editor');
                    })} /> : null}
                    {visible('findMetadata') ? <Action icon="color-wand-outline" label={t('Metadata & scraping')} onPress={() => { const current = captureCustomizationOwner(); dismissAction(() => {
                      if (!current()) return; openMetadataTarget({ kind: 'song', id: song.id, title: song.title, songs: [song] }); router.push('/metadata');
                    }); }} /> : null}
                    {visible('localMetadata') ? <Action icon="pencil-outline" label={t('Local song metadata')} onPress={() => dismissAction(() => {
                      useLyricToolTarget.getState().open(song); router.push('/song-metadata');
                    })} /> : null}
                    {visible('shuffleLinks') ? <Action icon="link-outline" label={t('Linked shuffle groups')} onPress={() => dismissAction(() => {
                      router.push({ pathname: '/settings/shuffle-links', params: { id: song.id } });
                    })} /> : null}
                    {visible('lyricPoster') ? <Action icon="image-outline" label={t('Lyric poster')} onPress={() => dismissAction(() => {
                      useLyricToolTarget.getState().open(song); router.push('/lyric-poster');
                    })} /> : null}
                  </> : null}
                  {visible('lyricTranslation') ? <Action icon="language-outline" label={t('Offline lyric translation')} onPress={() => { const current=captureCustomizationOwner(); dismissAction(() => { if(current()){useLyricToolTarget.getState().open(song); router.push('/lyric-translate');} }); }} /> : null}
                  {visible('wordAlignment') ? <Action icon="timer-outline" label={t('Align lyric words')} onPress={() => { const current=captureCustomizationOwner(); dismissAction(() => { if(current()){useLyricToolTarget.getState().open(song); router.push('/lyric-align');} }); }} /> : null}
                  {visible('repeatRange') ? <Action icon="repeat-outline" label={t('A–B repeat')} onPress={() => dismissAction(() => router.push('/playback-range'))} /> : null}
                  {visible('bookmarks') && canRememberLongAudio(song) ? <Action icon="bookmark-outline" label={t('Long audio and bookmarks')} onPress={() => dismissAction(() => {
                    useLongAudioTarget.getState().open(song); router.push('/settings/long-audio');
                  })} /> : null}
                  {visible('chapters') ? <Action icon="list-outline" label={t('Chapters and chapter stop')} onPress={() => dismissAction(() => {
                    router.push({ pathname: '/settings/chapters', params: { id: song.id } });
                  })} /> : null}
                  {/* The player's buttons that are hidden from its bottom row,
                      so hiding them does not hide what they open (#248). */}
                  {extras.queue && visible('queue') ? (
                    <Action icon="layers-outline" label={t('View queue')} onPress={() => go('/queue')} />
                  ) : null}
                  {extras.devices && visible('devices') ? (
                    <Action
                      icon="laptop-outline"
                      label={t('Devices')}
                      onPress={() => {
                        const open = extras.devices!;
                        dismissAction(() => {
                          open();
                        });
                      }}
                    />
                  ) : null}
                  {extras.speed && visible('speed') ? (
                    <Action
                      icon="speedometer-outline"
                      label={t('Playback speed')}
                      onPress={() => {
                        const open = extras.speed!;
                        dismissAction(() => {
                          open();
                        });
                      }}
                    />
                  ) : null}
                  {/* Online only (similar songs are found by the server) and not for
                      stations (`url`), which have no "similar". */}
                  {visible('mix') && auth && auth.serverType !== 'jellyfin' && !offline && !song.url ? (
                    <Action
                      icon="pulse-outline"
                      label={t('Sonic discovery')}
                      onPress={() => dismissAction(() => {
                        if (ownsMenuProfile()) router.push({ pathname: '/sonic-mix', params: { id: song.id, title: song.title } });
                      })}
                    />
                  ) : null}
                  {visible('mix') && !offline && !song.url ? (
                    <Action
                      icon="sparkles-outline"
                      label={t('Start mix')}
                      onPress={() => {
                        if (!isOpenSession()) return;
                        const ticket = beginRequest();
                        actionClosing.current = true;
                        dismiss(() => {
                          if (requests.owns(ticket)) closeNow();
                        });
                        // The queue changes underneath without the song restarting, so
                        // without this nothing on screen says the mix actually began.
                        // And it's only said once tracks have arrived: announcing a
                        // mix that came up empty is how the failure stayed invisible.
                        void startRadio(song, t('Mix of “{name}”', { name: song.title })).then(
                          (started) => {
                            if (!requests.owns(ticket)) return;
                            toast(
                              started
                                ? t('Mix started')
                                : t("Couldn't find anything to mix with this song"),
                            );
                          },
                        );
                      }}
                    />
                  ) : null}
                  {/* Rate (Subsonic setRating): non-Jellyfin server account and not
                      radio. Offline is recorded and uploaded on reconnect (the local
                      profile has no account, so it doesn't appear there). */}
                  {visible('rating') && !!auth && serverType !== 'jellyfin' && !song.url ? (
                    <Action keepOpen icon="star-outline" label={t('Rate')} onPress={() => setMode('rating')} />
                  ) : null}
                  {visible('share') && (canShareLink || canShareImage || canSharePlatforms) ? (
                    <Action
                      icon="share-social-outline"
                      label={t(canShareImage && !canShareLink && !canSharePlatforms ? 'Share as image' : 'Share')}
                      keepOpen={canSharePlatforms || (canShareLink && canShareImage)}
                      onPress={canSharePlatforms || (canShareLink && canShareImage) ? () => setMode('share') : canShareImage ? shareImage : shareLink}
                    />
                  ) : null}
                  {visible('dislike') && !audiobook && !song.url ? (
                    <Action icon={disliked ? 'thumbs-down' : 'thumbs-down-outline'}
                      label={t(disliked ? 'Undo dislike' : 'Dislike song')}
                      onPress={() => dismissAction(() => {
                        if (!ownsMenuProfile()) return;
                        void usePlaybackAdaptations.getState().setDisliked(song, !disliked).catch(() => {
                          if (ownsMenuProfile()) toast(t("Couldn't save changes"));
                        });
                      })} />
                  ) : null}
                  {transitionPair ? (
                    <Action icon="git-merge-outline" label={t('Edit transition to next song')}
                      onPress={() => dismissAction(() => {
                        const current = currentTrackTransitionPair(song.id);
                        if (ownsMenuProfile() && current?.to.id === transitionPair.to.id) router.push('/transition-editor');
                      })} />
                  ) : null}
                  {visible('sleep') ? <Action
                    icon="moon-outline"
                    label={
                      sleepEndsAt
                        ? t('Sleep timer ({n} min left)', { n: minutesLeft(sleepEndsAt) })
                        : sleepSongsLeft > 0
                          ? t('Sleep timer ({n} songs left)', { n: sleepSongsLeft })
                          : sleepAtSongEnd
                            ? t('Sleep timer (end of song)')
                            : t('Sleep timer')
                    }
                    keepOpen onPress={() => setMode('sleep')}
                  /> : null}
                  {visible('info') ? <Action
                    icon="information-circle-outline"
                    label={t('Song information')}
                    onPress={() => {
                      dismissAction(() => {
                        useSongInfo.getState().open(song);
                      });
                    }}
                  /> : null}
                </MenuList>
              )}
            </View>
          </GestureDetector>
          </MenuContent>
          </MenuCardContext.Provider>
      </MenuGlassCardFrame>}

      <Dialog
        inlineMenu
        visible={confirmDelete !== null}
        title={t('Remove download?')}
        message={t('“{name}” will no longer be available offline.', { name: song.title })}
        confirmLabel={t('Remove')}
        destructive
        onCancel={() => {
          if (confirmDelete !== null && ownsConfirmation(confirmDelete)) cancelConfirmation();
        }}
        onConfirm={() => {
          if (confirmDelete === null || !ownsConfirmation(confirmDelete)) return;
          cancelConfirmation();
          // Undo is offered only after the owned removal succeeds.
          void removeSongDownloads([song.id],
            offline ? undefined : { label: t('Undo'), run: () => void downloadSong(song) });
          if (isCard) closeNow();
          else close();
        }}
      />

    </Modal>
  );
}

const styles = themed((colors) => ({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.backdrop },
  card: {
    position: 'absolute',
    backgroundColor: 'transparent',
    borderRadius: 28,
    overflow: 'hidden',
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.22)',
  },
  cardContent: { padding: 16 },
  cardHeaderRow: { gap: 10, paddingBottom: 12 },
  cardTitle: { fontSize: 17, fontWeight: '600' },
  cardArtist: { fontSize: 13 },
  cardAction: { minHeight: 48, paddingVertical: 10, gap: 12 },
  cardActionText: { fontSize: 17, flex: 1, flexShrink: 1 },
  shortcuts: { flexDirection: 'row', gap: 4, marginBottom: spacing.sm },
  shortcut: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4, paddingVertical: 4 },
  shortcutIcon: {
    width: 42, height: 42, borderRadius: radius.pill, backgroundColor: colors.surfaceHighlight,
    alignItems: 'center', justifyContent: 'center',
  },
  shortcutLabel: { maxWidth: '100%', color: colors.text, fontSize: fontSize.xs },
  modeValue: { color: colors.textSecondary, fontSize: 12, lineHeight: 18 },
  cardNote: { paddingLeft: 0 },
  cardNewPlaylistIcon: { width: 32, height: 32 },
  sheet: {
    position: 'absolute',
    bottom: 0,
    // Centred and no wider than a sheet wants to be (#131).
    alignSelf: 'center',
    width: '100%',
    maxWidth: SHEET_MAX_WIDTH,
    backgroundColor: 'transparent',
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    paddingHorizontal: spacing.lg,
    // Smaller than the old spacing.lg because the grabber below already brings
    // its own margin: together they add up to the same top gap as before.
    paddingTop: spacing.sm,
  },
  // Spotify's little handle. Its only job is to advertise the drag gesture,
  // so it stays discreet: it must read as an affordance, not as a control.
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.textMuted,
    opacity: 0.5,
    marginBottom: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingBottom: spacing.md,
  },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  artist: { color: colors.textSecondary, fontSize: fontSize.sm, flexShrink: 1 },
  divider: { height: 1, backgroundColor: colors.border, marginBottom: spacing.sm },
  ratingRow: { alignItems: 'center', paddingVertical: spacing.sm, marginBottom: spacing.sm },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  actionText: { color: colors.text, fontSize: fontSize.md },
  // Aligned with the action labels above it, so it reads as part of the list
  // rather than as a banner dropped on top of it.
  note: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    paddingBottom: spacing.sm,
    paddingLeft: 24 + spacing.lg,
  },
  newPlaylistIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
