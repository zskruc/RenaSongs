/** Discreet tappable label; the details use the identical playback source rule. */
import { Pressable, Text, View, type ColorValue } from 'react-native';
import type { Song } from '@/api/subsonic';
import Icon from '@/components/Icon';
import { usePlaybackQuality } from '@/hooks/usePlaybackQuality';
import { useT } from '@/i18n';
import type { AudioQualityTier } from '@/lib/audioQuality';
import { useSettings } from '@/store/settings';
import { fontSize, spacing, themed, useThemeMode } from '@/theme';

const TIER_ICONS = {
  standard: 'musical-note-outline',
  lossless: 'pulse-outline',
  hiRes: 'diamond-outline',
} as const;
const TIER_COLORS = {
  light: { standard: '#4B5B70', lossless: '#056641', hiRes: '#6940A3' },
  dark: { standard: '#D2DFF0', lossless: '#86E1BA', hiRes: '#DFC9FF' },
};

export function AudioQualityBadgeFace({ label, tier, color, compact, dark }: {
  label: string | null; tier: AudioQualityTier; color?: ColorValue; compact?: boolean; dark?: boolean;
}) {
  const presentation = useSettings((s) => s.audioQualityBadgeStyle);
  const colorByTier = useSettings((s) => s.audioQualityBadgeColors);
  const mode = useThemeMode();
  const shade = (dark ?? (mode !== 'light')) ? 'dark' : 'light';
  const tint = colorByTier && label ? TIER_COLORS[shade][tier] : color;
  return (
    <View style={styles.face}>
      {label && presentation !== 'text' ? <Icon name={TIER_ICONS[tier]} size={15} color={tint ?? styles.badge.color} /> : null}
      {label && presentation === 'icon' ? null : <Text numberOfLines={compact ? 1 : undefined}
        ellipsizeMode="tail" style={[styles.badge, compact && styles.compact, tint ? { color: tint } : null]}>{label || '\u00A0'}</Text>}
    </View>
  );
}

export function AudioQualityBadge({ song, onPress, color, compact = false, dark }: {
  song: Song; onPress?: () => void; color?: ColorValue; compact?: boolean; dark?: boolean;
}) {
  const { label, tier } = usePlaybackQuality(song);
  const t = useT();
  const text = <AudioQualityBadgeFace label={label} tier={tier} color={color} compact={compact} dark={dark} />;
  return onPress && label ? (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${t('Audio quality')}, ${label}`}
      style={({ pressed }) => [{ alignSelf: compact ? 'center' : 'flex-start', maxWidth: compact ? '100%' : undefined,
        opacity: pressed ? 0.6 : 1 }]}>{text}</Pressable>
  ) : text;
}

export function AudioQualityBadgePreview() {
  const t = useT();
  return <View accessible accessibilityLabel={t('Quality badge preview')} style={styles.preview}>
    <AudioQualityBadgeFace label="MP3 · 256 kbps" tier="standard" />
    <AudioQualityBadgeFace label="FLAC · 16-bit / 44.1 kHz" tier="lossless" />
    <AudioQualityBadgeFace label="FLAC · 24-bit / 96 kHz" tier="hiRes" />
  </View>;
}

const styles = themed((colors) => ({
  face: { flexDirection: 'row', gap: 4, alignItems: 'center', maxWidth: '100%' },
  badge: { color: colors.textSecondary, fontSize: fontSize.xs, fontWeight: '500', flexShrink: 1 },
  compact: { textAlign: 'center' },
  preview: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, padding: spacing.md },
}));
