import type { HomeHeroCardChange } from '@/lib/homeHero';
/** Spotify-style Home: quick access tiles + album carousels. */
import { GlassBackdrop, GlassPressable, GlassScreen as SafeAreaView } from '@/components/glass';
import Icon from '@/components/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, router, useIsFocused } from 'expo-router';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useScrollTopOnReselect } from '@/hooks/useScrollTopOnReselect';
import Animated, { useAnimatedScrollHandler, useComposedEventHandler, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { HomeHero } from '@/components/HomeHero';
import { availableOnHome } from '@/lib/homeEditor';

import {
  COVER,
  coverArtUrl,
  getAlbumList,
  getRandomArtists,
  getPlaylists,
  getRandomSongs,
  getPlayedSongs,
  type Album,
  type Artist,
  type Playlist,
  type Song,
} from '@/api/data';
import { episodeToSong, podcastCover, listRecentEpisodes, type RecentEpisode } from '@/api/podcasts';
import { HomeShelfGrid } from '@/components/discovery/HomeShelfGrid';
import { HomeArtistRankRow } from '@/components/discovery/HomeArtistRankRow';
import { SelectList } from '@/components/SettingsUI';
import { homeGroupPlaylists, selectHomeLayout, type HomeLayout, type HomeLayoutSection, type HomePlaylistGroup, type ShelfPreference } from '@/lib/discoveryPreferences';
import { AlbumRow } from '@/components/AlbumRow';
import { ArtistRow } from '@/components/ArtistRow';
import { AlbumCard } from '@/components/AlbumCard';
import { AlbumCardsSkeleton } from '@/components/AlbumCardsSkeleton';
import { ArtistCard } from '@/components/ArtistCard';
import { ArtistRadioCard } from '@/components/ArtistRadioCard';
import { SavedQueueCard, useSavedQueueEntries } from '@/components/SavedQueueCard';
import { ListeningNowRow } from '@/components/ListeningNowRow';
import { HomeListeningStats } from '@/components/stats/HomeListeningStats';
import { PlayingElsewhereCard } from '@/components/PlayingElsewhereCard';
import { DailyRecommendationsSection } from '@/components/DailyRecommendationsSection';
import { Cover } from '@/components/Cover';
import { FavoritesArt } from '@/components/FavoritesArt';
import { Message } from '@/components/Message';
import { HomeConnectionStatus } from '@/components/HomeConnectionStatus';
import { PlaylistCard } from '@/components/PlaylistCard';
import { usePlaylistOrganization } from '@/store/playlistOrganization';
import { PodcastEpisodeCard } from '@/components/PodcastEpisodeCard';
import { NextPodcastEpisodeShelf } from '@/components/podcast/NextPodcastEpisodeShelf';
import { TrackRow } from '@/components/TrackRow';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useHomeArtistRanks } from '@/hooks/useHomeArtistRanks';
import { requestPodcastHomeRefresh } from '@/hooks/usePodcastAutoRefresh';
import { useHomeLayouts } from '@/hooks/useHomeLayouts';
import { useRecentHomeSongs } from '@/hooks/useRecentHomeSongs';
import { useDominantColor } from '@/hooks/useDominantColor';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { columnsFor, useScreenSize } from '@/hooks/useScreenSize';
import { songsLabel, useT } from '@/i18n';
import { greetingHours } from '@/i18n/languages';
import { haptic } from '@/lib/haptics';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { resolveHomeTitle } from '@/lib/homeTitle';
import { voltaDetailBackground } from '@/lib/voltaPalette';
import { listPerf } from '@/lib/listPerf';
import { listeningRadioSeeds, type HomeArtistRank } from '@/lib/listeningDb';
import { localDay } from '@/lib/listeningMath';
import { bump } from '@/lib/perfLog';
import { playShuffle } from '@/lib/playShuffle';
import { requestSearchFocus } from '@/lib/tabOrigin';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { recommendationProfileScope } from '@/store/shufflePreferences';
import { checkAutoUrlNow } from '@/store/autoUrl';
import { useLastPlayed } from '@/store/lastPlayed';
import { useDailyRecommendations } from '@/store/dailyRecommendations';
import { usePlayerStore } from '@/store/player';
import { useScanProgress } from '@/store/scanProgress';
import {
  useSettings,
  type HomeButtonKey,
  type HomeChipKey,
  type HomeSectionKey,
} from '@/store/settings';
import { useSongMenu } from '@/store/songMenu';
import { colors, fontSize, radius, spacing, themed, useTheme, tracking } from '@/theme';

/**
 * How wide a quick tile wants to be, in dp.
 *
 * Two of them across a phone is what this grid has always been, and two across
 * a tablet is two buttons the length of a forearm. What it is really made of
 * is a cover and a name beside it, so that is what decides how many fit (#131).
 */
const TILE_IDEAL = 300;

/**
 * How big the covers on the shelves are.
 *
 * 150 is what a phone has always shown. On a tablet the same number is a row
 * of stamps: the screen is three times as wide and the shelf answered by
 * showing three times as many, each no bigger than before (#131).
 */
const SHELF_CARD = 150;
const SHELF_CARD_WIDE = 190;

/** A presentation choice only: the same sources and user-configured shelves. */
const AppleHomeContext = createContext(false);
const ShelfContext = createContext<ShelfPreference | undefined>(undefined);
function useShelfItems<T>(items: T[] | undefined): T[] | undefined {
  const preference = useContext(ShelfContext);
  return useMemo(() => preference && !preference.allItems ? items?.slice(0, preference.limit) : items, [items, preference]);
}
function useShelfRows() { const preference = useContext(ShelfContext); return preference?.layout === 'rows' || preference?.layout === 'compact'; }

function HomeShelf({ children }: { children: ReactNode }) {
  const appleMusic = useContext(AppleHomeContext);
  return <View style={[styles.section, appleMusic && voltaStyles.section]}>{children}</View>;
}

function HomeShelfTitle({ children }: { children: ReactNode }) {
  const appleMusic = useContext(AppleHomeContext);
  return <Text style={[styles.sectionTitle, appleMusic && voltaStyles.sectionTitle]}>{children}</Text>;
}

/** How big this screen's shelf cards are. */
function useShelfCard(): number {
  const { width, wide } = useScreenSize();
  const appleMusic = useContext(AppleHomeContext);
  const preference = useContext(ShelfContext);
  const base = appleMusic ? (wide ? 200 : Math.min(176, Math.round(width * 0.42))) : (wide ? SHELF_CARD_WIDE : SHELF_CARD);
  return Math.round(base * (preference?.size === 'small' ? 0.78 : preference?.size === 'large' ? 1.22 : 1));
}

/** Volta-style cover + tinted information card. No live blur in a scrolling shelf. */
function VoltaQuickCard({
  href, name, cover, subtitle, favorites, width, compact = false,
}: {
  href: string;
  name: string;
  cover?: string;
  subtitle?: string;
  favorites?: boolean;
  width: number;
  compact?: boolean;
}) {
  const t = useT();
  const tint = useDominantColor(cover);
  const background = voltaDetailBackground(tint, colors.background, colors.text, colors.textSecondary);
  return (
    <Link href={href} asChild>
      <Pressable style={StyleSheet.flatten([voltaStyles.featureCard, { width, backgroundColor: background }])}>
        {favorites ? <FavoritesArt size={width} square /> : <Cover uri={cover} size={width} square />}
        <View style={[voltaStyles.featureInfo, compact && voltaStyles.compactFeatureInfo]}>
          {!compact ? <Text style={voltaStyles.featureKind} numberOfLines={1}>
            {t(favorites ? 'Favorites' : href.startsWith('/playlist/') ? 'Playlist' : 'Album')}
          </Text> : null}
          <Text style={[voltaStyles.featureName, compact && voltaStyles.compactFeatureName]} numberOfLines={1}>{name}</Text>
          {subtitle ? <Text style={[voltaStyles.featureSubtitle, compact && voltaStyles.compactFeatureSubtitle]} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
      </Pressable>
    </Link>
  );
}

function QuickTile({
  href,
  name,
  cover,
  favorites,
  width,
}: {
  href: string;
  name: string;
  cover?: string;
  favorites?: boolean;
  width: number;
}) {
  return (
    <Link href={href} asChild>
      {/* Flattened, not an array: expo-router hands the style straight to the
          child it clones and refuses a list. */}
      <GlassPressable buttonMaterial={false} variant="subtle" style={StyleSheet.flatten([styles.tile, { width }])}>
        {favorites ? (
          <FavoritesArt size={52} square />
        ) : (
          <Cover uri={cover} size={52} square />
        )}
        <Text style={styles.tileText} numberOfLines={2}>
          {name}
        </Text>
      </GlassPressable>
    </Link>
  );
}

function QuickGrid({ layout, preview, scrollY, onCardChange }: { layout: HomeLayout; preview: boolean; scrollY?: SharedValue<number>; onCardChange?: HomeHeroCardChange }) {
  const style = layout.heroStyle ?? 'classic';
  const coverSize = style === 'classic' || style === 'wall' ? COVER.thumb : COVER.card;
  // Measured on every render, not once when the file was first imported:
  // otherwise turning the phone leaves the tiles at the width they had when
  // the app started (#131).
  const { width } = useScreenSize();
  const appleMusic = useContext(AppleHomeContext);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const available = preview ? measuredWidth : width;
  const columns = columnsFor(available, TILE_IDEAL, 2, 4);
  const tile = Math.max(1, (available - spacing.lg * 2 - spacing.sm * (columns - 1)) / columns);
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const offline = useAuthStore((s) => s.offline);
  const times = useLastPlayed((s) => s.times);
  const names = useLastPlayed((s) => s.names);
  const t = useT();
  // Configurable sources and size (Settings → Appearance → Quick grid). Each
  // source is only queried if active; size is the total tile count (Favorites
  // included when pinned).
  const withFavorites = useSettings((s) => s.quickGridFavorites);
  const withAlbums = useSettings((s) => s.quickGridAlbums);
  const withPlaylists = useSettings((s) => s.quickGridPlaylists);
  const { hidden, loading: loadingOrganization } = usePlaylistOrganization();
  const size = useSettings((s) => s.quickGridSize);
  const { data: playlists } = useQuery({
    queryKey: ['playlists'],
    queryFn: () => getPlaylists(),
    enabled: canFetch && withPlaylists,
  });
  const { data: albums } = useQuery({
    queryKey: ['albumList', offline ? 'newest' : 'recent'],
    queryFn: () => getAlbumList(offline ? 'newest' : 'recent'),
    enabled: canFetch && withAlbums,
  });

  // Spotify-style dynamic grid: mixes playlists and recent albums sorted by
  // last play (same store as "Recents" in the Library). What you just listened
  // to rises; the rest is filled with recent albums (server order) and then
  // playlists. A playlist you never played doesn't rise for having been edited
  // on the server. Favorites is always pinned first, outside this sorting.
  // Favorites, if pinned, takes one slot from the total; the rest is
  // distributed among active sources sorted by last play.
  const dynamicCount = Math.max(0, size - (withFavorites ? 1 : 0));
  const tiles = useMemo(() => {
    type Item = { key: string; href: string; name: string; cover?: string; subtitle?: string; ts: number };
    const pl: Item[] = withPlaylists && !loadingOrganization
      ? (playlists ?? []).filter((p) => !hidden.has(p.id)).map((p) => {
          const href = `/playlist/${p.id}`;
          return {
            key: href,
            href,
            name: p.name,
            subtitle: p.owner,
            cover: coverArtUrl(p.coverArt ?? p.id, coverSize),
            ts: times[href] ?? 0,
          };
        })
      : [];
    const al: Item[] = withAlbums
      ? (albums ?? []).map((a) => {
          const href = `/album/${a.id}`;
          return {
            key: href,
            href,
            name: a.name,
            subtitle: a.artist,
            cover: coverArtUrl(a.coverArt ?? a.id, coverSize),
            ts: times[href] ?? 0,
          };
        })
      : [];
    // What was played and neither list mentions. The order here has always
    // been what YOU listened to, but what could be sorted was whatever the
    // server had handed over: its "recent" albums are the ones it has a play
    // date for, so an album whose scrobble never landed — or that was played
    // with no connection at all — had no tile to rise to the top, and the
    // grid looked like it updated for some things and not for others. The
    // name was written down when it played and the cover comes from the id,
    // so nothing else has to be asked for.
    const known = new Set([...pl, ...al].map((it) => it.href));
    const played: Item[] = Object.entries(times)
      .filter(([href]) => !known.has(href))
      .map(([href, ts]): Item | null => {
        const [, kind, id] = href.split('/');
        const name = names[href];
        if (!name || !id) return null;
        if (kind === 'album' ? !withAlbums : kind === 'playlist' ? !withPlaylists || loadingOrganization || hidden.has(id) : true) {
          return null;
        }
        return { key: href, href, name, cover: coverArtUrl(id, coverSize), ts };
      })
      .filter((it): it is Item => it !== null);
    return [...al, ...pl, ...played].sort((x, y) => y.ts - x.ts).slice(0, dynamicCount);
  }, [playlists, albums, times, names, withPlaylists, withAlbums, dynamicCount, hidden, loadingOrganization, coverSize]);

  // Without active sources there's nothing to show (the master toggle still
  // decides if the block mounts; this covers "all off" from here).
  if (!withFavorites && tiles.length === 0) return preview
    ? <Text style={{ color: colors.textSecondary, padding: 14 }}>{t('Choose a source with available covers.')}</Text> : null;

  const picks = [
    ...(withFavorites ? [{ key: '/favorites', href: '/favorites', name: t('Favorites'), favorites: true }] : []),
    ...tiles.map((item) => ({ ...item, favorites: false })),
  ];
  if (style !== 'classic') {
    return <HomeHero cards={layout.heroCards} onCardChange={preview ? onCardChange : undefined} style={style} items={picks} backdrop={layout.heroBackdrop ?? 'automatic'} preview={preview} scrollY={scrollY} />;
  }
  if (appleMusic) {
    const card = Math.min(240, Math.round(width * 0.58));
    const gap = 16;
    return (
      <HomeShelf>
        <HomeShelfTitle>{t('Picks for you')}</HomeShelfTitle>
        <FlatList
          horizontal
          data={picks}
          keyExtractor={(item) => item.key}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={3}
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={card + gap}
          contentContainerStyle={voltaStyles.featureRow}
          getItemLayout={(_, index) => ({ length: card + gap, offset: (card + gap) * index, index })}
          renderItem={({ item }) => <VoltaQuickCard {...item} width={card} compact />}
        />
      </HomeShelf>
    );
  }

  return (
    <View style={styles.grid} onLayout={preview ? event => setMeasuredWidth(event.nativeEvent.layout.width) : undefined}>
      {available > 0 && picks.map(item => <QuickTile key={item.key} href={item.href} name={item.name}
        cover={'cover' in item ? item.cover : undefined} favorites={item.favorites} width={tile} />)}
    </View>
  );
}

/**
 * The heading of a shelf, with the way through to everything behind it.
 *
 * The whole row is the target, not just the words on the right: the title is
 * what you are reaching for, and a two word link beside it is a smaller thing
 * to hit than the thing it belongs to.
 */
function SectionHeader({ title, href }: { title: string; href: string }) {
  const t = useT();
  const appleMusic = useContext(AppleHomeContext);
  return (
    <Link href={href} asChild>
      <Pressable style={StyleSheet.flatten([styles.sectionHeader, appleMusic && voltaStyles.sectionHeader])}>
        <Text style={[styles.sectionHeaderTitle, appleMusic && voltaStyles.sectionHeading]}>{title}</Text>
        {appleMusic ? <Icon name="chevron-forward" size={20} color={colors.textMuted} /> : <Text style={styles.showAll}>{t('Show all')}</Text>}
      </Pressable>
    </Link>
  );
}

/**
 * A shelf of albums, and the way through to the rest of them.
 *
 * Where it goes is not a generic list: "Most played albums" opens the Albums
 * screen already under Most played, so what you tapped is what you get rather
 * than a list you then have to sort yourself.
 */
function AlbumSection({
  title,
  type,
}: {
  title: string;
  type: 'recent' | 'newest' | 'frequent' | 'random' | 'byYear';
}) {
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const card = useShelfCard();
  const preference = useContext(ShelfContext);
  const { data: sourceData, isLoading } = useQuery({
    queryKey: preference ? ['albumList', type, preference.limit] : ['albumList', type],
    queryFn: () => getAlbumList(type, preference?.limit),
    enabled: canFetch,
  });
  const data = useShelfItems(sourceData);
  const rows = useShelfRows();

  if (isLoading) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        <AlbumCardsSkeleton horizontal />
      </HomeShelf>
    );
  }
  if (!data || data.length === 0) return null;

  return (
    <HomeShelf>
      <SectionHeader title={title} href={`/browse/albums?sort=${type}`} />
      {rows ? <View style={{ paddingHorizontal: spacing.lg }}>{data.map((album) => <AlbumRow key={album.id} album={album} />)}</View> : preference?.layout === 'grid' ? <HomeShelfGrid items={data} rows={preference.rows} cardWidth={card} keyFor={(item) => item.id} renderCard={(item) => <AlbumCard album={item} width={card} />} /> : <FlatList
        {...listPerf}
        horizontal
        data={data}
        keyExtractor={(item: Album) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rowContent}
        renderItem={({ item }) => <AlbumCard album={item} width={card} />}
      />}
    </HomeShelf>
  );
}

/** How many songs the "Most played" shelf holds, and plays. */
const MOST_PLAYED_SONGS = 30;

/** How many songs each "page" in the song list carousel shows. */
const SONG_PAGE_SIZE = 3;

/** Wide screens show several pages instead of stretching a song row. */
const SONG_PAGE_MAX = 420;

/**
 * A horizontal carousel of small vertical song lists.
 *
 * Each page is a slightly narrower-than-screen card holding up to
 * SONG_PAGE_SIZE TrackRow items. Swiping reveals the next page peeking from
 * the right, inviting the user to scroll. Only the pages near the screen
 * are mounted.
 */
function SongListCarousel({
  songs,
  currentId,
  title,
  owns,
}: {
  songs: Song[];
  currentId?: string;
  /** Section the queue says it plays from. */
  title: string;
  owns?: () => boolean;
}) {
  const { width: screenWidth } = useScreenSize();
  const openSongMenu = useSongMenu((s) => s.open);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const showArtwork = useSettings((s) => s.showListArtwork);
  const latest = useRef({ songs, title, owns: owns ?? captureLyricOwner() });
  useLayoutEffect(() => { latest.current = { songs, title, owns: owns ?? captureLyricOwner() }; }, [songs, title, owns]);

  const pageWidth = Math.min(Math.round(screenWidth * 0.85), SONG_PAGE_MAX);
  const gap = spacing.md;
  const preference = useContext(ShelfContext);
  const songRows = preference?.rows ?? SONG_PAGE_SIZE;
  const pages = useMemo(() => {
    const result: Song[][] = [];
    for (let i = 0; i < songs.length; i += songRows) result.push(songs.slice(i, i + songRows));
    return result;
  }, [songs, songRows]);
  const onScreen = Math.ceil(screenWidth / (pageWidth + gap)) + 1;

  return (
    <FlatList
      horizontal
      data={pages}
      keyExtractor={(_, pi) => String(pi)}
      extraData={currentId}
      initialNumToRender={onScreen}
      maxToRenderPerBatch={onScreen}
      windowSize={3}
      getItemLayout={(_, pi) => ({
        length: pageWidth + gap,
        offset: spacing.lg + (pageWidth + gap) * pi,
        index: pi,
      })}
      decelerationRate="fast"
      snapToInterval={pageWidth + gap}
      snapToAlignment="start"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{
        paddingLeft: spacing.lg,
        paddingRight: (screenWidth - spacing.lg) % (pageWidth + gap),
      }}
      renderItem={({ item: page }) => (
        <View style={[songListStyles.page, { width: pageWidth, marginRight: gap }]}>
          {page.map((song) => {
            return (
              <TrackRow
                key={song.id}
                song={song}
                isCurrent={song.id === currentId}
                showArtwork={showArtwork}
                showFavorite={false}
                swipeable={false}
                onPress={() => { const state = latest.current; const index = state.songs.findIndex((item) => item.id === song.id); if (state.owns() && index >= 0) void playQueue(state.songs, index, state.title); }}
                onLongPress={() => {
                  haptic('light');
                  openSongMenu(song);
                }}
              />
            );
          })}
        </View>
      )}
    />
  );
}

/**
 * The songs played most, as a peek-carousel of small lists.
 *
 * Each page shows 3 songs (TrackRow style). The right edge of each page peeks
 * to hint that there are more pages to scroll through.
 */
function MostPlayedSongsSection({ title }: { title: string }) {
  const preference = useContext(ShelfContext);
  const count = preference?.limit ?? MOST_PLAYED_SONGS;
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const currentId = usePlayerStore((s) => s.queue[s.index]?.id);
  const { data: sourceData, isLoading } = useQuery({
    queryKey: ['browseSongs', 'frequent', count],
    queryFn: () => getPlayedSongs('frequent', count),
    enabled: canFetch,
  });
  const data = useShelfItems(sourceData);

  if (isLoading) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        <AlbumCardsSkeleton horizontal />
      </HomeShelf>
    );
  }
  if (!data || data.length === 0) return null;

  return (
    <HomeShelf>
      <SectionHeader title={title} href="/browse/songs?sort=frequent" />
      <SongListCarousel songs={data} currentId={currentId} title={title} />
    </HomeShelf>
  );
}

/** Local history stays mounted through a play/history update: there is no
 * changing query key and no loading branch that removes this section (#398). */
function RecentSongsSection({ title }: { title: string }) {
  const preference = useContext(ShelfContext);
  const { songs, owns } = useRecentHomeSongs(preference?.limit);
  const currentId = usePlayerStore((state) => state.queue[state.index]?.id);
  if (!songs.length) return null;
  return <HomeShelf>
    <SectionHeader title={title} href="/history" />
    <SongListCarousel songs={songs} currentId={currentId} title={title} owns={owns} />
  </HomeShelf>;
}

/** How many random songs to fetch. */
const RANDOM_SONGS_COUNT = 30;

/**
 * Random songs from the library, shown as a peek-carousel of small lists.
 * Each page shows 3 TrackRow items.
 */
function RandomSongsSection({ title }: { title: string }) {
  const preference = useContext(ShelfContext);
  const count = preference?.limit ?? RANDOM_SONGS_COUNT;
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const currentId = usePlayerStore((s) => s.queue[s.index]?.id);
  const { data: sourceData, isLoading } = useQuery({
    queryKey: ['randomSongs', count],
    queryFn: () => getRandomSongs(count),
    enabled: canFetch,
  });
  const data = useShelfItems(sourceData);

  if (isLoading) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        <AlbumCardsSkeleton horizontal />
      </HomeShelf>
    );
  }
  if (!data || data.length === 0) return null;

  return (
    <HomeShelf>
      <SectionHeader title={title} href="/browse/songs?sort=random" />
      <SongListCarousel songs={data} currentId={currentId} title={title} />
    </HomeShelf>
  );
}

/** Playlist row (quick access from Home). Also exists offline (local
 *  playlists), so it's not filtered like server-only ones. */
function PlaylistsSection({ title, groups = [], showAll = true }: { title: string; groups?: HomePlaylistGroup[]; showAll?: boolean }) {
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const hasContent = showAll || groups.some((group) => group.playlistIds.length > 0);
  const { hidden, loading: loadingOrganization } = usePlaylistOrganization();
  const { data: sourceData, isLoading } = useQuery({
    queryKey: ['playlists'],
    queryFn: () => getPlaylists(),
    enabled: canFetch && hasContent,
  });
  const visible = useMemo(() => sourceData?.filter((item) => !hidden.has(item.id)), [sourceData, hidden]);
  const grouped = useMemo(() => visible ? groups.map((group) => ({
    id: group.id, name: group.name, items: homeGroupPlaylists(visible, group.playlistIds),
  })) : [], [groups, visible]);

  if (!hasContent) return null;
  if (isLoading || loadingOrganization) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        <AlbumCardsSkeleton horizontal />
      </HomeShelf>
    );
  }
  if (!visible?.length) return null;
  return <>
    {grouped.map((group) => <PlaylistShelf key={group.id} title={group.name} items={group.items} />)}
    {showAll ? <PlaylistShelf title={title} items={visible} /> : null}
  </>;
}

function PlaylistShelf({ title, items }: { title: string; items: Playlist[] }) {
  const card = useShelfCard();
  const preference = useContext(ShelfContext);
  const data = useShelfItems(items);
  const rows = useShelfRows();
  if (!data?.length) return null;
  return (
    <HomeShelf>
      <HomeShelfTitle>{title}</HomeShelfTitle>
      {rows ? <View style={{ paddingHorizontal: spacing.lg }}>{data.map((item) => <Link key={item.id} href={`/playlist/${item.id}`} asChild><Pressable style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}><Cover uri={coverArtUrl(item.coverArt ?? item.id, COVER.thumb)} size={48} /><Text style={{ color: colors.text, flex: 1 }} numberOfLines={1}>{item.name}</Text></Pressable></Link>)}</View> : preference?.layout === 'grid' ? <HomeShelfGrid items={data} rows={preference.rows} cardWidth={card} keyFor={(item) => item.id} renderCard={(item) => <PlaylistCard playlist={item} width={card} />} /> : <FlatList
        {...listPerf}
        horizontal
        data={data}
        keyExtractor={(item: Playlist) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rowContent}
        renderItem={({ item }) => <PlaylistCard playlist={item} width={card} />}
      />}
    </HomeShelf>
  );
}

/** The newest podcast episodes. Local, and nothing at all without a subscription. */
function PodcastEpisodesSection({ title }: { title: string }) {
  const card = useShelfCard();
  const preference = useContext(ShelfContext);
  const profile = useAuthStore(() => profileScopeId());
  const { data: sourceData, isLoading } = useQuery({
    queryKey: ['podcastRecentEpisodes', profile, preference?.limit ?? 20],
    queryFn: () => listRecentEpisodes(preference?.limit, profile),
  });
  const data = useShelfItems(sourceData);
  const rows = useShelfRows();

  if (isLoading) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        <AlbumCardsSkeleton horizontal />
      </HomeShelf>
    );
  }
  if (!data || data.length === 0) return null;

  return (
    <HomeShelf>
      <HomeShelfTitle>{title}</HomeShelfTitle>
      {rows ? <View style={{ paddingHorizontal: spacing.lg }}>{data.map((item) => <Pressable key={item.episode.id} onPress={() => usePlayerStore.getState().playQueue([episodeToSong(item.episode, item.channel)], 0, item.channel.title, `/podcast/${item.channel.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}><Cover uri={coverArtUrl(podcastCover(item.channel), COVER.thumb)} size={48} placeholderIcon="headset-outline" /><View style={{ flex: 1 }}><Text style={{ color: colors.text }} numberOfLines={1}>{item.episode.title}</Text><Text style={{ color: colors.textSecondary }} numberOfLines={1}>{item.channel.title}</Text></View></Pressable>)}</View> : preference?.layout === 'grid' ? <HomeShelfGrid items={data} rows={preference.rows} cardWidth={card} keyFor={(item) => item.episode.id} renderCard={(item) => <PodcastEpisodeCard item={item} width={card} />} /> : <FlatList
        {...listPerf}
        horizontal
        data={data}
        keyExtractor={(item: RecentEpisode) => item.episode.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rowContent}
        renderItem={({ item }) => <PodcastEpisodeCard item={item} width={card} />}
      />}
    </HomeShelf>
  );
}

function SavedQueuesSection() {
  const t = useT();
  const preference = useContext(ShelfContext);
  const card = useShelfCard();
  const compact = useShelfRows();
  const entries = useShelfItems(useSavedQueueEntries());
  if (!entries?.length) return null;
  return (
    <HomeShelf>
      <HomeShelfTitle>{t('Saved queues')}</HomeShelfTitle>
      {compact ? (
        <View style={styles.savedQueueRows}>
          {entries.map((entry) => <SavedQueueCard key={entry.id} entry={entry} compact />)}
        </View>
      ) : preference?.layout === 'grid' ? (
        <HomeShelfGrid items={entries} rows={preference.rows} cardWidth={card}
          keyFor={(entry) => entry.id} renderCard={(entry) => <SavedQueueCard entry={entry} width={card} />} />
      ) : (
        <FlatList {...listPerf} horizontal data={entries} keyExtractor={(entry) => entry.id}
          showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowContent}
          renderItem={({ item }) => <SavedQueueCard entry={item} width={card} />} />
      )}
    </HomeShelf>
  );
}

function NextPodcastEpisodesSection() {
  const t = useT();
  const preference = useContext(ShelfContext);
  const card = useShelfCard();
  const rows = useShelfRows();
  return <NextPodcastEpisodeShelf title={t('Next episode')} limit={preference?.limit}
    cardWidth={card} rows={rows} gridRows={preference?.layout === 'grid' ? preference.rows ?? 2 : undefined}
    renderShelf={(content, title) => <HomeShelf><HomeShelfTitle>{title}</HomeShelfTitle>{content}</HomeShelf>} />;
}

function ArtistRadiosSection() {
  const t = useT(), focused = useIsFocused();
  const preference = useContext(ShelfContext);
  const card = useShelfCard(), rows = useShelfRows();
  const auth = useAuthStore((state) => state.auth);
  const offlineSource = useAuthStore((state) => state.offlineSource);
  const profile = profileScopeId(), scope = recommendationProfileScope();
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 89);
  const next = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const from = localDay(first.getTime()), until = localDay(next.getTime());
  const seeds = useQuery({
    queryKey: ['artist-radio-seeds', profile, scope, from, until],
    enabled: focused && (!!auth || !!offlineSource),
    queryFn: ({ signal }) => {
      const owns = captureLyricOwner(profile);
      return listeningRadioSeeds(profile, from, until, () => owns() && !signal.aborted);
    },
    staleTime: 30 * 60_000,
  });
  const items = useShelfItems(seeds.data);
  if (!items?.length) return null;
  return <HomeShelf>
    <HomeShelfTitle>{t('Artist radios')}</HomeShelfTitle>
    {rows ? <View style={styles.savedQueueRows}>{items.map((seed) => <ArtistRadioCard key={seed.key} seed={seed} />)}</View>
      : preference?.layout === 'grid' ? <HomeShelfGrid items={items} rows={preference.rows} cardWidth={card}
        keyFor={(seed) => seed.key} renderCard={(seed) => <ArtistRadioCard seed={seed} width={card} />} />
      : <FlatList {...listPerf} horizontal data={items} keyExtractor={(seed) => seed.key}
        showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowContent}
        renderItem={({ item }) => <ArtistRadioCard seed={item} width={card} />} />}
  </HomeShelf>;
}

/** Pick one (Fisher-Yates); for the "random" sections. */
// Both surfaces see the same order until Home is deliberately refreshed.
let homeSeed = Date.now();
function shuffled<T>(arr: T[], seed: number): T[] {
  const a = arr.slice();
  let state = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = Math.floor(state / 0x100000000 * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** And the round ones, which are their own shelf. */
const ARTIST_SIZE = 130;
const ARTIST_SIZE_WIDE = 165;

/** Row of random artists (rediscovery). */
function ArtistSection({ title, reshuffleKey, portrait, albumCovers }: {
  title: string; reshuffleKey: number; portrait?: boolean; albumCovers?: ReadonlyMap<string, string[]>;
}) {
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const { wide } = useScreenSize();
  const preference = useContext(ShelfContext);
  const rows = useShelfRows();
  const artistSize = Math.round((wide ? ARTIST_SIZE_WIDE : ARTIST_SIZE) * (preference?.size === 'small' ? 0.78 : preference?.size === 'large' ? 1.22 : 1));
  const limit = preference?.limit ?? 10;
  const offline = useAuthStore((s) => s.offline);
  const profile = profileScopeId();
  const { data, isLoading } = useQuery({
    queryKey: ['artists', 'home-random', profile, offline, limit],
    queryFn: () => getRandomArtists(limit),
    enabled: canFetch,
  });
  // Reshuffles when the list changes or on pull-to-refresh (`reshuffleKey`).
  // Without that key, when the list doesn't change react-query keeps the same
  // reference (structural sharing) and the memo would always return the same
  // 10 artists.
  const artists = useMemo(
    () => (data ? shuffled(data, reshuffleKey).slice(0, preference?.limit ?? 10) : []),
    [data, reshuffleKey, preference?.limit],
  );

  if (isLoading) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        <AlbumCardsSkeleton horizontal />
      </HomeShelf>
    );
  }
  if (artists.length === 0) return null;

  const artistCard = (artist: Artist) => <ArtistCard artist={artist} width={artistSize} portrait={portrait} albumCovers={albumCovers?.get(artist.id)} />;
  return (
    <HomeShelf>
      <SectionHeader title={title} href="/browse/artists?sort=random" />
      {rows ? <View style={{ paddingHorizontal: spacing.lg }}>{artists.map((artist) => <ArtistRow key={artist.id} artist={artist} />)}</View> : preference?.layout === 'grid' ? <HomeShelfGrid items={artists} rows={preference.rows} cardWidth={artistSize} keyFor={(item) => item.id} renderCard={artistCard} /> : <FlatList
        {...listPerf}
        horizontal
        data={artists}
        keyExtractor={(item: Artist) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rowContent}
        renderItem={({ item }) => artistCard(item)}
      />}
    </HomeShelf>
  );
}

function MostPlayedArtistsSection({ title, artists, portrait }: { title: string; artists?: HomeArtistRank[]; portrait: boolean }) {
  const t = useT();
  const card = useShelfCard();
  const preference = useContext(ShelfContext);
  const rows = useShelfRows();
  const data = useShelfItems(artists);
  if (!data?.length) return null;
  const artistCard = (item: HomeArtistRank) => <ArtistCard artist={{ id: item.id ?? '', name: item.name, coverArt: item.id ?? item.albumCovers[0] }}
    width={card} portrait={portrait} albumCovers={item.albumCovers} subtitle={t('{n} plays', { n: item.plays })} />;
  return <HomeShelf>
    <SectionHeader title={title} href="/home-top-artists" />
    {rows ? <View style={{ paddingHorizontal: spacing.lg }}>{data.map((item) => <HomeArtistRankRow key={item.key} item={item} />)}</View>
      : preference?.layout === 'grid' ? <HomeShelfGrid items={data} rows={preference.rows} cardWidth={card} keyFor={(item) => item.key} renderCard={artistCard} />
        : <FlatList {...listPerf} horizontal data={data} keyExtractor={(item) => item.key} renderItem={({ item }) => artistCard(item)}
          contentContainerStyle={styles.rowContent} showsHorizontalScrollIndicator={false} />}
  </HomeShelf>;
}

// Discover = rediscover: OpenSubsonic has no dedicated endpoint, so we take
// your albums by last play (`recent`), skip the most recent ones (offset) and
// shuffle the tail → "listened to but not lately".
const DISCOVER_OFFSET = 15;
const DISCOVER_POOL = 50;

function DiscoverSection({ title, reshuffleKey }: { title: string; reshuffleKey: number }) {
  const canFetch = useAuthStore((s) => !!s.auth || s.offline);
  const card = useShelfCard();
  const preference = useContext(ShelfContext);
  const rows = useShelfRows();
  const appleMusic = useContext(AppleHomeContext);
  const { width, wide } = useScreenSize();
  // Keep the next recommendation visible. Full-width square artwork used
  // most of a phone's available height before the next shelf could appear.
  const featureWidth = Math.round(Math.min(wide ? 280 : 240, (width - spacing.lg * 2) * 0.68) * (preference?.size === 'small' ? 0.78 : preference?.size === 'large' ? 1.15 : 1));
  const { data, isLoading } = useQuery({
    queryKey: ['albumList', 'discover'],
    queryFn: () => getAlbumList('recent', DISCOVER_POOL, DISCOVER_OFFSET),
    enabled: canFetch,
  });
  // Reshuffles when changing the list or on pull-to-refresh (`reshuffleKey`);
  // see the note in ArtistSection about react-query's structural sharing.
  const albums = useMemo(
    () => (data ? shuffled(data, reshuffleKey).slice(0, preference?.limit ?? 10) : []),
    [data, reshuffleKey, preference?.limit],
  );

  if (isLoading) {
    return (
      <HomeShelf>
        <HomeShelfTitle>{title}</HomeShelfTitle>
        {appleMusic ? <View style={{ minHeight: featureWidth + 74 }}>
          <AlbumCardsSkeleton width={featureWidth} count={2} horizontal />
        </View> : <AlbumCardsSkeleton horizontal />}
      </HomeShelf>
    );
  }
  if (albums.length === 0) return null;

  return (
    <HomeShelf>
      <HomeShelfTitle>{title}</HomeShelfTitle>
      {rows ? <View style={{ paddingHorizontal: spacing.lg }}>{albums.map((album) => <AlbumRow key={album.id} album={album} />)}</View> : preference?.layout === 'grid' ? <HomeShelfGrid items={albums} rows={preference.rows} cardWidth={card} keyFor={(item) => item.id} renderCard={(item) => <AlbumCard album={item} width={card} />} /> : <FlatList
        {...listPerf}
        horizontal
        data={albums}
        keyExtractor={(item: Album) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={appleMusic ? voltaStyles.featureRow : styles.rowContent}
        {...(appleMusic ? {
          initialNumToRender: 2, maxToRenderPerBatch: 3, windowSize: 3,
          decelerationRate: 'fast' as const, snapToInterval: featureWidth + 16,
          getItemLayout: (_: unknown, index: number) => ({ length: featureWidth + 16, offset: (featureWidth + 16) * index, index }),
        } : {})}
        renderItem={({ item }) => appleMusic ? (
          <VoltaQuickCard href={`/album/${item.id}`} name={item.name} subtitle={item.artist}
            cover={coverArtUrl(item.coverArt ?? item.id, COVER.card)} width={featureWidth} compact />
        ) : <AlbumCard album={item} width={card} />}
      />}
    </HomeShelf>
  );
}

/** Look and target of each chip; order and state are set by the user
 *  (Settings → Appearance → Home chips). Without `href` = plays instead of
 *  navigating (only the shuffle one). */
const CHIPS: Record<HomeChipKey, { href?: string; icon: keyof typeof Icon.glyphMap; label: string }> = {
  shuffle: { icon: 'shuffle', label: 'Shuffle' },
  favorites: { href: '/favorites', icon: 'heart-outline', label: 'Favorites' },
  albums: { href: '/browse/albums', icon: 'disc-outline', label: 'Albums' },
  artists: { href: '/browse/artists', icon: 'people-outline', label: 'Artists' },
  songs: { href: '/browse/songs', icon: 'musical-notes-outline', label: 'Songs' },
  genres: { href: '/genres', icon: 'pricetags-outline', label: 'Genres' },
  podcasts: { href: '/podcasts', icon: 'headset-outline', label: 'Podcasts' },
  audiobooks: { href: '/audiobooks', icon: 'book-outline', label: 'Audiobooks' },
  radio: { href: '/radio', icon: 'radio-outline', label: 'Radio' },
  history: { href: '/history', icon: 'time-outline', label: 'History' },
};

// Locally there is shuffle, albums, artists and songs (radio and genres are
// server-side).
const OFFLINE_KEYS = new Set<HomeChipKey>([
  'audiobooks',
  'shuffle',
  'favorites',
  'albums',
  'artists',
  'songs',
  // Subscriptions are local; only a refresh needs the network.
  'podcasts',
  // The history is this phone's own: what was played on it, written down as it
  // played. It needs nobody, so hiding it offline hid a screen that worked.
  'history',
]);

function HomeChips({ offline, preview = false }: { offline: boolean; preview?: boolean }) {
  const t = useT();
  const appleMusic = useContext(AppleHomeContext);
  const chips = useSettings((s) => s.homeChips).filter(
    (c) => c.enabled && (!offline || OFFLINE_KEYS.has(c.key)),
  );
  // Icons off leaves the name on its own (Settings › Home chips): the row
  // reads as words rather than as buttons, and more of it fits on screen.
  const icons = useSettings((s) => s.homeChipIcons);
  // The shuffle one takes whatever the server returns: without this, you tap
  // and nothing happens for half a second and it feels broken.
  const [shuffling, setShuffling] = useState(false);

  async function onShuffle() {
    if (shuffling) return;
    setShuffling(true);
    try {
      await playShuffle();
    } finally {
      setShuffling(false);
    }
  }

  // No chips means no row: this replaces the master toggle that was there.
  if (chips.length === 0) return preview
    ? <Text style={{ color: colors.textSecondary, padding: 12 }}>{t('No visible shortcuts. Edit this row to choose some.')}</Text>
    : null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[styles.chipsRow, appleMusic && voltaStyles.chipsRow]}
      contentContainerStyle={styles.chips}
    >
      {chips.map(({ key }) => {
        const cfg = CHIPS[key];
        // The shuffle one is the only one that plays instead of taking you
        // somewhere: asking for it and getting a list is the opposite of what
        // you asked for.
        if (!cfg.href) {
          return (
            <GlassPressable
              key={key}
              style={[styles.chip, appleMusic && voltaStyles.chip]}
              accessibilityRole="button"
              onPress={onShuffle}
            >
              {/* The spinner stays even with the icons off: it is the only
                  thing saying the tap did something while the server picks the
                  songs, and it is the whole reason it is here. */}
              {shuffling ? (
                <ActivityIndicator size={16} color={colors.text} />
              ) : icons ? (
                <Icon name={cfg.icon} size={16} color={colors.text} />
              ) : null}
              <Text style={styles.chipText}>{t(cfg.label)}</Text>
            </GlassPressable>
          );
        }
        return (
          <Link key={key} href={cfg.href} asChild>
            <GlassPressable style={StyleSheet.flatten([styles.chip, appleMusic && voltaStyles.chip])}>
              {icons ? <Icon name={cfg.icon} size={16} color={colors.text} /> : null}
              <Text style={styles.chipText}>{t(cfg.label)}</Text>
            </GlassPressable>
          </Link>
        );
      })}
    </ScrollView>
  );
}

function ScanningPanel() {
  const t = useT();
  const lang = useSettings((s) => s.language);
  const phase = useScanProgress((s) => s.phase);
  const count = useScanProgress((s) => s.count);
  const total = useScanProgress((s) => s.total);
  const fraction = total > 0 ? Math.min(count / total, 1) : 0;
  // The width comes directly from the fraction, without animating. Animating
  // made sense when progress arrived in 10% jumps, but now it comes in 1%
  // steps: that IS the animation. With ticks that close together, each 250 ms
  // `timing` would die halfway and another would start from where it left off,
  // so the bar never reached the truth — it would stay at half when done.
  // It didn't save renders either: this panel already repaints on every tick
  // for the text.
  // Each phase says its thing: the number goes up the same, but under a title
  // that promises what's really happening.
  const title =
    phase === 'finding'
      ? t('Looking for music…')
      : phase === 'covers'
        ? t('Loading covers…')
        : t('Scanning your music…');
  return (
    <View collapsable={false} style={styles.scanPanel}>
      <GlassBackdrop radius={radius.md} tint={colors.surface} variant="subtle" />
      <Text style={styles.scanTitle}>{title}</Text>
      {total > 0 ? (
        <View style={styles.scanBarTrack}>
          <View
            style={[styles.scanBarFill, { width: `${fraction * 100}%`, backgroundColor: colors.accent }]}
          />
        </View>
      ) : (
        <ActivityIndicator color={colors.accent} />
      )}
      <Text style={styles.scanSub}>
        {total > 0
          ? `${count} / ${total} · ${Math.round(fraction * 100)}%`
          : songsLabel(count, lang)}
      </Text>
    </View>
  );
}

/** Title (i18n key) and list type for the sections that use AlbumSection.
 *  «discover», «randomArtists», «mostPlayedSongs», «randomSongs» and
 *  «podcasts» are drawn by components of their own. */
const HOME_ALBUM_CONFIG: Record<
  Exclude<
    HomeSectionKey,
    'randomArtists' | 'artistRadios' | 'discover' | 'playlists' | 'mostPlayedSongs' | 'recentSongs' | 'randomSongs' | 'podcasts' | 'nextPodcastEpisode' | 'savedQueues' | 'dailyRecommendations'
  >,
  { title: string; type: 'newest' | 'recent' | 'frequent' | 'random' | 'byYear' }
> = {
  recentlyAdded: { title: 'Recently added', type: 'newest' },
  // When the record came out, not when the server got hold of it: a batch of
  // ten-year-old albums imported last night is what fills the shelf above.
  newReleases: { title: 'New releases', type: 'byYear' },
  recentlyPlayed: { title: 'Recently played', type: 'recent' },
  // Named for what it holds now that the songs have a shelf of their own next
  // to it, or the two would read as the same thing twice.
  mostPlayed: { title: 'Most played albums', type: 'frequent' },
  randomAlbums: { title: 'Random albums', type: 'random' },
};

function HomeHeaderButton({ which }: { which: Exclude<HomeButtonKey, 'connection'> }) {
  const t = useT();
  const appleMusic = useContext(AppleHomeContext);
  if (which === 'search') {
    // Search from here, with the cursor already in the box: the tab is one tap
    // either way, and this saves the tap on the box that came after it. It is
    // also the way in for whoever has turned the Search tab off, which keeps
    // its route.
    return (
      <GlassPressable variant="subtle"
        style={appleMusic ? voltaStyles.headerButton : undefined}
        hitSlop={10}
        accessibilityLabel={t('Search')}
        onPress={() => {
          requestSearchFocus();
          // `navigate`, like the tab bar and the back arrow: `push` puts
          // another entry on the stack instead of moving to the tab, which
          // leaves a back arrow pointing at the Home you never left.
          router.navigate('/search');
        }}
      >
        <Icon name="search-outline" size={24} color={colors.text} />
      </GlassPressable>
    );
  }
  const [href, icon, label] =
    which === 'history'
      ? (['/history', 'time-outline', 'History'] as const)
      : which === 'queue'
        ? (['/queue', 'layers-outline', 'Queue'] as const)
        : (['/settings', 'settings-outline', 'Settings'] as const);
  return (
    <Link href={href} asChild>
      <GlassPressable variant="subtle" style={appleMusic ? voltaStyles.headerButton : undefined} hitSlop={10} accessibilityLabel={t(label)}>
        <Icon name={icon} size={24} color={colors.text} />
      </GlassPressable>
    </Link>
  );
}

function HomeHeading({ ready: serverReady = false, unreachable: serverUnreachable = false, draft }: {
  ready?: boolean; unreachable?: boolean; draft?: string;
}) {
  const t = useT();
  const appleMusic = useContext(AppleHomeContext);
  const homeButtons = useSettings((s) => s.homeButtons);
  const showGreeting = useSettings((s) => s.showGreeting);
  const customGreeting = useSettings((s) => s.customGreeting);
  const customHomeTitle = useSettings((s) => s.customHomeTitle);
  const language = useSettings((s) => s.language);
  // Four slots, and when each one starts comes from the language rather than
  // from here: at 6pm English is in the evening and Spanish is still in the
  // afternoon, so a single set of hours was right in one language and wrong in
  // the others (it used to be the Spanish one for everybody). Spanish and
  // Catalan say the same thing for the last two ("Buenas noches" / "Bona nit"),
  // which is why splitting them costs those two nothing.
  const [morning, afternoon, evening] = greetingHours(language);
  const [slotTick, nextSlot] = useReducer((n: number) => n + 1, 0);
  const hour = new Date().getHours();
  const byHour =
    hour >= morning && hour < afternoon
      ? t('Good morning')
      : hour >= afternoon && hour < evening
        ? t('Good afternoon')
        : hour >= evening
          ? t('Good evening')
          : t('Good night');
  // Custom takes priority; leaving it blank falls back to the time-based one,
  // so clearing it is the way to undo (no need for a "reset" button).
  const greeting = customGreeting.trim() || byHour;

  // The hour is only read while rendering, so a Home left open kept saying good
  // morning into the afternoon. One timer, armed for the next slot and re-armed
  // on each tick (a timeout that fires a moment early lands on the same hour,
  // and this re-arms it rather than getting stuck there).
  useEffect(() => {
    if (!showGreeting || customGreeting.trim()) return;
    const now = new Date();
    const cuts = [0, morning, afternoon, evening].sort((a, b) => a - b);
    const next = cuts.find((h) => h > now.getHours());
    const at = new Date(now);
    at.setMinutes(0, 0, 0);
    if (next == null) {
      at.setDate(at.getDate() + 1);
      at.setHours(cuts[0]);
    } else {
      at.setHours(next);
    }
    const id = setTimeout(nextSlot, Math.max(1000, at.getTime() - now.getTime()));
    return () => clearTimeout(id);
  }, [slotTick, morning, afternoon, evening, showGreeting, customGreeting]);

  const visibleButtons = homeButtons.filter((button) => button.enabled);
  const settingsVisible = visibleButtons.some((button) => button.key === 'settings');
  const title = resolveHomeTitle(draft ?? customHomeTitle, showGreeting, greeting, t('Home'));
  const heading = (
    <Text style={[styles.greeting, appleMusic && voltaStyles.title]} numberOfLines={1}>
      {title}
    </Text>
  );
  return (
    <View style={[styles.header, appleMusic && voltaStyles.header]}>
      {settingsVisible ? (
        <View style={styles.headerLeft}>{heading}</View>
      ) : (
        <Pressable
          style={[styles.headerLeft, styles.settingsShortcut]}
          accessibilityRole="button"
          accessibilityLabel={[title, t('Open settings')].join(', ')}
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => router.push('/settings')}
        >
          {heading}
        </Pressable>
      )}
      {visibleButtons.length > 0 && (
        <View style={[styles.headerRight, appleMusic && voltaStyles.headerRight]}>
          {visibleButtons.map(({ key }) =>
            key === 'connection' ? (
              <HomeConnectionStatus
                key={key}
                ready={serverReady}
                unreachable={serverUnreachable}
                style={appleMusic ? voltaStyles.headerButton : undefined}
              />
            ) : (
              <HomeHeaderButton key={key} which={key} />
            ),
          )}
        </View>
      )}
    </View>
  );
}

/** Previews suppress navigation. Only the card appearance controls accept input. */
export function HomePartPreview({ part, draft, layout, onCardChange }: {
  onCardChange?: HomeHeroCardChange;
  part: 'heading' | 'chips' | 'hero'; draft?: string; layout?: HomeLayout;
}) {
  useTheme();
  const appleMusic = useSettings(s => s.uiStyle === 'appleMusic');
  const offline = useAuthStore(s => s.offline);
  const editable = !!onCardChange && part === 'hero' && (layout?.heroStyle === 'medium' || layout?.heroStyle === 'large');
  return <AppleHomeContext.Provider value={appleMusic}>
    <View pointerEvents={editable ? 'auto' : 'none'} accessibilityElementsHidden={!editable}
      importantForAccessibility={editable ? 'auto' : 'no-hide-descendants'}
      style={{ borderRadius: 18, backgroundColor: colors.surface, paddingVertical: 12, marginBottom: 12, overflow: 'hidden' }}>
      {part === 'heading' ? <HomeHeading draft={draft} /> : part === 'chips' ? <HomeChips offline={offline} preview /> :
        layout ? <QuickGrid layout={layout} preview onCardChange={onCardChange} /> : null}
    </View>
  </AppleHomeContext.Provider>;
}

export interface HomeFeedEditor {
  onCardChange: HomeHeroCardChange;
  fixed: (items: { header: ReactNode; chips: ReactNode; hero: ReactNode; elsewhere: ReactNode }) => ReactNode;
  block: (section: HomeLayoutSection, content: ReactNode) => ReactNode;
}

/** Editor and Home share queries and presentation, but not navigation, pull
 * to refresh, or scroll position. Only nearby editor previews mount. */
export function HomeFeed({ editor }: { editor?: HomeFeedEditor }) {
  const scrollRef = useRef<ScrollView>(null);
  useScrollTopOnReselect(editor ? undefined : 'index', scrollRef);
  const dockScroll = useLiquidDockScrollHandler();
  const heroY = useSharedValue(0);
  const trackHero = useAnimatedScrollHandler(event => { heroY.set(event.contentOffset.y); });
  const homeScroll = useComposedEventHandler([trackHero, dockScroll]);
  const appleMusic = useSettings((s) => s.uiStyle === 'appleMusic');
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  // Counted, to answer whether a tab you have visited keeps working
  // afterwards: they stay mounted once opened, and freezing them is
  // supposed to stop them rendering while they are not on screen. If this
  // climbs while you are somewhere else, it does not.
  if (!editor) bump('render · home');
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const bottomPad = useScreenBottomPadding();
  const scanning = useScanProgress((s) => s.phase !== 'idle');
  const queryClient = useQueryClient();
  const t = useT();
  const [refreshing, setRefreshing] = useState(false);
  // Changes on each pull-to-refresh to force that the random rows (artists
  // and Discover) bring a new selection even if the library hasn't changed.
  const [reshuffleKey, setReshuffleKey] = useState(() => homeSeed);
  const legacyGrid = useSettings((s) => s.showQuickGrid);
  const showPlayingElsewhere = useSettings((s) => s.showPlayingElsewhere);
  const { layouts, layout, sections: homeSections, change: changeLayout } = useHomeLayouts();
  const showQuickGrid = layout.heroVisible ?? legacyGrid;
  const portrait = layout.artistCards === 'portraits';
  const focused = useIsFocused();
  const rank = useHomeArtistRanks(focused && homeSections.some(({ key, enabled }) => enabled
    && (key === 'mostPlayedArtists' || key === 'randomArtists' && portrait)));
  const artistRanks = rank.data?.pages[0];
  useSettings((s) => s.appFont); // re-render when font changes
  // Detects if the server is unreachable (shares cache with the "newest" section).
  // Online only: locally there is no server and the key is also used by QuickGrid.
  const { data: newestAlbums, isError: serverUnreachable, isSuccess: serverReady } = useQuery({
    queryKey: ['albumList', 'newest'],
    queryFn: () => getAlbumList('newest'),
    enabled: !!auth && !offline,
  });
  const albumCovers = useMemo(() => {
    const covers = new Map(artistRanks?.flatMap((row) => row.id ? [[row.id, row.albumCovers] as const] : []));
    if (portrait) for (const album of newestAlbums ?? []) {
      if (!album.artistId) continue;
      const current = covers.get(album.artistId) ?? [];
      const cover = album.coverArt ?? album.id;
      if (cover && current.length < 3 && !current.includes(cover)) covers.set(album.artistId, [...current, cover]);
    }
    return covers;
  }, [artistRanks, newestAlbums, portrait]);

  // Server unreachable with network up (not only when network drops):
  // triggers a probe. If it truly doesn't reach and there are downloads,
  // the engine falls to offline only (see store/autoUrl.ts).
  useEffect(() => {
    if (!editor && serverUnreachable) checkAutoUrlNow();
  }, [editor, serverUnreachable]);

  async function onRefresh() {
    setRefreshing(true);
    try {
      // Keep local rows on screen. RSS commits refresh the shelf independently
      // so a slow publisher cannot hold the Home refresh spinner open.
      if (homeSections.some(s => s.enabled && (s.key === 'podcasts' || s.key === 'nextPodcastEpisode')))
        requestPodcastHomeRefresh();
      await Promise.all([
        queryClient.invalidateQueries(),
        homeSections.some((section) => section.key === 'dailyRecommendations' && section.enabled)
          ? useDailyRecommendations.getState().refresh() : Promise.resolve(),
      ]);
      homeSeed = Date.now();
      setReshuffleKey(homeSeed);
    } finally { setRefreshing(false); }
  }

  const header = (
    <View style={[styles.topHeader, appleMusic && voltaStyles.topHeader]}>
      <HomeHeading ready={serverReady} unreachable={serverUnreachable} />
      {offline && scanning ? <ScanningPanel /> : null}
    </View>
  );

  function renderShelf(s: HomeLayoutSection) {
    if (!s.enabled) return null;
    const wrap = (child: ReactNode) => <ShelfContext.Provider key={s.key} value={layout.shelves[s.key]}>{child}</ShelfContext.Provider>;
    if (s.key === 'listeningStats') return wrap(<HomeListeningStats />);
    if (s.key === 'listeningNow') return offline ? null : wrap(<ListeningNowRow />);
    if (s.key === 'dailyRecommendations') {
      return wrap(<DailyRecommendationsSection key={s.key} appleMusic={appleMusic} />);
    }
    if (s.key === 'discover' && offline) return null;
    if (s.key === 'discover') {
      return wrap(
        <DiscoverSection key={s.key} title={t('Discover')} reshuffleKey={reshuffleKey} />
      );
    }
    if (s.key === 'randomArtists') {
      return wrap(
        <ArtistSection
          key={s.key}
          title={t('Random artists')}
          reshuffleKey={reshuffleKey}
          portrait={portrait}
          albumCovers={albumCovers}
        />
      );
    }
    if (s.key === 'artistRadios') return wrap(<ArtistRadiosSection />);
    if (s.key === 'playlists') {
      return wrap(<PlaylistsSection key={s.key} title={t('Playlists')} groups={layout.playlistGroups} showAll={layout.showAllPlaylists} />);
    }
    // Not gated on the server: the episodes are local.
    if (s.key === 'podcasts') {
      return wrap(<PodcastEpisodesSection key={s.key} title={t('Recent episodes')} />);
    }
    if (s.key === 'nextPodcastEpisode') {
      return wrap(<NextPodcastEpisodesSection />);
    }
    if (s.key === 'savedQueues') return wrap(<SavedQueuesSection />);
    if (s.key === 'recentSongs') return wrap(<RecentSongsSection key={s.key} title={t('Recently played songs')} />);
    if (s.key === 'mostPlayedSongs') {
      return wrap(<MostPlayedSongsSection key={s.key} title={t('Most played songs')} />);
    }
    if (s.key === 'mostPlayedArtists') {
      return wrap(<MostPlayedArtistsSection title={t('Most played artists')} artists={artistRanks} portrait={portrait} />);
    }
    if (s.key === 'randomSongs') {
      return wrap(<RandomSongsSection key={s.key} title={t('Random songs')} />);
    }
    const cfg = HOME_ALBUM_CONFIG[s.key];
    return wrap(<AlbumSection key={s.key} title={t(cfg.title)} type={cfg.type} />);
  }

  if (editor) {
    const visible = homeSections.filter(section => availableOnHome(section.key, offline));
    return <AppleHomeContext.Provider value={appleMusic}>
      <Animated.FlatList
        key={layout.id}
        data={visible}
        style={{ flex: 1 }}
        onScroll={dockScroll}
        scrollEventThrottle={16}
        initialNumToRender={2}
        maxToRenderPerBatch={3}
        windowSize={3}
        removeClippedSubviews={false}
        keyExtractor={section => section.key}
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: bottomPad + 16 }}
        ListHeaderComponent={<>{editor.fixed({
          header, chips: <HomeChips offline={offline} preview />,
          hero: <QuickGrid layout={layout} preview onCardChange={editor.onCardChange} />,
          elsewhere: !offline ? <PlayingElsewhereCard /> : null,
        })}</>}
        renderItem={({ item }) => <>{editor.block(item, renderShelf(item))}</>}
      />
    </AppleHomeContext.Provider>;
  }

  return (
    <AppleHomeContext.Provider value={appleMusic}>
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Animated.ScrollView
        ref={scrollRef}
        onScroll={showQuickGrid && layout.heroStyle && layout.heroStyle !== 'classic' ? homeScroll : dockScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.content, { paddingBottom: bottomPad }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
      >
        {header}
        {layouts.items.length > 1 ? <View style={{ paddingHorizontal: spacing.lg }}>
          <SelectList label={t('Home layout')} value={layout.id} applyAfterClose
            options={layouts.items.map((row) => ({ value: row.id, label: row.name || t('Original layout') }))}
            onChange={(id) => { void changeLayout((current) => selectHomeLayout(current, id)); }} />
        </View> : null}
        {/* First, above the chips: what was playing on the computer is the
            thing to pick up on opening the app, when there is one. */}
        {showPlayingElsewhere ? <PlayingElsewhereCard /> : null}
        <HomeChips offline={offline} />
        {!offline && serverUnreachable ? (
          <>
            <Message text={t("Couldn't reach the server. Check your connection.")} onRetry={onRefresh} />
            {homeSections.map((section) => section.enabled && (section.key === 'listeningStats' || section.key === 'savedQueues' || section.key === 'recentSongs' || section.key === 'artistRadios' || section.key === 'mostPlayedArtists') ? (
              <ShelfContext.Provider key={section.key} value={layout.shelves[section.key]}>
                {section.key === 'listeningStats' ? <HomeListeningStats /> : section.key === 'savedQueues' ? <SavedQueuesSection /> : section.key === 'artistRadios' ? <ArtistRadiosSection />
                  : section.key === 'mostPlayedArtists' ? <MostPlayedArtistsSection title={t('Most played artists')} artists={artistRanks} portrait={portrait} />
                  : <RecentSongsSection title={t('Recently played songs')} />}
              </ShelfContext.Provider>
            ) : null)}
          </>
        ) : (
          <>
            {showQuickGrid ? <QuickGrid layout={layout} preview={false} scrollY={heroY} /> : null}

            {/* Toggleable and reorderable rows (Settings → Personalization →
                Home sections). «Recently played» doesn't exist offline. */}
            {homeSections.map(renderShelf)}
          </>
        )}
      </Animated.ScrollView>
    </SafeAreaView>
    </AppleHomeContext.Provider>
  );
}

/** Adapted visual rhythm from Volta's Home (GPL-3.0): large type and cover-led shelves. */
const voltaStyles = themed((colors) => ({
  topHeader: { paddingTop: 18 },
  header: { alignItems: 'flex-end', marginBottom: 26 },
  title: { fontSize: 34, lineHeight: 42, fontWeight: '700', letterSpacing: -0.8 },
  headerRight: { gap: 8, alignItems: 'center' },
  headerButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  section: { marginBottom: 30 },
  sectionHeader: { justifyContent: 'flex-start', gap: 5, marginBottom: 14 },
  sectionHeading: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4, flexShrink: 1 },
  sectionTitle: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4, marginBottom: 14 },
  chipsRow: { marginBottom: 26 },
  chip: { backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 8 },
  featureRow: { paddingHorizontal: spacing.lg, gap: 16 },
  featureCard: { borderRadius: 18, overflow: 'hidden' },
  featureInfo: { padding: 14, gap: 4, minHeight: 96 },
  featureKind: { color: colors.textSecondary, fontSize: 12, lineHeight: 16 },
  featureName: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  featureSubtitle: { color: colors.textSecondary, fontSize: 15, lineHeight: 21 },
  compactFeatureInfo: { minHeight: 74, padding: 12, gap: 3 },
  compactFeatureName: { fontSize: 17, lineHeight: 22 },
  compactFeatureSubtitle: { fontSize: 14, lineHeight: 19 },
}));

const styles = themed((colors) => ({
  savedQueueRows: { paddingHorizontal: spacing.lg, gap: spacing.sm },
  safe: { flex: 1, backgroundColor: colors.background },
  topHeader: { paddingTop: spacing.md },
  content: { paddingBottom: spacing.md },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.lg,
  },
  settingsShortcut: { minWidth: 44 },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  greeting: { color: colors.text, fontSize: fontSize.xxl, letterSpacing: tracking.display, fontWeight: '400', flexShrink: 1 },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  chipsRow: { flexGrow: 0, marginBottom: spacing.lg },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHighlight,
  },
  chipText: { color: colors.text, fontSize: fontSize.sm, fontWeight: '500' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.xl,
  },
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    overflow: 'hidden',
    paddingRight: spacing.sm,
  },
  tileText: {
    flex: 1,
    color: colors.text,
    fontSize: fontSize.sm,
    fontWeight: '500',
  },
  section: { marginBottom: spacing.xl },
  // Same shape as the artist's shelves: title on the left, the way in on the
  // right, and the whole row pressable.
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  sectionHeaderTitle: { color: colors.text, fontSize: fontSize.lg, letterSpacing: tracking.heading, fontWeight: '500' },
  showAll: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '500' },
  sectionTitle: {
    color: colors.text,
    fontSize: fontSize.lg,
    letterSpacing: tracking.heading,
    fontWeight: '500',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  rowContent: { paddingHorizontal: spacing.lg, gap: spacing.md },
  scanPanel: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.lg,
    backgroundColor: 'transparent',
    borderRadius: radius.md,
  },
  scanBarTrack: {
    width: '100%',
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHighlight,
    overflow: 'hidden',
    marginTop: spacing.xs,
  },
  scanBarFill: { height: '100%', borderRadius: radius.pill, backgroundColor: colors.accent },
  scanTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  scanSub: { color: colors.textSecondary, fontSize: fontSize.sm, fontVariant: ['tabular-nums'] },
}));

const songListStyles = {
  page: {
    overflow: 'hidden' as const,
  },
};
