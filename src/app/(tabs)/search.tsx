import { displayedCount } from '@/lib/catalog/playlistCounts';
import { usePlaylistDisplayCounts } from '@/store/libraryMirror';
/** Album and song search on the server. */
import { GlassBackdrop, GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useQuery } from '@tanstack/react-query';
import { Link, router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
// gesture-handler ScrollView: needed so the song row swipe-to-queue coexists
// with scrolling (see TrackRow).
import { ScrollView } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { musicIndexIdentity, searchMusicIndex } from '@/lib/musicDiscoveryIndex';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { normQ } from '@/lib/librarySort';
import { isManualOffline } from '@/api/netGate';
import { useLibraries } from '@/store/libraries';
import { resolvedSearchFilter } from '@/lib/discoveryPreferences';
import { useDiscoveryPreferences } from '@/store/discoveryPreferences';
import { COVER, coverArtUrl, getPlaylists, search } from '@/api/data';
import type { Album, RadioStation } from '@/api/subsonic';
import { resolveStationPlayback } from '@/lib/radioStationPlayback';
import { getRadioStations } from '@/api/backend';
import { AlbumCard } from '@/components/AlbumCard';
import { Cover } from '@/components/Cover';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { Message } from '@/components/Message';
import { OfflineIndicator } from '@/components/OfflineIndicator';
import { SearchResultGrid } from '@/components/SearchResultGrid';
import { TrackRow } from '@/components/TrackRow';
import { useDebounce } from '@/hooks/useDebounce';
import { useCachedLyricSearch } from '@/hooks/useCachedLyricSearch';
import { usePlaylistOrganization } from '@/store/playlistOrganization';
import { usePlaylistSongSearch } from '@/hooks/usePlaylistSongSearch';
import { songsLabel, useT } from '@/i18n';
import { haptic } from '@/lib/haptics';
import { onTabReselect, takeSearchFocus } from '@/lib/tabOrigin';
import { bump } from '@/lib/perfLog';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { playCachedLyricResult } from '@/lib/cachedLyricPlayback';
import { useToast } from '@/store/toast';
import { currentSearchData, musicQueryReady, readCurrentSearch, searchGridGeometry, searchGridItems, searchRequestKey } from '@/lib/searchGrid';
import { useMediaMenu } from '@/store/mediaMenu';
import { currentSong, usePlayerStore } from '@/store/player';
import { ownsRecentSearches, useRecentSearches, type RecentItem } from '@/store/recentSearches';
import { useSettings } from '@/store/settings';
import { useAccent } from '@/hooks/useAccent';
import { useAppleMusicStyle } from '@/hooks/useAppleMusicStyle';
import { appleMusicStyles } from '@/theme/appleMusic';
import { colors, fontSize, radius, spacing, themed, useTheme, tracking } from '@/theme';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';

const AnimatedScrollView = Animated.createAnimatedComponent(ScrollView);
const EMPTY_RECENTS: RecentItem[] = [];

/**
 * What the chips under the box narrow the answer to.
 *
 * One of the five kinds this screen can show, or all of them. Radio is in here
 * because the screen searches stations too, and it is the one that is not
 * always there: a Jellyfin account does not manage them and offline there is
 * nothing to stream (see the query).
 */
type SearchFilter = 'all' | 'songs' | 'artists' | 'albums' | 'playlists' | 'radio' | 'lyrics';

/** In the order the chips read, which is the order the results come in. */
const FILTERS: { key: SearchFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'songs', label: 'Songs' },
  { key: 'lyrics', label: 'Lyrics' },
  { key: 'artists', label: 'Artists' },
  { key: 'albums', label: 'Albums' },
  { key: 'playlists', label: 'Playlists' },
  { key: 'radio', label: 'Radio' },
];

export default function SearchScreen() {
  const dockScroll = useLiquidDockScrollHandler();
  // Counted, to answer whether a tab you have visited keeps working
  // afterwards: they stay mounted once opened, and freezing them is
  // supposed to stop them rendering while they are not on screen. If this
  // climbs while you are somewhere else, it does not.
  bump('render · search');
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const appleMusic = useAppleMusicStyle();
  useSettings((s) => s.appFont); // re-render when font changes
  // The whole page is one centred column on a wide screen, like the lists and
  // the settings (#131).
  const { width } = useScreenSize();
  const pagePad = centredPadding(width, spacing.lg);
  const offline = useAuthStore((s) => s.offline);
  const canSearch = useAuthStore((s) => !!s.auth || s.offline);
  const auth = useAuthStore((s) => s.auth);
  const profile = profileScopeId();
  const t = useT();
  const toast = useToast((state) => state.show);
  const presentation = useDiscoveryPreferences();
  const compact = presentation.data.search.density === 'compact';
  const lang = useSettings((s) => s.language);
  const bottomPad = useScreenBottomPadding();
  const [query, setQuery] = useState('');
  const [requestedFilter, setFilter] = useState<SearchFilter>('all');
  const filter = resolvedSearchFilter(presentation.data.search, requestedFilter);
  const debouncedQuery = useDebounce(query.trim(), 350);
  const canSend = filter === 'lyrics' ? query.trim().length > 1 : musicQueryReady(query);
  const canSendDebounced = canSend && musicQueryReady(debouncedQuery);
  const lyricSearch = useCachedLyricSearch(canSend ? debouncedQuery : '');
  const lyricMatches = query.trim() === debouncedQuery ? lyricSearch.data ?? [] : [];
  const playing = usePlayerStore(currentSong);
  const showListArtwork = useSettings((s) => s.showListArtwork);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const saveSearchHistory = useSettings((s) => s.saveSearchHistory && s.hydrated);
  const recent = useRecentSearches((s) => saveSearchHistory && ownsRecentSearches(s.owner) ? s.items : EMPTY_RECENTS);
  const [clearHistoryProfile, setClearHistoryProfile] = useState<string | null>(null);
  const addRecent = useRecentSearches((s) => s.add);
  const removeRecent = useRecentSearches((s) => s.remove);
  const clearRecent = useRecentSearches((s) => s.clear);

  // Tapping the Search tab while already on Search raises the keyboard.
  //
  // Entering here doesn't focus on purpose: the keyboard would cover the
  // recent searches the screen opens on. But whoever already knows
  // what they want was paying an extra tap on the box, always. So both
  // intentions coexist, each with its own gesture.
  //
  // It's not a double tap with a time window, which would be an arbitrary
  // number (short for some, long for others): `tabPress` arrives before the
  // tab activates, so coming from another tab the first tap doesn't focus and
  // the second one does — feels the same as a double tap. And if you're already
  // here, one is enough.
  // Typed by what is used and nothing else. `tabPress` belongs to the tab
  // navigator, and the types for it used to come from `@react-navigation/*`,
  // which expo-router no longer installs: the navigation API is its own now.
  const navigation = useNavigation<{
    addListener: (event: 'tabPress' | 'blur', callback: () => void) => () => void;
    isFocused: () => boolean;
  }>();
  const accent = useAccent();
  const inputRef = useRef<TextInput>(null);
  useEffect(() => {
    const focusBox = () => {
      if (navigation.isFocused()) inputRef.current?.focus();
    };
    // Two bars can raise this and only one of them is the navigator's: see
    // `onTabReselect`.
    const stopTabPress = navigation.addListener('tabPress', focusBox);
    const stopReselect = onTabReselect('search', focusBox);
    // Leaving the tab gives the box up.
    //
    // Nothing does it otherwise: the tab is never unmounted, only frozen, so
    // the input keeps the focus it had while you are away. Asking an input
    // that already has focus to take it does nothing at all, keyboard
    // included, so the gesture worked once and then never again for the rest
    // of the session. It also left the screen showing the recent searches, on
    // the strength of a focus nobody could see.
    const stopBlur = navigation.addListener('blur', () => inputRef.current?.blur());
    return () => {
      stopTabPress();
      stopReselect();
      stopBlur();
    };
  }, [navigation]);

  // Arriving from the button on Home, which asks for the box before it sends
  // anybody here. On focus rather than on mount: the tab is never unmounted
  // once opened, so every visit after the first is a focus and nothing else.
  useFocusEffect(
    useCallback(() => {
      if (!takeSearchFocus()) return;
      inputRef.current?.focus();
      // Asked for twice, because once is not reliable. A screen still on its
      // way in will take the cursor and leave the keyboard down, and there is
      // nothing to retry from: the input answers `isFocused()` yes, so only
      // the keyboard itself can say whether it worked. The second go is
      // preceded by a `blur` for the reason the tab gesture below documents:
      // asking an input that already has focus to take it does nothing at all,
      // keyboard included.
      const id = setTimeout(() => {
        if (Keyboard.isVisible()) return;
        inputRef.current?.blur();
        inputRef.current?.focus();
      }, 250);
      return () => clearTimeout(id);
    }, []),
  );

  const { data: response, isFetching: queryFetching, isError: queryError, refetch } = useQuery({
    queryKey: searchRequestKey(profile, offline, debouncedQuery),
    queryFn: ({ signal }) => { const owns = captureLyricOwner(profile); return readCurrentSearch(debouncedQuery, () => owns() && !signal.aborted
      && profileScopeId() === profile && useAuthStore.getState().auth === auth
      && useAuthStore.getState().offline === offline, search); },
    enabled: canSearch && filter !== 'lyrics' && canSendDebounced,
  });
  const queryMatches = query.trim() === debouncedQuery;
  useLibraries((state) => state.disabled);
  const musicIdentity = musicIndexIdentity();
  const indexed = useQuery({ queryKey: ['indexedMusicSearch', musicIdentity.profile, musicIdentity.source, debouncedQuery],
    queryFn: ({ signal }) => searchMusicIndex(debouncedQuery, musicIdentity, signal),
    enabled: canSearch && filter !== 'lyrics' && canSendDebounced, retry: false, staleTime: 30_000 });
  const serverData = currentSearchData(query, debouncedQuery, response);
  const data = useMemo(() => {
    if (!queryMatches) return undefined;
    const cached = indexed.data;
    if (!serverData && !cached) return undefined;
    const merge = <T extends { id: string }>(a: T[] = [], b: T[] = []) => [...new Map([...a, ...b].map((item) => [item.id, item])).values()];
    // An indexed track has only a small album summary. Keep server metadata
    // for matching IDs, especially the edition carried by AlbumID3.
    const albums = new Map<string, Album>(serverData?.albums.map((album) => [album.id, album]));
    for (const album of cached?.albums ?? []) {
      const server = albums.get(album.id);
      albums.set(album.id, server ? { ...album, ...server, version: server.version ?? album.version } : album);
    }
    return { songs: merge(serverData?.songs, cached?.songs), albums: [...albums.values()], artists: merge(serverData?.artists, cached?.artists) };
  }, [serverData, indexed.data, queryMatches]);
  const isFetching = canSend && (!queryMatches || (filter === 'lyrics' ? lyricSearch.isFetching : queryFetching));
  const isError = canSend && queryMatches && (filter === 'lyrics' ? lyricSearch.isError && !lyricSearch.data : queryError && !data);

  const counts = usePlaylistDisplayCounts();
  const openMediaMenu = useMediaMenu((s) => s.open);
  // search3 returns songs, albums and artists; match playlists against both
  // their name and the songs found in their saved tracklists.
  const playlistSection = filter === 'playlists' || filter === 'all'
    && presentation.data.search.sections.some((row) => row.key === 'playlists' && row.enabled);
  const { hidden, loading: loadingOrganization } = usePlaylistOrganization();
  const { data: playlists, dataUpdatedAt: listVersion } = useQuery({
    queryKey: ['playlists'],
    queryFn: () => getPlaylists(),
    enabled: canSearch && filter !== 'lyrics' && canSendDebounced,
  });
  const { matches: playlistMatches, checkRemaining, checking: checkingPlaylists } = usePlaylistSongSearch({
    playlists, songs: data?.songs, query: debouncedQuery, listVersion, profile, offline, hidden,
    enabled: canSearch && !loadingOrganization && playlistSection && queryMatches && canSendDebounced,
  });
  const canReadServerStations = !!auth && !offline;
  const stationSection = filter === 'radio' || filter === 'all'
    && presentation.data.search.sections.some((row) => row.key === 'radio' && row.enabled);
  const stationSearch = useQuery({
    queryKey: ['radioStations', profile],
    queryFn: ({ signal }) => {
      const owns = captureLyricOwner(profile);
      return readCurrentSearch(profile, () => owns() && !signal.aborted && useAuthStore.getState().auth === auth,
        () => getRadioStations(auth!));
    },
    enabled: canReadServerStations && stationSection && canSendDebounced,
  });
  const canSearchStations = canReadServerStations || !!stationSearch.data?.length || presentation.data.stations.length > 0;
  const stationQuery = normQ(debouncedQuery);
  const stationMatches = queryMatches && canSendDebounced
    ? [...(stationSearch.data ?? []), ...presentation.data.stations].filter((station) => normQ(station.name).includes(stationQuery))
    : [];

  const stationTap = useRef(0);
  async function playStation(station: RadioStation & { imageUrl?: string }) {
    if (!latestSongs.current.owns() || isManualOffline() || !navigation.isFocused()) return;
    if (offline && !station.streamUrl) return;
    const owner = captureLyricOwner(profile);
    const tap = ++stationTap.current;
    const { queue, index } = usePlayerStore.getState();
    const current = () => owner() && navigation.isFocused() && stationTap.current === tap
      && usePlayerStore.getState().queue === queue && usePlayerStore.getState().index === index;
    try {
      const song = await resolveStationPlayback(station, auth);
      if (!current()) return;
      if (!song) throw new Error('Radio stream unavailable');
      await playQueue([{ ...song, artist: t('Radio') }], 0, station.name, '/radio');
    } catch {
      if (current()) toast(t("Couldn't complete the action"));
    }
  }

  /**
   * Which kind of result the screen is showing, and `all` to start with.
   *
   * It is deliberately not reset when the box is emptied. The row is only
   * drawn while something is being searched for, so a filter left on is a
   * filter the next search can see: what would be wrong is a narrowing nobody
   * was shown, applied to an answer they were about to read as everything.
   */
  /** Whether a kind is on screen: its own chip, or `all`. */
  const shows = (kind: SearchFilter) => filter === kind || filter === 'all' && presentation.data.search.sections.some((row) => row.key === kind && row.enabled);
  /**
   * How many results the filter leaves on screen, which is what decides the
   * empty state. Counting the lot would say "no results" with a chip pressed
   * and matches of another kind sitting behind it.
   */
  const shownCount =
    (shows('artists') ? (data?.artists.length ?? 0) : 0) +
    (shows('albums') ? (data?.albums.length ?? 0) : 0) +
    (shows('songs') ? (data?.songs.length ?? 0) : 0) +
    (shows('playlists') ? playlistMatches.length : 0) +
    (shows('radio') ? stationMatches.length : 0) +
    (shows('lyrics') ? lyricMatches.length : 0);

  const isEmpty = query.trim().length === 0;
  // With the box empty the screen is what was opened from it before. Genres
  // are Explore's, and were a second Explore here.
  const showRecent = isEmpty && recent.length > 0;
  const gridKind = filter === 'artists' ? 'artists' : filter === 'albums' ? 'albums' : undefined;
  const normalGrid = searchGridGeometry(width - pagePad * 2, gridKind ?? 'albums', spacing.md);
  const compactColumns = Math.min(8, normalGrid.columns + 1);
  const grid = compact ? { columns: compactColumns, cardWidth: Math.max(1, Math.floor((width - pagePad * 2 - spacing.md * (compactColumns - 1)) / compactColumns)) } : normalGrid;
  const gridItems = useMemo(() => gridKind ? searchGridItems(gridKind, data) : [], [gridKind, data]);
  const stationFetching = filter === 'radio' && canSend && queryMatches && stationSearch.isFetching;
  const stationError = filter === 'radio' && canSend && queryMatches && stationSearch.isError && !stationSearch.data;
  const feedback = (filter !== 'radio' && isFetching) || stationFetching || (filter === 'radio' && canSend && !queryMatches) ? (
    <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.accent} />
  ) : (filter === 'radio' ? stationError : isError) && shownCount === 0 ? (
    <Message text={t(filter === 'lyrics' ? 'Could not search cached lyrics. Try again.' : "Couldn't reach the server. Check your connection.")}
      onRetry={() => {
        if (filter === 'lyrics') void lyricSearch.refetch();
        else if (filter === 'radio') void stationSearch.refetch();
        else void refetch();
      }} />
  ) : (data || filter === 'lyrics' || filter === 'radio' || filter === 'playlists') && shownCount === 0 &&
    !lyricSearch.indexing && !checkRemaining && !checkingPlaylists && canSend ? (
    <EmptyState icon="search-outline" title={t('No results')}
      subtitle={t('No results for “{q}”', { q: debouncedQuery })} />
  ) : null;

  /** Recent item subtitle: type (+ artist for albums/songs). */
  const recentLabel = (item: RecentItem): string => {
    if (item.kind === 'artist') return t('Artist');
    const type = item.kind === 'album' ? t('Album') : t('Song');
    return item.artist ? `${type} · ${item.artist}` : type;
  };

  // From JS, not a `SafeAreaView`: that one pads a frame late on a tab's first
  // mount and the page jumped down (same as Explore).
  const insets = useSafeAreaInsets();

  const latestSongs = useRef({ songs: data?.songs ?? [], owns: captureLyricOwner(profile) });
  useLayoutEffect(() => { latestSongs.current = { songs: data?.songs ?? [], owns: captureLyricOwner(profile) }; }, [data, profile]);
  const playLatest = (songId: string) => { const latest = latestSongs.current; if (!latest.owns()) return;
    const index = latest.songs.findIndex((song) => song.id === songId); if (index >= 0) playQueue(latest.songs, index); };
  const resultSections = {
    lyrics: <>{shows('lyrics') && query.trim().length > 1 ? <View style={styles.section}>
          <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('In cached lyrics')}</Text>
          {lyricSearch.indexing ? <Text style={styles.recentSub}>{t('Indexing saved lyrics in the background…')}</Text> : null}
          {lyricMatches.map((match) => <View key={match.song.id}>
            <TrackRow song={match.song} isCurrent={playing?.id === match.song.id} showArtwork={showListArtwork}
              onPress={() => { void playCachedLyricResult(lyricMatches, lyricMatches.indexOf(match), profile).then((result) => {
                if (result === 'unavailable' && profileScopeId() === profile) useToast.getState().show(t("Couldn't play the song"));
              }); }} />
            <Text style={[styles.recentSub, { marginLeft: showListArtwork ? 64 : 0, marginBottom: spacing.md }]}
              numberOfLines={3}>{match.excerpt.replace(/\n/g, ' · ')}</Text>
          </View>)}
          {!lyricMatches.length && !lyricSearch.isFetching && !lyricSearch.indexing ?
            <Text style={styles.recentSub}>{t('Searches lyrics already saved on this device, including supplied translation and romanization.')}</Text> : null}
        </View> : null}</>,
    artists: <>{shows('artists') && data && data.artists.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('Artists')}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.albumRow}
              // Its own, and not the page's: a nested scroll view does not
              // inherit it, so with the keyboard up the first tap on a card
              // was spent closing it and the second one was the one that
              // opened the artist.
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {data.artists.map((artist) => (
                <Link key={artist.id} href={`/artist/${artist.id}`} asChild>
                  <Pressable
                    style={styles.artist}
                    onPress={() =>
                      addRecent({
                        kind: 'artist',
                        id: artist.id,
                        title: artist.name,
                        coverArt: artist.coverArt ?? artist.id,
                        href: `/artist/${artist.id}`,
                      })
                    }
                  >
                    <Cover
                      uri={coverArtUrl(artist.coverArt ?? artist.id, COVER.thumb)}
                      size={compact ? 84 : 110}
                      rounded
                    />
                    <Text style={styles.artistName} numberOfLines={1}>
                      {artist.name}
                    </Text>
                  </Pressable>
                </Link>
              ))}
            </ScrollView>
          </View>
        ) : null}</>,
    albums: <>{shows('albums') && data && data.albums.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('Albums')}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.albumRow}
              // Its own, like the row of artists above it.
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {data.albums.map((album) => (
                <AlbumCard
                  key={album.id}
                  album={album}
                  width={compact ? 120 : undefined}
                  onPress={() =>
                    addRecent({
                      kind: 'album',
                      id: album.id,
                      title: album.name,
                      artist: album.artist,
                      coverArt: album.coverArt ?? album.id,
                      href: `/album/${album.id}`,
                    })
                  }
                />
              ))}
            </ScrollView>
          </View>
        ) : null}</>,
    songs: <>{shows('songs') && data && data.songs.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('Songs')}</Text>
            {data.songs.map((song) => (
              <TrackRow
                key={song.id}
                song={song}
                isCurrent={playing?.id === song.id}
                showArtwork={showListArtwork}
                onPress={() => {
                  if (song.albumId) {
                    addRecent({
                      kind: 'song',
                      id: song.id,
                      title: song.title,
                      artist: song.artist,
                      coverArt: song.coverArt ?? song.albumId,
                      href: `/album/${song.albumId}`,
                    });
                  }
                  playLatest(song.id);
                }}
              />
            ))}
          </View>
        ) : null}</>,
    playlists: <>{shows('playlists') && (playlistMatches.length > 0 || checkRemaining || checkingPlaylists) ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('Playlists')}</Text>
            {playlistMatches.map(({ playlist: p, song }) => (
              <Link key={p.id} href={{ pathname: '/playlist/[id]', params: song ? { id: p.id, focusSongId: song.id } : { id: p.id } }} asChild>
                <Pressable
                  style={styles.recentRow}
                  onLongPress={() => { haptic('light'); openMediaMenu({ kind: 'playlist', playlist: p }); }}
                >
                  <Cover uri={coverArtUrl(p.coverArt ?? p.id, COVER.thumb)} size={compact ? 40 : 48} />
                  <View style={styles.recentInfo}>
                    <Text style={styles.recentTitle} numberOfLines={1}>
                      {p.name}
                    </Text>
                    {song ? (
                      <Text style={styles.recentSub} numberOfLines={1}>{t('Contains “{title}”', { title: song.title })}</Text>
                    ) : displayedCount(p, counts) != null ? (
                      <Text style={styles.recentSub}>
                        {songsLabel(displayedCount(p, counts) ?? 0, lang)}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              </Link>
            ))}
            {checkingPlaylists ? <ActivityIndicator color={accent} /> : checkRemaining ? (
              <Pressable accessibilityRole="button" style={styles.recentRow} onPress={() => void checkRemaining()}>
                <Icon name="search-outline" size={22} color={colors.textSecondary} />
                <Text style={styles.recentTitle}>{t('Check more playlists')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}</>,
    radio: <>{shows('radio') && stationMatches.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('Radio')}</Text>
            {stationMatches.map((r) => (
              <Pressable
                key={r.id}
                style={styles.recentRow}
                onPress={() => { void playStation(r); }}
              >
                <Cover
                  uri={'coverArt' in r ? coverArtUrl(r.coverArt, COVER.thumb) : 'imageUrl' in r ? r.imageUrl : undefined}
                  size={compact ? 40 : 48}
                  rounded
                  placeholderIcon="radio"
                />
                <View style={styles.recentInfo}>
                  <Text
                    style={[styles.recentTitle, playing?.id === r.id && { color: colors.accent }]}
                    numberOfLines={1}
                  >
                    {r.name}
                  </Text>
                  {r.homePageUrl ? (
                    <Text style={styles.recentSub} numberOfLines={1}>
                      {r.homePageUrl}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}</>,
  };

  return (
    <View style={[styles.safe, { paddingTop: insets.top }]}>
      {appleMusic ? <View style={[appleMusicStyles.pageHeader, { paddingHorizontal: pagePad, paddingBottom: 0 }]}>
        <Text style={appleMusicStyles.pageTitle}>{t('Search')}</Text>
      </View> : null}
      <View collapsable={false} style={[styles.searchBar, appleMusic && {
        marginHorizontal: pagePad, borderRadius: 14, backgroundColor: colors.surfaceHighlight,
      }]}>
        {appleMusic ? null : <GlassBackdrop radius={radius.pill} tint={colors.surfaceHighlight} variant="regular" />}
        <Icon name="search" size={20} color={colors.textMuted} />
        <TextInput
          ref={inputRef}
          style={styles.input}
          placeholder={t('What do you want to listen to?')}
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
        />
        {query.length > 0 ? (
          <GlassPressable variant="subtle" hitSlop={10} accessibilityLabel={t('Clear')} onPress={() => setQuery('')}>
            <Icon name="close-circle" size={20} color={colors.textMuted} />
          </GlassPressable>
        ) : null}
        <GlassPressable accessibilityLabel={t('Home and search layout')} hitSlop={8} onPress={() => router.push('/settings/discovery-layout')}><Icon name="options-outline" size={22} color={colors.textSecondary} /></GlassPressable>
        <OfflineIndicator />
      </View>

      {/* Only while something is being searched for. With the box empty this
          screen is the recent searches, and a filter over those narrows
          nothing: a chip is worth drawing where
          it leaves something out. */}
      {isEmpty ? null : (
        <View style={[styles.filters, { paddingHorizontal: pagePad }]}>
          {FILTERS.filter((f) => (f.key !== 'radio' || canSearchStations) && (f.key === 'all' || presentation.data.search.sections.some((row) => row.key === f.key && row.enabled))).map((f) => {
            const active = f.key === filter;
            return (
              <GlassPressable tint={active ? accent : undefined} variant={active ? 'prominent' : 'regular'}
                key={f.key}
                style={[styles.filter, active && { backgroundColor: accent }, appleMusic && {
                  borderRadius: 10, paddingVertical: 9,
                  backgroundColor: active ? colors.surfaceHighlight : 'transparent',
                }]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                // Pressing the one already on goes back to everything, so the
                // way out is the chip you came in by and not a second target.
                onPress={() => setFilter(active ? 'all' : f.key)}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive,
                  appleMusic && { color: active ? accent : colors.textSecondary }]}>
                  {t(f.label)}
                </Text>
              </GlassPressable>
            );
          })}
        </View>
      )}

      {gridKind && !isEmpty ? <SearchResultGrid
        identity={JSON.stringify([profile, offline, gridKind, query.trim()])}
        items={gridItems}
        columns={grid.columns}
        cardWidth={grid.cardWidth}
        pagePadding={pagePad}
        bottomPadding={bottomPad}
        title={t(gridKind === 'artists' ? 'Artists' : 'Albums')}
        feedback={feedback}
        appleMusic={appleMusic}
        onScroll={dockScroll}
        addRecent={addRecent}
      /> : <AnimatedScrollView
        onScroll={dockScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomPad, paddingHorizontal: pagePad },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {showRecent ? (
          <View style={styles.section}>
            <View style={styles.recentHeader}>
              <Text style={[styles.sectionTitle, appleMusic && appleMusicStyles.sectionTitle]}>{t('Recent searches')}</Text>
              <GlassPressable variant="subtle" hitSlop={8} onPress={() => setClearHistoryProfile(profile)}>
                <Text style={styles.clearAll}>{t('Clear all')}</Text>
              </GlassPressable>
            </View>
            <View>
              {recent.map((item) => (
                <Link key={`${item.kind}:${item.id}`} href={item.href} asChild>
                  <Pressable style={styles.recentRow}>
                    <Cover
                      uri={coverArtUrl(item.coverArt ?? item.id, COVER.thumb)}
                      size={compact ? 40 : 48}
                      rounded={item.kind === 'artist'}
                    />
                    <View style={styles.recentInfo}>
                      <Text style={styles.recentTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.recentSub} numberOfLines={1}>
                        {recentLabel(item)}
                      </Text>
                    </View>
                    <GlassPressable variant="subtle"
                      hitSlop={10}
                      accessibilityLabel={t('Clear')}
                      onPress={() => removeRecent(item)}
                    >
                      <Icon name="close" size={20} color={colors.textMuted} />
                    </GlassPressable>
                  </Pressable>
                </Link>
              ))}
            </View>
          </View>
        ) : null}

        {isEmpty && recent.length === 0 ? (
          <EmptyState
            icon="search-outline"
            title={t('Search your music')}
            subtitle={saveSearchHistory
              ? t('Songs, albums, artists and playlists. What you open from here is kept for next time.')
              : t('Songs, albums, artists and playlists.')}
          />
        ) : null}

        {feedback}

        {presentation.data.search.sections.map(({ key }) => <View key={key} style={compact ? { marginBottom: -8 } : undefined}>{resultSections[key]}</View>)}
      </AnimatedScrollView>}
      <Dialog visible={clearHistoryProfile === profile} title={t('Clear search history?')}
        confirmLabel={t('Clear')} destructive onCancel={() => setClearHistoryProfile(null)}
        onConfirm={() => {
          if (clearHistoryProfile === profileScopeId()) clearRecent();
          setClearHistoryProfile(null);
        }} />
    </View>
  );
}

const styles = themed((colors) => ({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: 'transparent',
    margin: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
  },
  input: {
    flex: 1,
    color: colors.text,
    fontSize: fontSize.md,
    paddingVertical: spacing.md,
  },
  content: {
    paddingHorizontal: spacing.lg,
  },
  // The same pill "Your library" uses, and deliberately the same: they are one
  // control in two places, and a second look for it would read as a different
  // kind of thing.
  //
  // Wrapped rather than scrolled sideways, which is what the other chip rows in
  // the app do and what this did first. Six of these come to about 465 points
  // of content and a phone is 360 to 412 wide, so the row never fitted: at rest
  // it cut "Radio" through the middle of its pill, which reads as a broken
  // layout rather than as something to swipe, and a pill has a rounded end you
  // notice the absence of. Two short rows cost a line of height on a narrow
  // screen, show every chip at once, and come back to one row wherever there is
  // room for one.
  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  filter: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHighlight,
  },
  filterText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '500' },
  filterTextActive: { color: colors.onAccent },
  section: {
    marginBottom: spacing.xl,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fontSize.lg,
    letterSpacing: tracking.heading,
    fontWeight: '500',
    marginBottom: spacing.md,
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clearAll: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '500' },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  recentInfo: { flex: 1 },
  recentTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  recentSub: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 2 },
  albumRow: {
    gap: spacing.md,
  },
  artist: {
    width: 110,
    alignItems: 'center',
    gap: spacing.xs,
  },
  artistName: {
    color: colors.text,
    fontSize: fontSize.sm,
    fontWeight: '500',
    textAlign: 'center',
  },
}));
