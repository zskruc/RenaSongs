import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { coverArtUrl, COVER } from '@/api/data';
import { Cover } from '@/components/Cover';
import { DetailLink } from '@/components/DetailLink';
import { useT } from '@/i18n';
import type { HomeArtistRank } from '@/lib/listeningDb';
import { useMetadataArtwork } from '@/lib/metadata/hooks';
import { fontSize, spacing, themed } from '@/theme';

export const HomeArtistRankRow = memo(function HomeArtistRankRow({ item, index }: { item: HomeArtistRank; index?: number }) {
  const t = useT();
  const art = useMetadataArtwork('artist', item.id, coverArtUrl(item.id ?? item.albumCovers[0], COVER.thumb));
  const contents = <>
    {index !== undefined ? <Text style={styles.rank}>{index + 1}</Text> : null}
    <Cover uri={art} size={48} rounded />
    <View style={styles.label}>
      <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
      <Text style={styles.plays}>{t('{n} plays', { n: item.plays })}</Text>
    </View>
  </>;
  return item.id ? <DetailLink kind="artist" id={item.id} asChild>
    <Pressable style={styles.row} accessibilityRole="button">{contents}</Pressable>
  </DetailLink> : <View style={styles.row}>{contents}</View>;
});

const styles = themed((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 65 },
  rank: { minWidth: 29, color: colors.textSecondary, textAlign: 'center', fontVariant: ['tabular-nums'] },
  label: { flex: 1, gap: 3 },
  name: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  plays: { color: colors.textSecondary, fontSize: fontSize.xs },
}));
