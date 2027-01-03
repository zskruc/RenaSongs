/**
 * Root layout: global providers and session control. Routes are protected
 * depending on whether a session is active, using expo-router's Stack.Protected.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Font from 'expo-font';
import { Stack } from 'expo-router';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Freeze } from 'react-freeze';

import { AppStartupTab } from '@/components/AppStartupTab';
import { ArtistPickerSheet } from '@/components/ArtistPickerSheet';
import { BarBlurTarget } from '@/components/BarBlur';
import { BatteryWarning } from '@/components/BatteryWarning';
import { LocalPodcastTracker } from '@/components/LocalPodcastTracker';
import { CarAutoSync } from '@/components/CarAutoSync';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { FrameMeter } from '@/components/FrameMeter';
import { PlaybackColorWarmup } from '@/components/PlaybackColorWarmup';
import { ListeningStatsTracker } from '@/components/ListeningStatsTracker';
import { LongAudioTracker } from '@/components/LongAudioTracker';
import { GlobalMiniPlayer } from '@/components/GlobalMiniPlayer';
import { PlayerArtworkOverlay } from '@/components/PlayerArtworkOverlay';
import { PlayerUnderlayTransform } from '@/components/PlayerUnderlayTransform';
import { RootImageResourceProvider, RootScreenImageResources } from '@/components/RouteImageResources';
import { BottomScrollEdge } from '@/components/BottomScrollEdge';
import { GlobalTabBar } from '@/components/GlobalTabBar';
import { LiquidDockProvider } from '@/hooks/useLiquidDock';
import { MediaMenuSheet } from '@/components/MediaMenuSheet';
import { MenuOriginBoundary } from '@/components/MenuOriginBoundary';
import { ArtistMenuSheet } from '@/components/ArtistMenuSheet';
import { PodcastMenuSheet } from '@/components/PodcastMenuSheet';
import { GlobalPlaylistPicker } from '@/components/PlaylistPickerSheet';
import { GlobalShareSheet } from '@/components/ShareSheet';
import { SongInfoSheet } from '@/components/SongInfoSheet';
import { WidgetExtrasBridge } from '@/components/WidgetExtrasBridge';
import { LyricsTypographyProvider } from '@/components/LyricsTypography';
import { initListeningTools, useListeningTools } from '@/store/listeningTools';
import { SongMenuSheet } from '@/components/SongMenuSheet';
import { Toast } from '@/components/Toast';
import { UpdatePrompt } from '@/components/UpdatePrompt';
import { installAppFont, publishAppFont, setAppFont } from '@/lib/appFont';
import { initAppLocale } from '@/lib/appLocale';
import { initHomeWidget } from '@/lib/homeWidget';
import { loadCustomFont } from '@/lib/customFont';
import { removeLegacyRadioCovers } from '@/lib/legacyRadioCovers';
import { startPerfLog } from '@/lib/perfLog';
import { captureMenuTouchMove, captureMenuTouchStart } from '@/lib/menuOrigin';
import { queryClient } from '@/lib/query';
import { primaryUrl } from '@/lib/serverUrls';
import { playerModalAnimation } from '@/lib/amllPlayerTransition';
import { buildPrimuseAlbumPalette } from '@/lib/primuseAlbumPalette';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { usePodcastStorageMaintenance } from '@/hooks/usePodcastStorageMaintenance';
import { useCatalogMaintenance } from '@/hooks/useCatalogMaintenance';
import { usePodcastAutoRefresh } from '@/hooks/usePodcastAutoRefresh';
import { useLocalAutoRefresh } from '@/hooks/useLocalAutoRefresh';
import { useAutoDownloads } from '@/store/autoDownloads';
import { checkAutoUrlNow, initAutoUrl } from '@/store/autoUrl';
import { useDownloads } from '@/store/downloads';
import { useEqualizer } from '@/store/equalizer';
import { useGlassTuning } from '@/store/glassTuning';
import { useLastPlayed } from '@/store/lastPlayed';
import { useLibraries } from '@/store/libraries';
import { useLibraryMirror } from '@/store/libraryMirror';
import { initNetworkType } from '@/store/networkType';
import { useOfflineQueue } from '@/store/offlineQueue';
import { usePins } from '@/store/pins';
import { usePlayCounts } from '@/store/playCounts';
import { initAudiobookProgressTracking, initRemoteIntegration, usePlayerStore } from '@/store/player';
import { usePodcastDownloads } from '@/store/podcastDownloads';
import { usePlayHistory } from '@/store/playHistory';
import { initializePlaybackAdaptations } from '@/store/playbackAdaptations';
import { PlaybackMetadataAssists } from '@/components/PlaybackMetadataAssists';
import { useRecentSearches } from '@/store/recentSearches';
import { syncHeadsetMultiTap } from '@/store/castMedia';
import { APP_FONT_FAMILY, useSettings } from '@/store/settings';
import { useSongCache } from '@/store/songCache';
import { useSortPrefs } from '@/store/sortPrefs';
import { initShufflePreferences } from '@/store/shufflePreferences';
import { colors, themeMode, useTheme } from '@/theme';

// Patches Text/TextInput once, before the first render.
installAppFont();

/** How long the offline copy of the library waits before being read, when the
 *  app has a server and nothing is going to ask for it yet. */
const MIRROR_DELAY_MS = 15_000;

type RootScreenLayoutProps = Parameters<NonNullable<ComponentProps<typeof Stack>['screenLayout']>>[0];
function renderRootScreen({ route, children }: RootScreenLayoutProps) {
  return <RootScreenImageResources routeKey={route.key}>
    <PlayerUnderlayTransform routeKey={route.key} routeName={route.name}>{children}</PlayerUnderlayTransform>
  </RootScreenImageResources>;
}

/** Queue and lyrics are whole screens. On iOS `modal` is a sheet that stops
 *  short of the top, so there they need the full-screen one. */
const FULL_MODAL = {
  presentation: Platform.OS === 'ios' ? 'fullScreenModal' : 'modal',
  animation: Platform.OS === 'ios' ? 'fade' : 'fade_from_bottom',
} as const;

// Keep the already-drawn player attached below lyrics on Android. Lyrics paints
// its own opaque background; the native container must not detach the player
// and expose the window's black background while rebuilding it on return.
const LYRICS_MODAL = Platform.OS === 'android' ? {
  presentation: 'containedTransparentModal',
  animation: 'none',
  contentStyle: { backgroundColor: 'transparent' },
} as const : FULL_MODAL;

/*
 * There is no `dangerouslySingular` on any route here, and there is not going
 * to be. It asks the router for one screen per name, and the router delivers by
 * taking the existing route out of the middle of the stack and pushing it again
 * on the end with the same key. react-native-screens does not survive that
 * reorder: the Screen on top comes back with no content in it at all, no
 * `ScreenContentWrapper`, nothing to touch, while JS carries on running.
 *
 * It froze the app twice from two different directions. First on ordinary
 * screens (#148): album → its artist → an album of that artist → its artist
 * again → back → back, and the last frame sits there answering nothing. Taking
 * it off those left it on the three modals, on the argument that the mini
 * player is the only thing that opens the player and is hidden while the player
 * is up, so the player could never be opened from above itself.
 *
 * That was wrong, and it froze the app again. The mini player is hidden while
 * the player is the TOP route, not while it is anywhere in the stack, and the
 * player pushes the artist and the album screens without closing itself. So:
 * player → artist → an album, and the mini player is back with a player still
 * buried underneath; tapping it pushes a route that is already down there, and
 * the reorder happens. Worse than #148, because a transparent modal with
 * nothing in it is invisible: the screen behind shows through, everything looks
 * normal and nothing answers. Kill-the-app frozen.
 *
 * The duplicate screens it was there to prevent are handled by `pushOnce`,
 * which debounces the tap and never touches the stack.
 */

/**
 * Android Recents captures the retained native stack while the app backgrounds.
 * Suspense hiding disconnects layout effects and can clear only some player
 * layers before that capture. Keep Android mounted; foreground effects still
 * pause work, and the resource boundary parks only retired navigation pages.
 */
function useAway(): boolean {
  const [away, setAway] = useState(() => Platform.OS !== 'android' && AppState.currentState === 'background');
  useEffect(() => {
    if (Platform.OS === 'android') return;
    const sub = AppState.addEventListener('change', (state) => {
      // Inactive can still be visible behind the notification shade or a call.
      if (state === 'background') setAway(true);
      else if (state === 'active') setAway(false);
    });
    return () => sub.remove();
  }, []);
  return away;
}

export default function RootLayout() {
  useEffect(() => {
    void useGlassTuning.getState().hydrate();
  }, []);
  // The selected font is applied on every render (and after hydrating settings):
  // so everything that gets repainted picks up the current family.
  const appFont = useSettings((s) => s.appFont);
  const appTextScale = useSettings((s) => s.appTextScale);
  const customFontFamily = useSettings((s) => s.customFontFamily);
  const customFontUri = useSettings((s) => s.customFontUri);
  // The custom family that has actually finished loading. Keyed by name, not a
  // flag: settings hydrate after the first render, and a flag already set by
  // then would apply a family that isn't loaded yet.
  const [loadedCustom, setLoadedCustom] = useState<string | null>(null);

  useEffect(() => {
    if (appFont !== 'custom' || !customFontFamily || !customFontUri) return;
    let cancelled = false;
    void loadCustomFont(customFontFamily, customFontUri).then((ok) => {
      if (!cancelled && ok) setLoadedCustom(customFontFamily);
    });
    return () => { cancelled = true; };
  }, [appFont, customFontFamily, customFontUri]);

  // Apply the font to the JSX runtime patch. A custom font that isn't loaded
  // (yet, or at all) leaves the system font.
  const effectiveFontFamily = appFont === 'custom'
    ? customFontFamily && (loadedCustom === customFontFamily || Font.isLoaded(customFontFamily))
      ? customFontFamily
      : undefined
    : APP_FONT_FAMILY[appFont];
  setAppFont(effectiveFontFamily, appTextScale);
  useLayoutEffect(() => {
    publishAppFont();
  }, [effectiveFontFamily, appTextScale]);
  // The appearance. Everything mounted beside the Stack below (mini player, tab
  // bar, sheets, toast) repaints from here; the screens inside subscribe on
  // their own, because a stack keeps them mounted and out of this render.
  const palette = useTheme();
  const headsetMultiTap = useSettings((s) => s.hydrated && s.headsetMultiTap);
  useEffect(() => { syncHeadsetMultiTap(headsetMultiTap); }, [headsetMultiTap]);
  const playerPresentation = useSettings((state) => state.playerPresentation);
  const primuseAlbum = useSettings((state) => state.albumStyle === 'primuse');
  const primusePlaylist = useSettings((state) => state.playlistStyle === 'primuse');
  const primuseLoadingColor = buildPrimuseAlbumPalette(undefined, themeMode() === 'dark').backgroundTop;
  // The window behind everything the app draws. It shows through for an instant
  // between screens and under an overscroll, and left at the launch colour it
  // was a dark flash in the middle of the light theme.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(palette.background);
  }, [palette.background]);

  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const offlineSource = useAuthStore((s) => s.offlineSource);
  const hydrating = useAuthStore((s) => s.hydrating);
  const settingsLoaded = useSettings((s) => s.loadedOnce);
  const hydrate = useAuthStore((s) => s.hydrate);
  const downloadsHydrated = useDownloads((s) => s.hydrated);
  const podcastDownloadsHydrated = usePodcastDownloads((s) => s.hydrated);
  const ready = !!auth || (offline && !!offlineSource);
  // Active profile identified to reload recent searches when switching.
  // Depends on the profile's own name, not the active URL: when switching
  // networks that URL changes but we stay on the same profile, so it must not
  // reinitialize.
  const activeProfile = auth
    ? `${primaryUrl(auth)}|${auth.username}`
    : offline
      ? 'offline'
      : '';
  const currentProfile = profileScopeId();
  const launchProfile = useRef<string | null | undefined>(hydrating ? undefined : null);
  const launchForeground = useRef(AppState.currentState !== 'background');
  const queueRestore = useMemo(() => ({ profile: currentProfile, ready: ready && !hydrating && settingsLoaded && downloadsHydrated }),
    [currentProfile, ready, hydrating, settingsLoaded, downloadsHydrated]);
  const [queueReadyRequest, setQueueReadyRequest] = useState<typeof queueRestore>();

/**
   * Once, when the app starts, and only what belongs to the phone rather than
   * to whoever is signed in: the equaliser, the network watcher, the remote
   * control, the measuring.
   *
   * All of it used to sit with the per-profile work below, in one effect keyed
   * on the profile, so switching server ran the whole opening of the app again
   * — on a large library, a second and a half of rehydrating downloads. What
   * does belong to a profile stayed there, and had to: read before the session
   * is restored, a profile's settings come back as factory defaults.
   */
  useEffect(() => {
    // Before anything else, so the first seconds count too.
    startPerfLog();
    void removeLegacyRadioCovers();
    // Equalizer: reads device capabilities and applies saved settings. Not the
    // profile's: it belongs to the phone and its output.
    void useEqualizer.getState().hydrate();
    initNetworkType();
    // Server URL switching on network change (profiles with multiple URLs).
    initAutoUrl();
    initRemoteIntegration();
    initAudiobookProgressTracking();
    initShufflePreferences();
    initializePlaybackAdaptations();
    initListeningTools();
    // The widget, the Quick Settings tile and the launcher shortcuts.
    initHomeWidget();
    // The language in Android's per-app language setting, both ways.
    initAppLocale();
  }, []);

  useEffect(() => { void hydrate(); }, [hydrate]);

  /**
   * And this much again whenever the profile changes, because it is the
   * profile's: its downloads, its mirror, its libraries, its server.
   */
  useEffect(() => {
    if (hydrating) return;
    let active = true;
    const ownsProfile = () => active && profileScopeId() === currentProfile;
    // Everything below is the profile's, and read under its own key: the
    // settings, what you searched, what you played, what you pinned. Read
    // before the session is restored they come back as factory defaults, which
    // is what happened when they were moved up to the effect above.
    void useSettings.getState().hydrate();
    void useRecentSearches.getState().hydrate();
    void usePlayCounts.getState().hydrate();
    void usePlayHistory.getState().hydrate();
    void useSortPrefs.getState().hydrate();
    void useLastPlayed.getState().hydrate();
    void usePins.getState().hydrate();
    void useAutoDownloads.getState().hydrate();
    // Restore the session first so downloads hydrate from the correct account.
    // The song cache first: offline, what the restored queue can play is read
    // from both, and the queue waits on the downloads alone.
    const downloadsReady = (async () => {
      await useListeningTools.getState().load().catch(() => {});
      if (!ownsProfile()) return;
      await useSongCache.getState().hydrate();
      if (!ownsProfile()) return;
      await useDownloads.getState().hydrate();
      if (ownsProfile()) await usePodcastDownloads.getState().hydrate();
    })();
    // Mirror + outbox for offline. Offline it is the library, so it is opened
    // right away: a query could otherwise resolve before it is readable and
    // stay empty until manually reloaded. Online nothing reads it, only writes
    // to it, so it waits.
    //
    // The wait was written for the mirror that was one JSON file, where opening
    // it meant parsing tens of MB on the JS thread in the middle of the cold
    // start, which is where the app was left showing placeholders (#50). It has
    // been SQLite since 0.6.0 and opening it is cheap, but the first open after
    // upgrading still migrates whatever JSON is on disk, and that one is as
    // expensive as it ever was (see `migrateFromJson`).
    const startMirror = () =>
      Promise.all([
        useLibraryMirror.getState().load(),
        useOfflineQueue.getState().load(),
      ]).then(() => {
        if (ownsProfile() && useAuthStore.getState().offline) {
          void queryClient.invalidateQueries({ queryKey: ['playlists'] });
          void queryClient.invalidateQueries({ queryKey: ['starred'] });
        }
      });
    const mirrorReady = useAuthStore.getState().offline
      ? startMirror()
      : new Promise<void>((resolve) => setTimeout(() => {
        resolve(ownsProfile() ? startMirror() : undefined);
      }, MIRROR_DELAY_MS));
    // Pruning waits for a verified download index and an idle foreground
    // session, independently of whether startup was able to finish.
    void Promise.all([downloadsReady, mirrorReady]).catch(() => {});
    // The server may be a different one, so where it answers is asked again.
    checkAutoUrlNow();
    // Libraries: hydrates the saved filter and refreshes the server list.
    void useLibraries
      .getState()
      .hydrate()
      .then(() => {
        const current = useAuthStore.getState().auth;
        if (current && ownsProfile()) void useLibraries.getState().load(current);
      }).catch(() => {});
    return () => { active = false; };
  }, [hydrating, currentProfile]);

  // Only the profile present when the session hydrates owns the launch.
  // Later logins, profile changes and remounts restore paused as usual.
  // Never before the downloads are in memory: a server profile is ready as
  // soon as the session is restored, which is earlier, and offline a queue
  // loaded against an empty map looks like nothing in it was downloaded.
  useEffect(() => {
    if (!hydrating && launchProfile.current === undefined) launchProfile.current = ready ? queueRestore.profile : null;
    // Leaving during session hydration or queue loading cancels autoplay,
    // even if the app comes back before the read completes.
    const watcher = launchProfile.current !== null && launchForeground.current ? AppState.addEventListener('change', (state) => {
      if (state !== 'active') launchForeground.current = false;
    }) : undefined;
    if (!queueRestore.ready || profileScopeId() !== queueRestore.profile) return () => watcher?.remove();
    let active = true;
    const launchVisible = launchProfile.current === queueRestore.profile
      ? () => active && launchForeground.current && AppState.currentState === 'active'
      : undefined;
    launchProfile.current = null;
    void usePlayerStore.getState().restoreQueue(launchVisible).then(() => {
      if (active && profileScopeId() === queueRestore.profile) setQueueReadyRequest(queueRestore);
    }).catch(() => {}).finally(() => watcher?.remove());
    return () => { active = false; watcher?.remove(); };
  }, [hydrating, ready, queueRestore]);
  const maintenanceReady = !hydrating && ready && downloadsHydrated && podcastDownloadsHydrated
    && queueReadyRequest === queueRestore;
  usePodcastStorageMaintenance(maintenanceReady);
  useCatalogMaintenance(maintenanceReady);
  usePodcastAutoRefresh(maintenanceReady);
  useLocalAutoRefresh(maintenanceReady);
  const navidromeProfile = auth?.serverType === 'navidrome';
  useEffect(() => {
    if (!maintenanceReady || !navidromeProfile || offline) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (state: string) => {
      clearTimeout(timer);
      if (state !== 'active') return;
      timer = setTimeout(() => {
        const owner = useAuthStore.getState().auth;
        if (owner?.serverType === 'navidrome' && profileScopeId() === currentProfile && AppState.currentState === 'active') {
          void import('@/lib/staleDownloads').then(({ fixStaleDownloads }) => fixStaleDownloads(owner)).catch(() => {});
        }
      }, 60_000);
    };
    schedule(AppState.currentState);
    const subscription = AppState.addEventListener('change', schedule);
    return () => { subscription.remove(); clearTimeout(timer); };
  }, [currentProfile, maintenanceReady, navidromeProfile, offline]);

  // Keep screen awake (setting). The native flag only acts with the app in
  // the foreground, so it doesn't waste extra battery in the background.
  const keepScreenAwake = useSettings((s) => s.keepScreenAwake);
  const away = useAway();
  useEffect(() => {
    if (!keepScreenAwake) return;
    void activateKeepAwakeAsync('setting');
    return () => {
      void deactivateKeepAwake('setting');
    };
  }, [keepScreenAwake]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}
      onStartShouldSetResponderCapture={(event) => { captureMenuTouchStart(event); return false; }}
      onMoveShouldSetResponderCapture={(event) => { captureMenuTouchMove(event); return false; }}>
      <MenuOriginBoundary />
      <QueryClientProvider client={queryClient}>
        <LyricsTypographyProvider>
        <LiquidDockProvider>
        {/* The clock and the battery at the top, and the gesture pill or the
            buttons at the bottom, are painted by the system over our
            background: dark on the light theme, light on the dark one. */}
        <StatusBar style={themeMode() === 'light' ? 'dark' : 'light'} />
        <NavigationBar style={themeMode() === 'light' ? 'dark' : 'light'} />
        {hydrating || !settingsLoaded ? (
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.background,
            }}
          >
            <ActivityIndicator color={colors.accent} size="large" />
          </View>
        ) : (
          <ErrorBoundary>
          <View style={{ flex: 1 }}>
            <Freeze freeze={away}>
            <BarBlurTarget>
            <RootImageResourceProvider>{(imageResourceListeners) =>
            <Stack
              screenListeners={imageResourceListeners}
              screenLayout={renderRootScreen}
              screenOptions={({ route }) => ({
                headerShown: false,
                // Keep settings content opaque throughout Android navigation,
                // including settings routes registered automatically by Router.
                animation: Platform.OS === 'android' && route.name.startsWith('settings/')
                  ? 'none'
                  : 'fade',
                // The screen-layout boundary keeps a bounded set of back/modal
                // underlays live, then commits image-resource release before
                // parking older page state. Native freezing here would prevent
                // that release from ever reaching Fabric.
                freezeOnBlur: false,
                // The native route exists before its React artwork scene.
                // Match Primuse's loading field rather than exposing a white
                // light-theme frame at the start of its transition.
                contentStyle: { backgroundColor: route.name === 'album/[id]' && primuseAlbum
                  || route.name === 'playlist/[id]' && primusePlaylist ? primuseLoadingColor : colors.background },
              })}
            >
              <Stack.Protected guard={ready}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="album/[id]" />
                <Stack.Screen name="playlist/[id]" />
                <Stack.Screen name="playlist-organization" />
                <Stack.Screen name="artist/[id]" />
                <Stack.Screen name="artist/discography/[id]" />
                <Stack.Screen name="browse/albums" />
                <Stack.Screen name="browse/artists" />
                <Stack.Screen name="album-eras" />
                <Stack.Screen name="album-years/[year]" />
                <Stack.Screen name="recommendations" />
                <Stack.Screen name="podcast-discover" />
                <Stack.Screen name="podcast-smart-lists" />
                <Stack.Screen name="browse/folder/[id]" />
                <Stack.Screen name="genres" />
                <Stack.Screen name="genre/[name]" />
                <Stack.Screen name="radio" />
                <Stack.Screen name="radio-history" />
                <Stack.Screen name="openlist" />
                <Stack.Screen name="artist-radio" />
                <Stack.Screen name="favorites" />
                <Stack.Screen name="favorites-add" />
                <Stack.Screen name="history" />
                <Stack.Screen name="home-top-artists" />
                <Stack.Screen name="lyric-poster" />
                <Stack.Screen name="share-card" options={FULL_MODAL} />
                <Stack.Screen name="settings/index" />
                <Stack.Screen name="settings/account" />
                <Stack.Screen name="settings/longform" />
                <Stack.Screen name="settings/storage" />
                <Stack.Screen name="settings/data-tools" />
                <Stack.Screen name="settings/preferences-file" />
                <Stack.Screen name="settings/page-layouts" />
                <Stack.Screen name="settings/home-layout" />
                <Stack.Screen name="settings/home-editor" />
                <Stack.Screen name="settings/interface" />
                <Stack.Screen name="settings/lyrics" />
                <Stack.Screen name="settings/search" />
                <Stack.Screen name="settings/downloads" />
                <Stack.Screen name="settings/podcast-storage" />
                <Stack.Screen name="settings/download-manager" />
                <Stack.Screen name="settings/media-cache" />
                <Stack.Screen name="settings/cache" />
                <Stack.Screen name="settings/library" />
                <Stack.Screen name="settings/listening-stats" />
                <Stack.Screen name="settings/listening-year" />
                <Stack.Screen name="settings/smart-playlists" />
                <Stack.Screen name="settings/duplicates" />
                <Stack.Screen name="settings/playlist-exchange" />
                <Stack.Screen name="settings/playback" />
                <Stack.Screen name="settings/playback-assists" />
                <Stack.Screen name="transition-editor" />
                <Stack.Screen name="settings/player" />
                <Stack.Screen name="settings/player-menu" />
                <Stack.Screen name="settings/customize-player" />
                <Stack.Screen name="settings/player-layout" />
                <Stack.Screen name="settings/lyrics-tools" />
                <Stack.Screen name="settings/lyric-sources" />
                <Stack.Screen name="settings/long-audio" />
                <Stack.Screen name="settings/shuffle" />
                <Stack.Screen name="settings/silence-trim" />
                <Stack.Screen name="settings/language" />
                <Stack.Screen name="settings/font" />
                <Stack.Screen name="settings/personalization" />
                <Stack.Screen name="settings/glass" />
                <Stack.Screen name="settings/home-chips" />
                <Stack.Screen name="settings/home-sections" />
                <Stack.Screen name="settings/home-playlist-groups" />
                <Stack.Screen name="settings/music-tools" />
                <Stack.Screen name="settings/wifi-transfer" />
                <Stack.Screen name="settings/home-widgets" />
                <Stack.Screen name="settings/pending-marks" />
                <Stack.Screen name="widget-listening" />
                <Stack.Screen name="settings/personal-backup" />
                <Stack.Screen name="settings/playlist-recovery" />
                <Stack.Screen name="settings/discovery-layout" />
                <Stack.Screen name="settings/music-search" />
                <Stack.Screen name="settings/local-customizations" />
                <Stack.Screen name="settings/lyric-fonts" />
                <Stack.Screen name="settings/listening-tools" />
                <Stack.Screen name="settings/shuffle-links" />
                <Stack.Screen name="settings/chapters" />
                <Stack.Screen name="listening-intents" />
                <Stack.Screen name="radio-discover" />
                <Stack.Screen name="media-collections" />
                <Stack.Screen name="lyric-editor" />
                <Stack.Screen name="song-metadata" />
                <Stack.Screen name="metadata/index" />
                <Stack.Screen name="metadata/song" />
                <Stack.Screen name="metadata/batch" />
                <Stack.Screen name="metadata/bulk" />
                <Stack.Screen name="metadata/bulk-task" />
                <Stack.Screen name="metadata/rules" />
                <Stack.Screen name="metadata/sources" />
                <Stack.Screen name="metadata/artwork" />
                <Stack.Screen name="metadata/insight" />
                <Stack.Screen name="metadata/task" />
                <Stack.Screen name="cue-import" />
                <Stack.Screen name="local-podcasts" />
                <Stack.Screen name="lyric-translate" />
                <Stack.Screen name="lyric-align" />
                <Stack.Screen name="playback-range" />
                <Stack.Screen name="publisher-transcript" />
                <Stack.Screen name="settings/loudness-analysis" />
                <Stack.Screen name="settings/recently-deleted" />
                <Stack.Screen name="settings/equalizer" />
                <Stack.Screen name="settings/scrobbling" />
                <Stack.Screen name="settings/theme" />
                <Stack.Screen name="settings/about" />
                <Stack.Screen name="artist/songs/[id]" />
                <Stack.Screen name="audiobooks" />
                <Stack.Screen name="browse/songs" />
                <Stack.Screen name="podcast-episode/[id]" />
                <Stack.Screen name="podcast-favorites" />
                <Stack.Screen name="podcast/[id]" />
                <Stack.Screen name="podcasts" />
                <Stack.Screen name="settings/audiobooks" />
                <Stack.Screen name="settings/car" />
                <Stack.Screen name="settings/diagnostics" />
                <Stack.Screen name="settings/explore-sections" />
                <Stack.Screen name="settings/greeting" />
                <Stack.Screen name="settings/home-buttons" />
                <Stack.Screen name="settings/home-title" />
                <Stack.Screen name="settings/library-chips" />
                <Stack.Screen name="settings/navigation-bar" />
                <Stack.Screen name="settings/network" />
                <Stack.Screen name="settings/player-buttons" />
                <Stack.Screen name="settings/quick-grid" />
                <Stack.Screen name="settings/song-lists" />
                <Stack.Screen name="settings/whats-new" />
                <Stack.Screen name="sonic-mix" />
                <Stack.Screen name="settings/comments" />
                <Stack.Screen name="song-comments" options={{
                  presentation: 'formSheet', animation: 'default',
                  sheetAllowedDetents: [0.5, 1], sheetInitialDetentIndex: 0,
                  sheetGrabberVisible: true, sheetCornerRadius: 28,
                  sheetElevation: 0, contentStyle: { backgroundColor: 'transparent' },
                }} />
              </Stack.Protected>
              <Stack.Protected guard={offline && !auth && !offlineSource}>
                <Stack.Screen name="offline" />
              </Stack.Protected>
              <Stack.Protected guard={!auth && !offline}>
                <Stack.Screen name="login" />
              </Stack.Protected>
              {/* Modals shared by server and offline (require active song).
                  Open from the bottom but with the short variant
                  (fade_from_bottom): native slide_from_bottom takes ~350 ms
                  fixed and opening the player felt slow. */}
              {/* containedTransparentModal (not plain modal nor transparentModal)
                  so the screen behind stays composited within the same stack
                  container and shows through while dragging the player down to
                  dismiss (Spotify-style reveal). On Android a plain
                  transparentModal is a separate window and only black shows
                  behind. The custom drag lives in player.tsx and translates the
                  opaque surface over it. */}
              <Stack.Screen
                name="player"
                options={({ route }) => ({
                  presentation: 'containedTransparentModal',
                  // Pulled up out of the mini player it has no animation of its
                  // own: the finger is what brings it up (see `playerReveal`).
                  animation: playerModalAnimation(playerPresentation,
                    !!(route.params as { reveal?: string } | undefined)?.reveal),
                  // AMLL owns the whole surface's entry/exit. A second native
                  // gesture/animation would detach its backdrop before handoff.
                  gestureEnabled: playerPresentation !== 'amll',
                  // Override the global opaque contentStyle: without this the
                  // modal container itself is painted with colors.background and
                  // dragging the player only exposes that dark surface, never the
                  // screen behind.
                  contentStyle: { backgroundColor: 'transparent' },
                })}
              />
              <Stack.Screen
                name="queue"
                options={FULL_MODAL}
              />
              <Stack.Screen
                name="lyrics"
                options={LYRICS_MODAL}
              />
            </Stack>
            }</RootImageResourceProvider>
            </BarBlurTarget>
            {auth || offline ? <AppStartupTab /> : null}
            {auth || offline ? <BottomScrollEdge /> : null}
            {auth || offline ? <GlobalMiniPlayer /> : null}
            {auth || offline ? <GlobalTabBar /> : null}
            {auth || offline ? <PlayerArtworkOverlay /> : null}
            {auth || offline ? <SongMenuSheet /> : null}
            {auth || offline ? <SongInfoSheet /> : null}
            {auth || offline ? <ArtistPickerSheet /> : null}
            {auth || offline ? <MediaMenuSheet /> : null}
            {auth || offline ? <ArtistMenuSheet key={activeProfile} /> : null}
            {auth || offline ? <PodcastMenuSheet key={activeProfile} /> : null}
            {auth || offline ? <GlobalPlaylistPicker /> : null}
            {auth || offline ? <GlobalShareSheet /> : null}
            </Freeze>
            {/* Background playback, car sync and lifecycle counters keep running
                independently of the visible screens. */}
            <FrameMeter />
            {auth || offline ? <PlaybackColorWarmup /> : null}
            {auth || offline ? <PlaybackMetadataAssists /> : null}
            {auth || offline ? <ListeningStatsTracker /> : null}
            {auth || offline ? <LongAudioTracker /> : null}
            <WidgetExtrasBridge />
            {auth || offline ? <><CarAutoSync /><LocalPodcastTracker /></> : null}
            {auth || offline ? <BatteryWarning /> : null}
            {/* Not behind the profile guard on a whim: the check reaches
                GitHub, not the music server, and somebody stuck on the login
                screen because a two-release-old bug is exactly who needs it. */}
            <UpdatePrompt />
            <Toast />
          </View>
          </ErrorBoundary>
        )}
        </LiquidDockProvider>
        </LyricsTypographyProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
