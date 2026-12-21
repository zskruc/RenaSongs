import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Icon from '@/components/Icon';
import { toneOf } from '@/hooks/useDominantColor';

export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;
export type StoryBackground = 'color' | 'blur' | 'dark';

export interface StoryArt {
  title: string;
  artist?: string;
  cover?: string;
  color: string;
  lines: readonly string[];
  background: StoryBackground;
}

type ImageReady = (drawn: boolean) => void;

/** Preview and export share the same scale-independent story canvas. */
export function ShareCardArt({ art, width, onCover, onBackdrop, hasCover = true, hasBackdrop = true }: {
  art: StoryArt;
  width: number;
  onCover?: ImageReady;
  onBackdrop?: ImageReady;
  hasCover?: boolean;
  hasBackdrop?: boolean;
}) {
  const s = (pixels: number) => pixels * width / STORY_WIDTH;
  const quoting = art.lines.length > 0;
  const [coverFailed, setCoverFailed] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const gradient = art.background === 'dark'
    ? ['#232328', '#09090C'] as const
    : [toneOf(art.color, 0.33, 0.55), toneOf(art.color, 0.09, 0.45)] as const;
  const coverSize = s(quoting ? 164 : 824);
  const cover = (
    <View style={[styles.cover, { width: coverSize, height: coverSize, borderRadius: s(quoting ? 24 : 44) }]}>
      {art.cover && hasCover && !coverFailed ? (
        <Image source={{ uri: art.cover }} style={StyleSheet.absoluteFill} contentFit="cover"
          cachePolicy="memory-disk" transition={0} preferStatic autoplay={false}
          onDisplay={() => onCover?.(true)} onError={() => { setCoverFailed(true); onCover?.(false); }} />
      ) : <Icon name="musical-notes" size={coverSize / 3.4} color="#FFFFFF80" />}
    </View>
  );
  return (
    <View style={[styles.canvas, { width, height: s(STORY_HEIGHT) }]}>
      <LinearGradient colors={gradient} style={StyleSheet.absoluteFill} />
      {art.background === 'blur' && art.cover && hasBackdrop && !backdropFailed ? (
        <>
          <Image source={{ uri: art.cover }} style={[StyleSheet.absoluteFill, styles.backdrop]} contentFit="cover"
            cachePolicy="memory-disk" blurRadius={Math.max(3, s(64))} transition={0} preferStatic autoplay={false}
            onDisplay={() => onBackdrop?.(true)} onError={() => { setBackdropFailed(true); onBackdrop?.(false); }} />
          <LinearGradient colors={['#13131850', '#0B0B10D9']} style={StyleSheet.absoluteFill} />
        </>
      ) : null}
      <View style={[styles.body, { paddingHorizontal: s(128), paddingTop: s(100), paddingBottom: s(260) }]}>
        <View style={quoting ? [styles.songRow, { gap: s(34) }] : styles.songColumn}>
          {cover}
          <View style={quoting ? styles.rowText : { width: '100%', marginTop: s(64) }}>
            <Text allowFontScaling={false} numberOfLines={2}
              style={[styles.title, { fontSize: s(quoting ? 50 : 72), lineHeight: s(quoting ? 60 : 86) }]}>{art.title}</Text>
            {art.artist ? <Text allowFontScaling={false} numberOfLines={1}
              style={[styles.artist, { fontSize: s(40), lineHeight: s(54), marginTop: s(8) }]}>{art.artist}</Text> : null}
          </View>
        </View>
        {quoting ? <View style={{ marginTop: s(92), gap: s(26) }}>
          {art.lines.map((line, index) => <Text allowFontScaling={false} key={index} numberOfLines={4}
            style={[styles.title, { fontSize: s(54), lineHeight: s(66) }]}>{line}</Text>)}
        </View> : null}
      </View>
      <Text allowFontScaling={false} style={[styles.brand, { bottom: s(94), fontSize: s(32), letterSpacing: s(2.6) }]}>RenaSongs</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: { position: 'relative', overflow: 'hidden', backgroundColor: '#19191F' },
  body: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'center' },
  cover: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF16' },
  backdrop: { transform: [{ scale: 1.14 }] },
  songRow: { flexDirection: 'row', alignItems: 'center' },
  songColumn: { alignItems: 'center' },
  rowText: { flex: 1, minWidth: 0 },
  title: { color: '#FFFFFF', fontWeight: '800', includeFontPadding: false },
  artist: { color: '#FFFFFFBC', fontWeight: '500', includeFontPadding: false },
  brand: { position: 'absolute', left: 0, right: 0, color: '#FFFFFFBC', textAlign: 'center', fontWeight: '600' },
});
