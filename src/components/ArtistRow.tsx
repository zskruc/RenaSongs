/**
 * Artist row for lists: small round photo, name, and album count. The
 * list-mode sibling of `ArtistCard`; until now it only existed loose inside
 * the Library.
 */
import { DetailLink } from '@/components/DetailLink';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { COVER, coverArtUrl, type Artist } from '@/api/data';
import { usePressFeedback } from '@/hooks/usePressFeedback';
import { useAppleMusicStyle } from '@/hooks/useAppleMusicStyle';
import { appleMusicStyles } from '@/theme/appleMusic';
import { albumsLabel } from '@/i18n';
import { useSettings } from '@/store/settings';
import { fontSize, spacing, themed } from '@/theme';
import { bump } from '@/lib/perfLog';
import { Cover } from './Cover';
import { openArtistMenu } from './ArtistMenuSheet';
import { haptic } from '@/lib/haptics';

export function ArtistRow({ artist }: { artist: Artist }) {
  bump('render · ArtistRow');
  const lang = useSettings((s) => s.language);
  const press = usePressFeedback();
  const appleMusic = useAppleMusicStyle();
  const spacious = useSettings((s) => s.listDensity === 'spacious');
  // The fade sits outside the Link: its child is handed to a `Slot`, which
  // refuses an array of styles, and an animated one cannot be flattened into
  // the single object it wants.
  return (
    <Animated.View style={press.style}>
      <DetailLink kind="artist" id={artist.id} asChild>
        <Pressable
          style={StyleSheet.flatten([styles.row, appleMusic && appleMusicStyles.mediaRow, spacious && styles.spacious])}
          onPressIn={press.onPressIn}
          onPressOut={press.onPressOut}
          onLongPress={() => { haptic('light'); openArtistMenu(artist); }}
        >
          <Cover uri={coverArtUrl(artist.coverArt ?? artist.id, COVER.thumb)} size={spacious ? 64 : 56} rounded />
          <View style={[styles.info, appleMusic && appleMusicStyles.rowInfo]}>
            <Text style={[styles.name, appleMusic && appleMusicStyles.rowTitle]} numberOfLines={1}>
              {artist.name}
            </Text>
            <Text style={[styles.sub, appleMusic && appleMusicStyles.rowSubtitle]}>{albumsLabel(artist.albumCount ?? 0, lang)}</Text>
          </View>
        </Pressable>
      </DetailLink>
    </Animated.View>
  );
}

const styles = themed((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  spacious: { paddingVertical: 11 },
  info: { flex: 1 },
  name: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  sub: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 2 },
}));
