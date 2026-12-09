import { Link } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { COVER, songCoverUrl } from '@/api/data';
import { Cover } from '@/components/Cover';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { ArtistRadioSeed } from '@/lib/artistRadio';
import { recommendationProfileScope } from '@/store/shufflePreferences';
import { themed, useTheme } from '@/theme';

export function ArtistRadioCard({ seed, width }: { seed: ArtistRadioSeed; width?: number }) {
  const t = useT(), theme = useTheme();
  const compact = width === undefined, size = width ?? 48;
  return <Link asChild href={{ pathname: '/artist-radio', params: {
    profile: recommendationProfileScope(), artist: seed.name, artistId: seed.artistId, seedId: seed.song.id,
  } }}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Radio for {artist}', { artist: seed.name })}
      style={[styles.card, compact && styles.row, width !== undefined && { width }]}>
      <View>
        <Cover uri={songCoverUrl(seed.song, COVER.card)} size={size} placeholderIcon="radio-outline" />
        {compact ? null : <View style={styles.badge} pointerEvents="none">
          <Icon name="radio-outline" size={19} color="#FFFFFF" />
        </View>}
      </View>
      <Text style={[styles.title, compact && styles.rowTitle]} numberOfLines={1}>{seed.name}</Text>
      {compact ? <Icon name="chevron-forward" size={16} color={theme.textSecondary} /> : null}
    </Pressable>
  </Link>;
}

const styles = themed((c) => ({
  card: { gap: 7 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 5 },
  title: { color: c.text, fontSize: 14, fontWeight: '600' },
  rowTitle: { flex: 1 },
  badge: { position: 'absolute', right: 7, bottom: 7, backgroundColor: '#121218CC',
    width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
}));
