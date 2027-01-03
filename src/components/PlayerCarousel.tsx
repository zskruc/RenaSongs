import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { Song } from '@/api/data';
import { PlayerCarouselFace } from '@/components/PlayerCarouselFace';
import { carouselDestination, type PlayerCarouselConfig, type CarouselTool } from '@/lib/playerCarousel';
import { pushOnce } from '@/lib/pushOnce';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { canShowComments, openComments } from '@/store/songComments';

/** Only the artwork receives the horizontal gesture. The parent keeps its
 * vertical dismissal and the original cover keeps its identity through lyrics. */
export function PlayerCarousel({ config, active, size, song, children, artist, title, album, onLyrics, onArtist, onAlbum, onOutput, onSpeed }: {
  config: PlayerCarouselConfig; active: boolean; size: number; song: Song; children: ReactNode;
  artist: string; title: string; album?: string; onLyrics: () => void; onArtist?: () => void; onAlbum?: () => void;
  onOutput: () => void; onSpeed?: () => void;
}) {
  const canComment = canShowComments(song);
  const pages = useMemo(() => config.pages.filter(page => page !== 'comments' || canComment), [config.pages, canComment]);
  const home = pages.indexOf('player');
  const count = pages.length;
  // A late gesture completion belongs only to its original song and viewport.
  const session = useMemo(() => ({ active, size, pages, song: song.id }), [active, pages, size, song.id]);
  const [selection, setSelection] = useState({ session, index: home });
  const setIndex = useCallback((index: number) => setSelection({ session, index }), [session]);
  const index = session === selection.session ? selection.index : home;
  const position = useSharedValue(home);
  const landing = useSharedValue(home);
  const lastComment = useRef(0);
  const next = usePlayerStore(s => s.queue[s.index + 1]?.title);
  const shuffle = usePlayerStore(s => s.shuffle);
  const repeat = usePlayerStore(s => s.repeat);
  const full = useSettings(s => s.fullScreenArtwork);
  const spectrum = useSettings(s => s.playerSpectrum);
  const vinyl = useSettings(s => s.playerArtworkStyle !== 'cover');

  useLayoutEffect(() => {
    landing.set(home);
    position.set(home);
  }, [session, home, landing, position]);

  const go = useCallback((target: number) => {
    if (!active || target < 0 || target >= count) return;
    position.set(Math.abs(target - landing.get()) > 1 ? target : withTiming(target, { duration: 205 }));
    landing.set(target);
    setIndex(target);
  }, [active, count, landing, position, setIndex]);

  const swipe = useMemo(() => Gesture.Pan()
    .enabled(active && count > 1).maxPointers(1)
    .activeOffsetX([-14, 14]).failOffsetY([-7, 7])
    .onUpdate(e => {
      const p = landing.get() - e.translationX / size;
      position.set(Math.max(0, Math.min(count - 1, p)));
    })
    .onEnd(e => {
      const target = carouselDestination(landing.get(), count, e.translationX, e.velocityX, size);
      landing.set(target);
      position.set(withTiming(target, { duration: 190 }));
      scheduleOnRN(setIndex, target);
    })
    .onFinalize((_, success) => {
      if (!success && position.get() !== landing.get()) position.set(withTiming(landing.get(), { duration: 140 }));
    }), [active, count, landing, position, setIndex, size]);
  const motion = useAnimatedStyle(() => ({ transform: [{ translateX: (home - position.get()) * size }] }));

  const run = (tool: CarouselTool) => {
    const player = usePlayerStore.getState();
    if (!active || currentSong(player) !== song) return;
    switch (tool) {
      case 'lyrics': return onLyrics();
      case 'album': return onAlbum?.();
      case 'artist': return onArtist?.();
      case 'speed': return onSpeed?.();
      case 'output': return onOutput();
      case 'equalizer': return pushOnce('/settings/equalizer');
      case 'queue': return pushOnce('/queue');
      case 'shuffle': return player.toggleShuffle();
      case 'repeat': return player.cycleRepeat();
      case 'artwork': useSettings.getState().setFullScreenArtwork(!full); return go(home);
      case 'spectrum': if (!vinyl) useSettings.getState().setPlayerSpectrum(!spectrum); return go(home);
      case 'comments': {
        const now = Date.now();
        if (!canComment || now - lastComment.current < 600) return;
        lastComment.current = now;
        return pushOnce('/song-comments?session=' + openComments(song, true));
      }
    }
  };
  const visible = active && index < count ? index : home;
  return <GestureDetector gesture={swipe}>
    <View style={{ flex: 1 }} collapsable={false}>
      <Animated.View style={[{ position: 'absolute', left: -home * size, top: 0, width: count * size, height: size }, active && motion]}>
        {pages.map((page, i) => {
          if (page !== 'player' && (!active || Math.abs(i - visible) > 1)) return null;
          const hidden = i !== visible;
          return <View key={page} pointerEvents={hidden ? 'none' : 'auto'} accessibilityElementsHidden={hidden}
            importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
            style={{ position: 'absolute', left: i * size, top: 0, width: size, height: size }}>
            {page === 'player' ? children :
              <PlayerCarouselFace config={config} page={page} size={size} title={title} artist={artist} album={album}
                next={next} onTool={run} onHome={() => go(home)}
                unavailable={{ speed: !onSpeed, album: !onAlbum, artist: !onArtist, spectrum: vinyl }}
                selected={{ shuffle, repeat: repeat !== 'off', artwork: full, spectrum: !vinyl && spectrum }} />}
          </View>;
        })}
      </Animated.View>
    </View>
  </GestureDetector>;
}
