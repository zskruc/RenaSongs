/** Home hero presentation based on chenqi92/primuse 2f4d2eea (AGPL-3.0-only).
 * Home owns navigation. The editor can change the sampled card and its appearance. */
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Switch, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation, interpolate, useAnimatedReaction, useAnimatedStyle, useFrameCallback,
  useReducedMotion, useSharedValue, withTiming, type FrameInfo, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Cover } from '@/components/Cover';
import { FavoritesArt } from '@/components/FavoritesArt';
import { cachedArtworkAccent, toneOf } from '@/hooks/useDominantColor';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { useScreenSize } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import {
  cardBackdrop, heroCardKey, heroCardSize, heroDistance, heroInView, heroWall,
  type HomeHeroBackdrop, type HomeHeroCards, type HomeHeroCardChange, type HomeHeroItem, type HomeHeroStyle,
} from '@/lib/homeHero';
import { spacing, useTheme } from '@/theme';

type Props = {
  items: HomeHeroItem[];
  style: Exclude<HomeHeroStyle, 'classic'>;
  backdrop: HomeHeroBackdrop;
  preview: boolean;
  cards?: HomeHeroCards;
  onCardChange?: HomeHeroCardChange;
  scrollY?: SharedValue<number>;
};
type Clock = SharedValue<number>;
type Shelf = Pick<Props, 'items' | 'preview'> & { width: number; shortHeight?: number };

// A single frame clock drives the composited layers. Stop on blur, on scroll
// out of the viewport and after a short sample in the editor.
function useHeroClock(enabled: boolean, scrollY: Clock | undefined, top: number, height: number, viewport: number, sample?: string) {
  const [visible, setVisible] = useState(false);
  const seconds = useSharedValue(0);
  useAnimatedReaction(
    () => enabled && heroInView(top, height, scrollY?.get() ?? 0, viewport),
    (next, previous) => { if (next !== previous) scheduleOnRN(setVisible, next); },
  );
  const frame = useFrameCallback(useCallback(({ timeSincePreviousFrame }: FrameInfo) => {
    'worklet';
    if (timeSincePreviousFrame !== null) seconds.set(seconds.get() + Math.min(timeSincePreviousFrame, 80) / 1000);
  }, [seconds]), false);
  useForegroundEffect(useCallback(() => {
    if (!enabled || !visible) return;
    frame.setActive(true);
    const stop = sample ? setTimeout(() => frame.setActive(false), 3200) : undefined;
    return () => {
      if (stop !== undefined) clearTimeout(stop);
      frame.setActive(false);
    };
  }, [enabled, visible, frame, sample]));
  return seconds;
}

function HeroLink({ item, preview, repeat, style, children }: {
  item: HomeHeroItem; preview: boolean; repeat?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode;
}) {
  if (preview) return <View style={style}>{children}</View>;
  return <Pressable style={style} accessible={!repeat} importantForAccessibility={repeat ? 'no-hide-descendants' : 'auto'}
    accessibilityRole="link" accessibilityLabel={[item.name, item.subtitle].filter(Boolean).join(', ')}
    onPress={() => router.push(item.href)}>{children}</Pressable>;
}

function Artwork({ item, size }: { item: HomeHeroItem; size: number }) {
  return item.favorites ? <FavoritesArt size={size} square /> : <Cover uri={item.cover} size={size} square transition={0} />;
}

function Caption({ item, centered = false }: { item: HomeHeroItem; centered?: boolean }) {
  const theme = useTheme(), t = useT();
  const subtitle = item.subtitle || t(item.favorites ? 'Quick access' : item.href.startsWith('/playlist/') ? 'Playlist' : 'Album');
  return <View style={styles.caption}>
    <Text style={[styles.title, centered && { color: theme.text, textAlign: 'center' }]}
      numberOfLines={centered ? 1 : 2} maxFontSizeMultiplier={1.4}>{item.name}</Text>
    <Text style={[styles.subtitle, centered && { color: theme.textSecondary, textAlign: 'center' }]}
      numberOfLines={1} maxFontSizeMultiplier={1.4}>{subtitle}</Text>
  </View>;
}

// Primuse HomeHeroCarousel: keep the fixed covers mounted and move them around
// a ring on the UI thread. Only a change of centered item updates the caption.
function CarouselCover({ item, preview, slot, slots, side, position, reduced, repeat }: {
  item: HomeHeroItem; preview: boolean; slot: number; slots: number; side: number;
  position: SharedValue<number>; reduced: boolean; repeat: boolean;
}) {
  const motion = useAnimatedStyle(() => {
    const p = heroDistance(slot, position.get(), slots);
    const d = Math.min(4, Math.abs(p));
    const spread = interpolate(d, [0, 1, 2, 3, 4], [0, 0.52, 0.74, 0.9, 1.02]);
    return {
      zIndex: Math.round((4 - d) * 100),
      opacity: Math.min(1, 4 - d),
      transform: [
        { translateX: Math.sign(p) * side * spread }, { perspective: 2 * side },
        { rotateY: `${reduced ? 0 : Math.max(-1, Math.min(1, p)) * -34}deg` },
        { scale: interpolate(d, [0, 1, 2, 3, 4], [1, 0.8, 0.66, 0.56, 0.48]) },
      ],
    };
  });
  return <Animated.View style={[styles.floating, motion]}>
    <HeroLink item={item} preview={preview} repeat={repeat} style={styles.clip}>
      <Artwork item={item} size={side} />
    </HeroLink>
  </Animated.View>;
}

function Carousel({ items, preview, width, shortHeight }: Shelf) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const position = useSharedValue(0), start = useSharedValue(0);
  const count = items.length;
  const slots = count === 1 ? 1 : Math.ceil(8 / count) * count;
  const compact = shortHeight !== undefined && width >= 480;
  const side = compact ? Math.max(96, Math.min(150, Math.round(shortHeight * 0.4 - 32)))
    : Math.min(width * 0.62, 300, Math.max(160, Math.round(width * 0.5)));
  const step = Math.max(1, Math.round(side * 0.56));
  const current = items[index % count];
  useAnimatedReaction(() => ((Math.round(position.get()) % count) + count) % count,
    (next, previous) => { if (next !== previous) scheduleOnRN(setIndex, next); });
  useForegroundEffect(useCallback(() => {
    if (!preview || count < 2 || reduced) return;
    const timer = setTimeout(() => position.set(withTiming(1, { duration: 510 })), 500);
    return () => { clearTimeout(timer); cancelAnimation(position); };
  }, [preview, position, count, reduced]));
  const pan = Gesture.Pan().enabled(!preview && count > 1).activeOffsetX([-10, 10]).failOffsetY([-12, 12])
    .onStart(() => { cancelAnimation(position); start.set(position.get()); })
    .onUpdate(e => position.set(start.get() - e.translationX / step))
    .onEnd((e, success) => {
      const glide = success && !reduced ? Math.max(-2, Math.min(2, e.velocityX * 0.12 / step)) : 0;
      const target = Math.round(position.get() - glide);
      position.set(reduced ? target : withTiming(target, { duration: 210 }));
    });
  return <View style={compact ? styles.compactCarousel : undefined}>
    <GestureDetector gesture={pan} touchAction="pan-y">
      <View style={[styles.stage, { height: side + 32 }, compact && styles.fill]}>
        {Array.from({ length: slots }, (_, slot) => <CarouselCover key={slot} item={items[slot % count]}
          preview={preview} slot={slot} slots={slots} side={side} position={position} reduced={reduced} repeat={slot >= count} />)}
      </View>
    </GestureDetector>
    <HeroLink item={current} preview={preview} style={compact ? { width: '35%' } : undefined}>
      <Caption item={current} centered />
    </HeroLink>
  </View>;
}

// Reuse an existing artwork swatch when available. Asking the image color
// sampler to fetch every cover again would double the shelf's requests.
function CardBackdrop({ item, variant, seconds, compact }: {
  item: HomeHeroItem; variant: ReturnType<typeof cardBackdrop>; seconds?: Clock; compact: boolean;
}) {
  const accent = item.cover && cachedArtworkAccent(item.cover);
  const seed = accent || (item.favorites ? '#886aea' : item.href.startsWith('/album/') ? '#527fa5' : '#915a98');
  const tint = toneOf(seed, 0.58, 0.8);
  const deep = toneOf(seed, 0.16, 0.56);
  const light = useAnimatedStyle(() => {
    const time = seconds?.get() ?? 0;
    return {
      opacity: variant === 'glow' ? 0.53 + 0.17 * Math.sin(time * 0.32) : 0.69,
      transform: [{ translateX: variant === 'flow' ? Math.sin(time * 0.38) * 42 : 0 }],
    };
  });
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
    <LinearGradient colors={[compact ? tint : tint + '00', deep]}
      start={{ x: 0.15, y: compact ? 0 : 0.18 }} end={{ x: 0.55, y: 1 }} style={StyleSheet.absoluteFill} />
    {variant !== 'gradient' ? <Animated.View style={[styles.light, light, {
      experimental_backgroundImage: variant === 'glow'
        ? `radial-gradient(ellipse at 66% 48%, ${tint}, transparent 68%)`
        : `radial-gradient(ellipse at 30% 72%, ${tint}, transparent 50%), radial-gradient(ellipse at 72% 34%, ${tint}, transparent 46%)`,
    }]} /> : null}
    <LinearGradient colors={compact ? ['#00000040', '#00000080'] : ['#00000000', '#00000096']}
      start={{ x: 0.5, y: compact ? 0 : 0.28 }} style={StyleSheet.absoluteFill} />
  </View>;
}

function CardOptions({ items, index, select, cards, onChange }: {
  items: HomeHeroItem[]; index: number; select: (key: string) => void; cards?: HomeHeroCards; onChange: HomeHeroCardChange;
}) {
  const t = useT(), theme = useTheme();
  const { href, name } = items[index];
  const appearance = cards?.[href];
  const options = [[undefined, t('Follow layout')], ['automatic', t('Automatic')], ['gradient', t('Gradient')],
    ['glow', t('Glow')], ['flow', t('Flow')]] as const;
  const step = (offset: number) => <Pressable accessibilityRole="button"
    accessibilityLabel={offset < 0 ? t('Previous card') : t('Next card')}
    onPress={() => select(items[(index + offset + items.length) % items.length].href)}
    style={[styles.arrow, { backgroundColor: theme.surfaceHighlight }]}>
    <Text style={{ color: theme.text, fontSize: 22 }} maxFontSizeMultiplier={1.3}>{offset < 0 ? '‹' : '›'}</Text>
  </Pressable>;
  return <View style={styles.options}>
    <View style={styles.controls}>
      {items.length > 1 && step(-1)}
      <Text accessibilityLiveRegion="polite" numberOfLines={2} style={[styles.choiceName, { color: theme.text }]}>
        {index + 1} / {items.length} · {name}
      </Text>
      {items.length > 1 && step(1)}
    </View>
    {heroCardKey(href) && <>
      <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{t('Background for this card')}</Text>
      <View style={styles.effects}>
        {options.map(([value, label]) => {
          const selected = appearance?.backdrop === value;
          return <Pressable key={value ?? 'layout'} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
            onPress={() => { if (!selected) onChange(href, { backdrop: value }); }}
            style={[styles.effect, { backgroundColor: theme.surfaceHighlight, borderColor: selected ? theme.accent : 'transparent' }]}>
            <Text style={{ color: selected ? theme.text : theme.textSecondary, fontSize: 13, fontWeight: selected ? '700' : '500' }}>{label}</Text>
          </Pressable>;
        })}
      </View>
      <View style={styles.controls}>
        <Text style={[styles.fill, { color: theme.text }]}>{t('Show card title')}</Text>
        <Switch accessibilityLabel={t('Show card title')} value={!appearance?.hideTitle}
          onValueChange={show => onChange(href, { hideTitle: !show })} />
      </View>
    </>}
  </View>;
}

function Cards({ items, medium, preview, width, shortHeight, backdrop, center, setCenter, seconds,
  cards, onCardChange, select }: Shelf & Pick<Props, 'cards' | 'onCardChange'> & {
  medium: boolean; backdrop: HomeHeroBackdrop; center: number; setCenter: (index: number) => void; seconds: Clock;
  select: (key: string) => void;
}) {
  const { compact, card, art } = heroCardSize(width, medium, shortHeight);
  const step = card + 14;
  const renderCard = ({ item, index }: { item: HomeHeroItem; index: number }) =>
    <HeroLink item={item} preview={preview} style={[styles.clip, { width: card, height: art }, compact && styles.row]}>
      <View style={!compact && StyleSheet.absoluteFill}><Artwork item={item} size={art} /></View>
      <View style={[styles.fill, { justifyContent: compact ? 'center' : 'flex-end' }]}>
        <CardBackdrop item={item} variant={cardBackdrop(backdrop, medium, item, cards)} compact={compact}
          seconds={center === index ? seconds : undefined} />
        {!cards?.[item.href]?.hideTitle && <Caption item={item} />}
      </View>
    </HeroLink>;
  if (preview && onCardChange) return <>
    <View style={styles.cardSample} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {renderCard({ item: items[center], index: center })}
    </View>
    <CardOptions items={items} index={center} select={select} cards={cards} onChange={onCardChange} />
  </>;
  const shown = preview ? items.slice(0, Math.ceil(width / step)) : items;
  return <FlatList horizontal data={shown} keyExtractor={item => item.key} showsHorizontalScrollIndicator={false}
    initialNumToRender={3} maxToRenderPerBatch={3} windowSize={3} scrollEnabled={!preview}
    snapToInterval={step} decelerationRate="fast" contentContainerStyle={styles.cards}
    scrollEventThrottle={80} onScroll={preview ? undefined : e => {
      const index = Math.round((e.nativeEvent.contentOffset.x + (width - card) / 2) / step);
      setCenter(Math.max(0, Math.min(index, items.length - 1)));
    }}
    renderItem={renderCard} />;
}

const SPEEDS = [-14, 18, -12, 16];

function WallRow({ row, items, metrics, seconds, preview }: Pick<Shelf, 'items' | 'preview'> & {
  row: number; metrics: ReturnType<typeof heroWall>; seconds: Clock;
}) {
  const { step, perRow, columns, side, gap } = metrics;
  const period = perRow * step;
  const speed = SPEEDS[row];
  const drift = useAnimatedStyle(() => {
    const travel = (seconds.get() * Math.abs(speed) + row * step * 0.5) % period;
    return { transform: [{ translateX: speed < 0 ? -travel : travel - period }] };
  });
  return <Animated.View style={[styles.row, { width: columns * step, gap }, drift]}>
    {Array.from({ length: columns }, (_, column) => {
      const index = row * perRow + column % perRow;
      const item = items[(index + (items.length <= perRow ? row : 0)) % items.length];
      return <HeroLink key={column} item={item} preview={preview} style={styles.tile}
        repeat={index === 0 || index >= items.length || column >= perRow}>
        <Artwork item={item} size={side} />
      </HeroLink>;
    })}
  </Animated.View>;
}

function Wall({ items, preview, width, shortHeight, seconds }: Shelf & { seconds: Clock }) {
  const metrics = heroWall(width, items.length, shortHeight);
  return <View style={[styles.clip, styles.wall, { width: metrics.card, height: metrics.height }]}>
    <View style={{ width: metrics.span, gap: metrics.gap, transform: [{ rotate: `-${metrics.tilt}deg` }] }}>
      {SPEEDS.map((_, row) => <WallRow key={row} row={row} items={items} preview={preview} metrics={metrics} seconds={seconds} />)}
    </View>
    <LinearGradient colors={['#00000015', '#00000000', '#000000ce']} locations={[0, 0.3, 1]}
      pointerEvents="none" style={StyleSheet.absoluteFill} />
    <HeroLink item={items[0]} preview={preview} style={styles.wallCaption}><Caption item={items[0]} /></HeroLink>
  </View>;
}

export function HomeHero({ items, style, backdrop, preview, scrollY, cards, onCardChange }: Props) {
  const { short, height } = useScreenSize();
  const [layout, setLayout] = useState({ width: 0, height: 0, y: 0 });
  const [center, setCenter] = useState(0);
  const reduced = useReducedMotion();
  const medium = style === 'medium';
  const [selected, select] = useState<string>();
  const featured = medium || style === 'large';
  const editing = preview && featured && !!onCardChange;
  const inert = preview && !editing;
  const active = editing ? Math.max(0, items.findIndex(item => item.href === selected)) : Math.min(center, items.length - 1);
  const item = items[active];
  const variant = featured && item ? cardBackdrop(backdrop, medium, item, cards) : undefined;
  const moving = !!item && (style === 'wall' || (featured && variant !== 'gradient'));
  const sample = preview ? [style, variant, item?.href].join(':') : undefined;
  const seconds = useHeroClock(moving && !reduced, scrollY, layout.y, layout.height, height, sample);
  if (!items.length) return null;
  const width = Math.floor(layout.width - (preview ? 0 : 2 * spacing.lg));
  const shelf = { items, preview, width, shortHeight: short ? height : undefined };
  return <View style={!preview && styles.shelf} pointerEvents={inert ? 'none' : 'auto'}
    accessibilityElementsHidden={inert} importantForAccessibility={inert ? 'no-hide-descendants' : 'auto'}
    onLayout={e => setLayout(e.nativeEvent.layout)}>
    {width > 0 && (style === 'carousel' ? <Carousel {...shelf} />
      : style === 'wall' ? <Wall {...shelf} seconds={seconds} />
        : <Cards {...shelf} medium={medium} backdrop={backdrop} seconds={seconds} center={active} setCenter={setCenter}
          cards={cards} onCardChange={onCardChange} select={select} />)}
  </View>;
}

const styles = StyleSheet.create({
  shelf: { paddingHorizontal: spacing.lg, marginBottom: spacing.xl },
  clip: { borderRadius: 18, overflow: 'hidden' },
  caption: { paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  title: { fontSize: 17, fontWeight: '700', color: '#fff' },
  subtitle: { fontSize: 14, color: '#ffffffea' },
  floating: { position: 'absolute', boxShadow: '0 5px 12px rgba(0,0,0,0.24)', borderRadius: 18 },
  compactCarousel: { flexDirection: 'row-reverse', alignItems: 'center' },
  stage: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { flex: 1 },
  row: { flexDirection: 'row' },
  cards: { gap: 14 },
  cardSample: { alignItems: 'center' },
  options: { paddingHorizontal: 12, paddingTop: 12, gap: 10 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  arrow: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  choiceName: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '600' },
  effects: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  effect: { minHeight: 42, paddingHorizontal: 12, borderWidth: 1, borderRadius: 20, justifyContent: 'center' },
  light: { position: 'absolute', left: -42, right: -42, top: 0, bottom: 0 },
  wall: { alignItems: 'center', alignSelf: 'center', justifyContent: 'center', backgroundColor: '#101015' },
  wallCaption: { position: 'absolute', left: 0, bottom: 0, maxWidth: '95%' },
  tile: { borderRadius: 7, overflow: 'hidden' },
});
