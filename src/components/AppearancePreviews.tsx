import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { useBarBlur } from '@/components/BarBlur';
import { useCoverRadius } from '@/components/Cover';
import { ExplicitBadge } from '@/components/ExplicitBadge';
import Icon from '@/components/Icon';
import { TrackSwipeable } from '@/components/TrackSwipeable';
import { FloatingGlassBackdrop } from '@/components/glass';
import { useT } from '@/i18n';
import { albumEditionPresentation } from '@/lib/albumEdition';
import { AMPP_DOCK } from '@/lib/amppDock';
import { haptic } from '@/lib/haptics';
import { TABS, type TabSegment } from '@/lib/tabOrigin';
import { useGlassTuning } from '@/store/glassTuning';
import { type SwipeAction, useSettings } from '@/store/settings';
import { TAB_BAR_HEIGHT, colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';
import { appleMusicStyles } from '@/theme/appleMusic';

// The samples intentionally have an edition, disc title, rating and explicit
// tag. Every switch has an example even in an empty or offline library.
const SUNSET = ['#452D62', '#E46865', '#F5B56D'] as const;
const TWILIGHT = ['#15204D', '#477ABC', '#79C1C3'] as const;

function Landscape({ blue = false }: { blue?: boolean }) {
  return <LinearGradient colors={blue ? TWILIGHT : SUNSET} style={styles.sky}>
    <View style={styles.sun} />
    <View style={[styles.ridge, { backgroundColor: blue ? '#31547F' : '#9D5063' }]} />
    <View style={[styles.hill, { backgroundColor: blue ? '#1A315D' : '#4C3056' }]} />
    <View style={styles.water} />
    <View style={styles.reflection} />
  </LinearGradient>;
}

function Artwork({ size, blue, corner }: { size: number; blue?: boolean; corner?: number }) {
  const rounded = useCoverRadius(size);
  return <View style={{ width: size, height: size, borderRadius: corner ?? rounded, overflow: 'hidden' }}>
    <Landscape blue={blue} />
  </View>;
}

function DetailSample({ playlist, apple }: { playlist?: boolean; apple: boolean }) {
  const t = useT();
  const album = useSettings((s) => s.albumStyle);
  const list = useSettings((s) => s.playlistStyle);
  const favorite = useSettings((s) => s.likeSymbolStyle === 'heart' ? 'heart-outline' : 'star-outline');
  const edition = useSettings((s) => s.albumEditionDisplay);
  const style = playlist ? list : album;
  const hero = style === 'artist';
  const primuse = style === 'primuse';
  const minidisc = style === 'minidisc' && apple;
  const panels = primuse || style === 'compact' && apple;
  const centered = primuse || apple;
  const overArt = primuse || hero && apple || minidisc;
  const ink = overArt ? '#FFFFFF' : colors.text;
  const secondary = overArt ? '#FFFFFFC9' : colors.textSecondary;
  const background = overArt ? playlist ? '#142E4E' : '#4A2543' : colors.background;
  const info = playlist ? { title: t('Blue Hour') } : albumEditionPresentation(t('Afterglow'), t('Deluxe'), edition);
  const metadata = [info.edition, playlist ? t('{n} minutes', { n: 42 }) : '2026'].filter(Boolean).join(' · ');
  const action = panels ? primuse ? ink : colors.accent : centered ? background : colors.onAccent;
  return <View style={[styles.sample, { backgroundColor: background }]}>
    {hero ? <>
      <View style={styles.hero}><Landscape blue={playlist} />
        <LinearGradient colors={['transparent', background]} style={StyleSheet.absoluteFill} />
      </View>
      <View style={styles.heroSpace} />
    </> : <>
      <LinearGradient colors={[playlist ? '#4E94CE70' : '#EE805775', 'transparent']} style={StyleSheet.absoluteFill} />
      <View style={styles.poster}>
        <Artwork blue={playlist} size={primuse ? 72 : minidisc ? 88 : 80} corner={primuse || minidisc ? 6 : undefined} />
      </View>
    </>}
    <Text style={[styles.sampleTitle, centered && styles.center, { color: ink }]} numberOfLines={2}>{info.title}</Text>
    <Text style={[styles.sampleArtist, centered && styles.center, { color: secondary }]} numberOfLines={1}>{t('River Lights')}</Text>
    <Text style={[styles.metadata, centered && styles.center, { color: secondary }]} numberOfLines={1}>{metadata}</Text>
    <View style={[styles.actions, !centered && styles.end]}>
      {!centered && <View style={styles.grow}><Icon name="ellipsis-horizontal" size={16} color={ink} /></View>}
      {!panels && <Icon name="shuffle" size={14} color={ink} />}
      <View style={[styles.play, !hero && centered && styles.grow, {
        backgroundColor: panels ? primuse ? '#FFFFFF32' : colors.surfaceHighlight : centered ? ink : colors.accent,
      }]}>
        <Icon name="play" size={13} color={action} />
        {!hero && centered && !panels && <Text style={[styles.small, { color: action }]} numberOfLines={1}>{t('Play')}</Text>}
      </View>
      {panels ? <View style={[styles.play, styles.grow, { backgroundColor: primuse ? '#FFFFFF32' : colors.surfaceHighlight }]}>
        <Icon name="shuffle" size={15} color={action} />
      </View> : centered && <Icon name={hero ? favorite : 'arrow-down'} size={14} color={ink} />}
      {style === 'volta' && apple && <Icon name="ellipsis-horizontal" size={14} color={ink} />}
    </View>
  </View>;
}

export function PageLayoutPreview() {
  useTheme();
  const t = useT();
  const apple = useSettings((s) => s.uiStyle === 'appleMusic');
  return <View style={styles.panel} pointerEvents="none" accessible accessibilityLabel={t('Preview {name}', { name: t('Page layouts') })}>
    <View style={styles.row}>
      <Text numberOfLines={1} style={[styles.grow, styles.heading, apple && styles.large]}>
        {apple ? t('Library') : t('Your library')}
      </Text>
      {!apple && <Icon name="calendar-outline" size={19} color={colors.text} />}
      <Icon name="search" size={19} color={colors.text} />
      <Icon name="add" size={22} color={colors.text} />
    </View>
    <View style={styles.samples}>
      {[false, true].map((playlist) => <View key={playlist ? 'playlist' : 'album'} style={styles.column}>
        <DetailSample playlist={playlist} apple={apple} />
        {/* Library thumbnails keep the chosen corners even for full-bleed headers. */}
        <View style={styles.legend}>
          <Artwork blue={playlist} size={36} />
          <Text style={styles.caption} numberOfLines={1}>{playlist ? t('Playlist') : t('Album')}</Text>
        </View>
      </View>)}
    </View>
  </View>;
}

function SampleSong({ second = false }: { second?: boolean }) {
  const t = useT();
  const apple = useSettings((s) => s.uiStyle === 'appleMusic');
  const spacious = useSettings((s) => s.listDensity === 'spacious');
  const artwork = useSettings((s) => s.showListArtwork);
  const duration = useSettings((s) => s.showSongDuration);
  const rating = useSettings((s) => s.showListRating);
  return <View style={[styles.song, apple && appleMusicStyles.mediaRow, spacious && styles.spacious]}>
    {artwork && <Artwork blue={second} size={spacious ? 56 : 48} />}
    <View style={styles.grow}>
      <Text style={[styles.songTitle, apple && appleMusicStyles.rowTitle]} numberOfLines={1}>
        {second ? t('Soft Rain') : t('The Night Train')}
      </Text>
      <View style={styles.byline}>
        {!second && <ExplicitBadge status="explicit" />}
        <Text numberOfLines={1} style={[styles.caption, apple && appleMusicStyles.rowSubtitle]}>{t('River Lights')}</Text>
      </View>
    </View>
    {rating && !second && <View style={styles.rating}>
      {[1, 2, 3].map((n) => <Icon key={n} name="star" size={12} color={colors.accent} />)}
    </View>}
    {duration && <Text style={styles.duration}>{second ? '4:18' : '3:42'}</Text>}
    <Icon name="ellipsis-horizontal" size={18} color={colors.textSecondary} />
  </View>;
}

export function SongListPreview() {
  useTheme();
  const t = useT();
  return <View style={[styles.panel, styles.songs]} pointerEvents="none" accessible accessibilityLabel={t('Preview {name}', { name: t('Song lists') })}>
    <SampleSong />
    <View style={styles.separator} />
    <SampleSong second />
  </View>;
}

export function SongDetailsPreview() {
  useTheme();
  const t = useT();
  const photo = useSettings((s) => s.showArtistPhoto);
  const description = useSettings((s) => s.showPlaylistDescription);
  const genres = useSettings((s) => s.showGenreChips);
  const discs = useSettings((s) => s.showDiscHeaders);
  return <View style={styles.inset} pointerEvents="none" accessible accessibilityLabel={t('Preview {name}', { name: t('Album and artist details') })}>
    <View style={styles.row}>
      <Artwork size={64} />
      <View style={styles.grow}>
        <Text style={styles.album} numberOfLines={1}>{t('Afterglow')}</Text>
        <View style={styles.byline}>
          {photo && <LinearGradient colors={TWILIGHT} style={styles.photo}><Icon name="person" color="#FFFFFF" size={13} /></LinearGradient>}
          <Text style={styles.caption} numberOfLines={1}>{t('River Lights')}</Text>
        </View>
      </View>
    </View>
    {description && <Text style={styles.caption}>{t('Piano and strings for the last train home.')}</Text>}
    {genres && <View style={styles.tags}>{[t('Instrumental'), t('Ambient')].map((tag) =>
      <Text style={styles.genre} key={tag}>{tag}</Text>)}</View>}
    {discs && <Text style={styles.disc}>{t('Disc {n}', { n: 1 })} · {t('Blue Hour')}</Text>}
  </View>;
}

// Ordinary Text receives the active system/custom family and size from the
// same app-wide typography boundary as the rest of the settings screen.
export function FontPreview({ label, scale }: { label: string; scale: number }) {
  useTheme();
  const t = useT();
  return <View style={styles.panel} pointerEvents="none" accessible>
    <View style={styles.row}>
      <Text style={[styles.caption, styles.grow]}>{label}</Text>
      <Text style={styles.caption}>{Math.round(scale * 100)}%</Text>
    </View>
    <Text style={styles.specimen}>Aa 0123456789</Text>
    <Text style={styles.album}>{t('The Night Train')}</Text>
    <Text style={styles.caption}>{t('The river carries a ribbon of light.')}</Text>
  </View>;
}

const TAB_ICON = { index: 'home', search: 'search', library: 'library', explore: 'albums', options: 'settings' } as const;

export function NavigationPreview() {
  useTheme();
  const t = useT();
  const apple = useSettings((s) => s.uiStyle === 'appleMusic');
  const labels = useSettings((s) => s.showTabLabels);
  const always = useSettings((s) => s.alwaysShowTabs);
  const chosen = useSettings((s) => s.defaultTab);
  const tabs = useSettings((s) => s.bottomTabs).filter((tab) => tab.enabled);
  const blur = useBarBlur('tabs');
  const plus = useGlassTuning((s) => s.mode === 'amPlus');
  const height = plus ? AMPP_DOCK.navigationHeight : TAB_BAR_HEIGHT;
  const selected = tabs.some((tab) => tab.key === chosen) ? chosen : 'index';
  const search = tabs.some((tab) => tab.key === 'search');
  const main = tabs.filter((tab) => tab.key !== 'search').map((tab) => tab.key);
  const segment = (key: TabSegment, separate = false) => {
    const tab = TABS.find((item) => item.segment === key)!;
    const active = key === selected;
    const color = active ? colors.accent : colors.text;
    const name = TAB_ICON[key];
    return <View key={key} collapsable={false} style={styles.slot}>
      {active && !separate && <FloatingGlassBackdrop appearance="selection" radius={height / 2 - 4} blurred={blur} />}
      <Icon name={active || separate ? name : `${name}-outline`} size={plus ? AMPP_DOCK.iconSize : 30} color={color} />
      {labels && <Text numberOfLines={1} style={{ color, fontSize: plus ? AMPP_DOCK.labelSize : 12, fontWeight: active ? '700' : '500' }}>
        {t(apple && key === 'library' ? 'Library' : tab.shortLabel ?? tab.label)}
      </Text>}
    </View>;
  };
  return <View style={styles.navigation} pointerEvents="none" accessible>
    <LinearGradient colors={['#EB9F7338', '#B23A693A', '#556BDB55']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
      style={styles.dock}>
      <View collapsable={false} style={[styles.bar, styles.grow, { height, paddingHorizontal: plus ? AMPP_DOCK.tabInset : 12 }]}>
        <FloatingGlassBackdrop radius={height / 2} tint={colors.surface} blurred={blur} />
        {main.map((key) => segment(key))}
        {search && plus && segment('search')}
      </View>
      {search && !plus && <View collapsable={false} style={[styles.bar, { width: height, height }]}>
        <FloatingGlassBackdrop radius={height / 2} tint={colors.surface} blurred={blur} />
        {segment('search', true)}
      </View>}
    </LinearGradient>
    <Text style={[styles.caption, styles.center]}>{always ? t('Tabs and detail pages') : t('Tab pages only')}</Text>
  </View>;
}

const SWIPE_ICON = { queue: 'list', next: 'play-forward', menu: 'ellipsis-horizontal' } as const;

export function SwipePreview() {
  useTheme();
  const t = useT();
  const favorite = useSettings((s) => s.likeSymbolStyle === 'star' ? 'star' : 'heart');
  const right = useSettings((s) => s.swipeAction);
  const left = useSettings((s) => s.swipeLeftAction);
  const icon = (action: SwipeAction, tone: string) => action === 'off' ? null :
    <Icon name={action === 'favorite' ? favorite : SWIPE_ICON[action]} size={22} color={tone} />;
  // Reuse the row's drag thresholds and spring, with no player or server action.
  return <View style={styles.inset}>
    <TrackSwipeable rowIdentity={`preview:${right}:${left}`} allowRight={right !== 'off'} allowLeft={left !== 'off'}
      actionWidth={22 + spacing.lg * 2} onSwipe={() => haptic('light')}
      renderAction={(direction) => <View style={styles.swipeAction}>{icon(direction > 0 ? right : left, colors.onAccent)}</View>}>
      <Animated.View style={styles.swipeRow}><SampleSong /></Animated.View>
    </TrackSwipeable>
    <View style={styles.row}>
      {icon(right, colors.accent)}
      <Text style={[styles.caption, styles.center, styles.grow]}>
        {left === 'off' && right === 'off' ? t('Both swipe directions are off.') : t('Try swiping this sample song. Your music stays unchanged.')}
      </Text>
      {icon(left, colors.accent)}
    </View>
  </View>;
}

const styles = themed((c) => ({
  panel: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm, overflow: 'hidden' },
  inset: { padding: spacing.lg, gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  grow: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  caption: { fontSize: fontSize.xs, lineHeight: 17, color: c.textSecondary, flexShrink: 1 },
  sky: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  sun: { position: 'absolute', width: '32%', aspectRatio: 1, borderRadius: 999, backgroundColor: '#FFE9AA', top: '20%', left: '51%' },
  ridge: { position: 'absolute', left: '-15%', top: '57%', width: '140%', height: '68%', borderRadius: 28, transform: [{ rotate: '-18deg' }] },
  hill: { position: 'absolute', left: '-38%', top: '54%', width: '125%', height: '78%', borderRadius: 26, transform: [{ rotate: '21deg' }] },
  water: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '26%', backgroundColor: '#151E40' },
  reflection: { position: 'absolute', width: '27%', bottom: '16%', left: '54%', height: '5%', borderRadius: 12, backgroundColor: '#FFE5B575' },
  heading: { fontSize: 21, color: c.text },
  large: { fontSize: 24, fontWeight: '700', letterSpacing: -0.5 },
  samples: { flexDirection: 'row', gap: spacing.sm },
  column: { flex: 1, alignItems: 'center', gap: spacing.sm },
  legend: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sample: { flexGrow: 1, width: '100%', gap: 2, borderRadius: radius.md, overflow: 'hidden', padding: spacing.sm },
  hero: { ...StyleSheet.absoluteFill, height: 130 },
  heroSpace: { height: 75 },
  poster: { alignItems: 'center', marginBottom: spacing.xs },
  sampleTitle: { fontSize: 13, fontWeight: '700' },
  sampleArtist: { fontSize: 11 },
  metadata: { fontSize: 10 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: spacing.xs },
  end: { justifyContent: 'flex-end' },
  play: { minHeight: 26, minWidth: 26, flexDirection: 'row', gap: 2, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  small: { fontSize: 11, flexShrink: 1 },
  songs: { paddingVertical: spacing.xs, gap: 0 },
  song: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.sm, gap: spacing.md },
  spacious: { paddingVertical: spacing.md, minHeight: 70 },
  songTitle: { color: c.text, fontSize: fontSize.md },
  byline: { flexDirection: 'row', gap: spacing.xs, alignItems: 'center', marginTop: 2 },
  duration: { fontSize: fontSize.sm, color: c.textMuted },
  rating: { flexDirection: 'row', gap: 1 },
  separator: { backgroundColor: c.border, height: StyleSheet.hairlineWidth },
  album: { fontSize: 18, fontWeight: '600', color: c.text },
  photo: { alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: 11 },
  tags: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  genre: { color: c.text, fontSize: fontSize.xs, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5,
    borderColor: c.border, borderWidth: 1 },
  disc: { color: c.textSecondary, fontSize: fontSize.sm, fontWeight: '600' },
  specimen: { fontSize: 26, color: c.accent },
  navigation: { gap: spacing.sm, marginBottom: spacing.sm },
  dock: { flexDirection: 'row', padding: spacing.sm, gap: spacing.sm, borderRadius: radius.xl, overflow: 'hidden' },
  bar: { flexDirection: 'row', paddingVertical: 4 },
  slot: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  swipeRow: { backgroundColor: c.surfaceHighlight, paddingHorizontal: spacing.sm, borderRadius: radius.md },
  swipeAction: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent },
}));
