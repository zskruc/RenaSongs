/**
 * SPDX-License-Identifier: AGPL-3.0-only
 * React Native adaptation of AMLL react-full controls, commit 5fee356362353dbb24ce9bea3a62536478040de7.
 * Original MediaButton/ToggleIconButton/MenuButton/PrebuiltLyricPlayer sources and
 * modifications are listed in THIRD_PARTY_NOTICES.md; license: licenses/AMLL-AGPL-3.0.txt.
 */
import { Image, type ImageSource } from 'expo-image';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';

import { useT } from '@/i18n';
import type { SkipDirection, SkipHoldBindings, SpokenStepButton } from '@/components/SkipPeek';
import type { Song } from '@/api/data';
import { FavoriteButton } from '@/components/FavoriteButton';
import { useFavoriteIds } from '@/hooks/useFavoriteIds';
import {
  amllBottomActionLayout, amllMoreButtonSize, amllPlayerControlLayout,
  type AmllTransportAction,
} from '@/lib/amllPlayerControls';
import type { PlayerAction, PlayerControlLayout } from '@/lib/playerControlLayout';
import { motion } from '@/theme/motion';

const WHITE = '#FFFFFF';
const CSS_EASE = Easing.bezier(.25, .1, .25, 1);
const PRESS_TIMING = { easing: CSS_EASE, reduceMotion: motion.reduceMotion.decorative };

// Original SVG geometry with explicit white paint: AndroidSVG's Expo tint
// adapter does not replace currentColor. Asset provenance records this change.
const ICONS: Record<string, ImageSource> = {
  previous: require('../../assets/amll-controls/previous.svg'),
  next: require('../../assets/amll-controls/next.svg'),
  play: require('../../assets/amll-controls/play.svg'),
  pause: require('../../assets/amll-controls/pause.svg'),
  'lyrics-off': require('../../assets/amll-controls/lyrics-off.svg'),
  'lyrics-on': require('../../assets/amll-controls/lyrics-on.svg'),
  'queue-off': require('../../assets/amll-controls/queue-off.svg'),
  'queue-on': require('../../assets/amll-controls/queue-on.svg'),
  output: require('../../assets/amll-controls/output.svg'),
  more: require('../../assets/amll-controls/more.svg'),
};

function Glyph({ name, size, rotate = 0 }: { name: string; size: number; rotate?: number }) {
  return <Image source={ICONS[name]} style={{ width: size, height: size,
    transform: rotate ? [{ rotate: `${rotate}deg` }] : undefined }}
    contentFit="contain" transition={0} recyclingKey={name} accessible={false} pointerEvents="none" />;
}

type MorePress = (onNativeOpen: () => void) => void;
type ButtonAction =
  | { kind?: 'media' | 'toggle' | 'menu'; onPress: () => void }
  | { kind: 'more'; onPress: MorePress };

export function MediaButton({ label, size, visualSize = size, active, selected, onPress, onLongPress, skipHold, children, kind }: ButtonAction & {
  label: string;
  size: number;
  visualSize?: number;
  active: boolean;
  selected?: boolean;
  onLongPress?: () => void;
  skipHold?: SkipHoldBindings;
  children: ReactNode;
}) {
  const scale = useSharedValue(1);
  const highlight = useSharedValue(0);
  const live = useRef({ active, mounted: true, hovered: false, press: 0, takenOver: false });
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const background = useAnimatedStyle(() => ({ backgroundColor: 'white', opacity: highlight.get() }));
  useLayoutEffect(() => {
    live.current.active = active;
    if (!active) {
      live.current.press++;
      cancelAnimation(scale); cancelAnimation(highlight); scale.set(1); highlight.set(0);
    }
  }, [active, scale, highlight]);
  useEffect(() => {
    const lifetime = live.current;
    lifetime.mounted = true;
    return () => { lifetime.mounted = false; cancelAnimation(scale); cancelAnimation(highlight); };
  }, [scale, highlight]);
  const canAct = () => live.current.active && live.current.mounted;
  return (
    <Pressable disabled={!active} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !active, ...(selected == null ? {} : { selected }) }}
      onPress={() => {
        if (!canAct()) return;
        if (kind !== 'more') { onPress(); return; }
        // Only this press's native menu can retire its covered button. RN may
        // deliver a short tap's press-out after the dialog already started.
        const press = ++live.current.press;
        onPress(() => {
          if (!canAct() || press !== live.current.press || live.current.takenOver) return;
          live.current.takenOver = true;
          cancelAnimation(scale); cancelAnimation(highlight);
          scale.set(1); highlight.set(0);
        });
      }}
      {...skipHold}
      onLongPress={onLongPress || skipHold?.onLongPress ? (event) => {
        if (!canAct()) return;
        if (onLongPress) onLongPress();
        else skipHold?.onLongPress?.(event);
      } : undefined}
      onPressIn={() => {
        if (!canAct()) return;
        live.current.press++; live.current.takenOver = false;
        cancelAnimation(scale);
        scale.set(withTiming(.9, { ...PRESS_TIMING, duration: 80 }));
        highlight.set(withTiming(2 / 15, { ...PRESS_TIMING, duration: 80 }));
      }}
      onPressOut={(event) => {
        if (!live.current.mounted || live.current.takenOver) return;
        skipHold?.onPressOut?.(event);
        if (!canAct()) { scale.set(1); highlight.set(0); return; }
        scale.set(withTiming(1, { ...PRESS_TIMING, duration: 140 }));
        highlight.set(withTiming(canAct() && live.current.hovered ? 2 / 15 : 0,
          { ...PRESS_TIMING, duration: 140 }));
      }}
      onHoverIn={() => {
        live.current.hovered = true; live.current.takenOver = false;
        if (canAct()) highlight.set(withTiming(2 / 15, { ...PRESS_TIMING, duration: 80 }));
      }}
      onHoverOut={() => {
        live.current.hovered = false;
        if (live.current.mounted && !live.current.takenOver) highlight.set(withTiming(0, { ...PRESS_TIMING, duration: 140 }));
      }}
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View pointerEvents="none" style={[styles.buttonSurface,
        { width: visualSize, height: visualSize, borderRadius: visualSize / 2 },
        (kind === 'menu' || kind === 'more') && { backgroundColor: 'rgba(255,255,255,0.15)' }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: visualSize / 2 }, background]} />
        <Animated.View style={[styles.glyphCenter, animated]}>{children}</Animated.View>
      </View>
    </Pressable>
  );
}

export interface AmllPlayerBottomActionsProps {
  width: number;
  viewportWidth?: number;
  viewportHeight?: number;
  horizontal: boolean;
  showLyrics: boolean;
  queueOpen?: boolean;
  outputLabel?: string;
  active?: boolean;
  onLyrics: () => void;
  onOutput: () => void;
  onQueue: () => void;
  buttonLayout?: PlayerControlLayout;
  renderShortcut?: (action: PlayerAction, location: 'bar' | 'edge') => ReactNode;
}

/** Source row-reverse puts output at left and lyrics/queue at right in landscape. */
export function AmllPlayerBottomActions({ width, viewportWidth = width, viewportHeight = 840, horizontal,
  showLyrics, queueOpen = false, outputLabel, active = true, onLyrics, onOutput, onQueue, buttonLayout, renderShortcut }: AmllPlayerBottomActionsProps) {
  const t = useT();
  const geometry = amllBottomActionLayout(width, horizontal, viewportWidth, viewportHeight, buttonLayout?.bar);
  if (!geometry.slots.length) return null;
  const labels = { lyrics: showLyrics ? t('Show cover') : t('Lyrics'), output: outputLabel || t('Devices'), queue: t('View queue') };
  const handlers = { lyrics: onLyrics, output: onOutput, queue: onQueue };
  const selected = { lyrics: showLyrics, output: false, queue: queueOpen };
  return (
    <ScrollView horizontal scrollEnabled={geometry.scrollable} showsHorizontalScrollIndicator={false}
      bounces={false} style={{ width, height: geometry.height, flexGrow: 0 }}
      contentContainerStyle={{ width: geometry.contentWidth, height: geometry.height }}>
      <View style={{ width: geometry.contentWidth, height: geometry.height }}>
        {geometry.slots.map(({ action, left, size }) => action === 'lyrics' || action === 'queue' || action === 'output' ? (
          <View key={action} style={{ position: 'absolute', left, top: 0, opacity: selected[action] ? 1 : .8 }}>
            <MediaButton kind="toggle" label={labels[action]} size={size} active={active} selected={selected[action]}
              onPress={handlers[action]}>
              <Glyph name={action === 'output' ? 'output' : `${action === 'queue' ? 'queue' : 'lyrics'}-${selected[action] ? 'on' : 'off'}`}
                size={selected[action] ? geometry.selectedGlyphSize : geometry.glyphSize} />
            </MediaButton>
          </View>
        ) : (
          <View key={action} style={{ position: 'absolute', left, top: 0, width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            {renderShortcut?.(action, 'bar')}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

export interface AmllPlayerControlsProps extends AmllPlayerBottomActionsProps {
  viewportHeight: number;
  fontScale?: number;
  playing: boolean;
  buffering?: boolean;
  progress: ReactNode;
  volume?: ReactNode;
  volumeBelow?: boolean;
  compactLyrics?: boolean;
  onPrevious: () => void;
  onToggle: () => void;
  onNext: () => void;
  onLongPressPlay?: () => void;
  spokenButton?: SpokenStepButton;
  bindSkip?: (action: SkipDirection) => SkipHoldBindings;
  skipPreview?: ReactNode;
}

export function AmllPlayerControls(props: AmllPlayerControlsProps) {
  const { width, viewportWidth = width, viewportHeight, horizontal, fontScale = 1, active = true,
    playing, buffering = false, progress, volume,
    onPrevious, onToggle, onNext, onLongPressPlay, bindSkip, skipPreview } = props;
  const t = useT();
  const layout = amllPlayerControlLayout({ width, viewportWidth, viewportHeight, horizontal, fontScale,
    showVolume: !!volume, volumeBelow: props.volumeBelow, compactLyrics: props.compactLyrics,
    hasBar: props.buttonLayout?.bar.length !== 0 });
  const labels: Record<AmllTransportAction, string> = {
    previous: t('Previous'), toggle: playing ? t('Pause') : t('Play'), next: t('Next'),
  };
  const handlers = { previous: onPrevious, toggle: onToggle, next: onNext };
  const glyph = (action: AmllTransportAction) => {
    if (action === 'toggle') return buffering ? <ActivityIndicator color={WHITE} />
      : <Glyph name={playing ? 'pause' : 'play'} size={layout.playGlyphSize} />;
    return <Glyph name={action} size={layout.skipGlyphSize} />;
  };
  return (
    <View style={{ width, height: layout.height }}>
      <View style={{ position: 'absolute', left: horizontal ? 0 : width / 12, right: horizontal ? 0 : width / 12,
        top: 0, height: layout.progressHeight }}>{progress}</View>
      <ScrollView horizontal scrollEnabled={layout.scrollable} showsHorizontalScrollIndicator={false}
        bounces={false} style={{ position: 'absolute', left: 0, top: layout.transportTop,
          width, height: layout.transportHeight, flexGrow: 0 }}
        contentContainerStyle={{ width: layout.contentWidth, height: layout.transportHeight }}>
        <View style={{ width: layout.contentWidth, height: layout.transportHeight }}>
          {(['leading', 'trailing'] as const).map(edge => {
            const action = props.buttonLayout?.[edge];
            return action ? <View key={edge} style={{ position: 'absolute', left: layout.edges[edge], top: layout.edges.top }}>
              {props.renderShortcut?.(action, 'edge')}
            </View> : null;
          })}
          {layout.slots.map(({ action, left, top, size }) => {
            const step = action === 'toggle' ? undefined
              : props.spokenButton?.(action, Math.min(size, layout.skipGlyphSize * .75), WHITE);
            return <View key={action} style={{ position: 'absolute', left, top }}>
              <MediaButton label={step?.label ?? labels[action]} size={size} active={active}
                onPress={step?.onPress ?? handlers[action]}
                onLongPress={action === 'toggle' ? onLongPressPlay : undefined}
                skipHold={action === 'toggle' || !active ? undefined : bindSkip?.(action)}>
                {step?.glyph ?? glyph(action)}
              </MediaButton>
            </View>;
          })}
        </View>
      </ScrollView>
      {skipPreview ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: layout.transportTop }}>
        {skipPreview}
      </View> : null}
      {layout.auxiliaryHeight > 0 ? <View style={{ position: 'absolute', left: 0, top: layout.auxiliaryTop }}>
        <AmllPlayerBottomActions {...props} active={active} />
      </View> : null}
      {volume ? <View style={{ position: 'absolute', left: horizontal ? 0 : width / 12, right: horizontal ? 0 : width / 12,
        top: layout.volumeTop, height: layout.volumeHeight, overflow: 'hidden' }}>{volume}</View> : null}
    </View>
  );
}

export function AmllPlayerMoreButton({ onPress, viewportWidth, viewportHeight, label, active = true }: {
  onPress: MorePress; viewportWidth: number; viewportHeight: number; label?: string; active?: boolean;
}) {
  const t = useT();
  const size = amllMoreButtonSize(viewportWidth, viewportHeight);
  return <MediaButton kind="more" onPress={onPress} active={active} label={label || t('More options')}
    size={Math.max(44, size)} visualSize={size}>
    <Glyph name="more" size={size * .72} rotate={viewportHeight >= viewportWidth ? 90 : 0} />
  </MediaButton>;
}

/** The shared favorite transaction with a flat player-only star presentation. */
export function AmllPlayerFavoriteButton({ id, starred, active = true, playlistSong, flat = false }: {
  id: string; starred?: boolean; active?: boolean; playlistSong?: Song; flat?: boolean;
}) {
  const favorites = useFavoriteIds(active);
  return <View pointerEvents={active ? 'auto' : 'none'} accessibilityElementsHidden={!active}
    importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
    {!flat && <View pointerEvents="none" style={{ position: 'absolute', width: 28, height: 28, borderRadius: 14,
      backgroundColor: 'rgba(255,255,255,0.15)' }} />}
    <FavoriteButton id={id} starred={favorites ? favorites.has(id) : starred} glyph="star" size={22}
      playlistSong={active ? playlistSong : undefined}
      selectedColor={WHITE} unselectedColor={WHITE} resetKey={`amll:${id}`} hitSlop={0}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }} />
  </View>;
}

const styles = StyleSheet.create({
  glyphCenter: { alignItems: 'center', justifyContent: 'center' },
  buttonSurface: { alignItems: 'center', justifyContent: 'center' },
});
