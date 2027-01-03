import { useMetadataArtwork } from '@/lib/metadata/hooks';
/**
 * Artist card for grids and carousels: round photo with the name below,
 * centered. The twin of `AlbumCard`, which already existed; artists were
 * previously drawn by hand on each screen.
 */
import { DetailLink } from '@/components/DetailLink';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COVER, coverArtUrl, type Artist } from '@/api/data';
import { useAppleMusicStyle } from '@/hooks/useAppleMusicStyle';
import { useDisplayArtist } from '@/hooks/useLocalMetadata';
import { appleMusicStyles } from '@/theme/appleMusic';
import { fontSize, lineHeight, radius, spacing, themed, useTheme } from '@/theme';
import { bump } from '@/lib/perfLog';
import { Cover } from './Cover';

interface Props {
  artist: Artist;
  width?: number;
  portrait?: boolean;
  albumCovers?: readonly string[];
  subtitle?: string;
}

export const ArtistCard = memo(function ArtistCard({ artist, width = 150, portrait = false, albumCovers, subtitle }: Props) {
  const displayed = useDisplayArtist(artist);
  const selectedArtwork = useMetadataArtwork('artist', artist.id, coverArtUrl(artist.coverArt ?? (artist.id || undefined), COVER.card));
  bump('render · ArtistCard');
  // Memoised, so it has to ask for a repaint on a theme change itself.
  useTheme();
  const appleMusic = useAppleMusicStyle();
  const albumSize = Math.round(width * 0.26);
  const content = <>
    {portrait ? <View style={[styles.portrait, { width, height: Math.round(width * 1.18) }]}>
      <Cover uri={selectedArtwork} size={width} square style={{ height: Math.round(width * 1.18) }} />
      {albumCovers?.length ? <View pointerEvents="none" style={styles.albumStack}>
        {albumCovers.slice(0, 3).map((id, index) => <View key={id} style={[styles.albumFrame,
          { marginLeft: index ? -Math.round(albumSize * 0.3) : 0, transform: [{ rotate: `${index === 0 ? -8 : index === 2 ? 8 : 0}deg` }] }]}>
          <Cover uri={coverArtUrl(id, COVER.thumb)} size={albumSize} style={styles.albumCover} />
        </View>)}
      </View> : null}
    </View> : <Cover uri={selectedArtwork} size={width} rounded />}
    <Text style={[styles.name, appleMusic && appleMusicStyles.cardTitle]} numberOfLines={appleMusic ? 2 : 1}>{displayed.name}</Text>
    {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
  </>;

  if (!artist.id) return <View style={[styles.container, { width }]}>{content}</View>;
  return (
    <DetailLink kind="artist" id={artist.id} asChild>
      {/* expo-router merges the Link style into this child; it must be a
          single object, not an array, so we flatten it. */}
      <Pressable style={StyleSheet.flatten([styles.container, { width }])}>
        {content}
      </Pressable>
    </DetailLink>
  );
});

const styles = themed((colors) => ({
  container: { gap: spacing.xs, alignItems: 'center' },
  portrait: { overflow: 'hidden', borderRadius: radius.lg, backgroundColor: colors.surface },
  albumStack: { flexDirection: 'row', position: 'absolute', right: 7, bottom: 8, alignItems: 'center' },
  albumFrame: { padding: 1, borderRadius: 5, backgroundColor: colors.background },
  albumCover: { borderRadius: 4 },
  name: {
    color: colors.text,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.sm,
    fontWeight: '500',
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  subtitle: { color: colors.textSecondary, fontSize: fontSize.xs, textAlign: 'center' },
}));
