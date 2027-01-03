/** Rich empty state: icon, title, subtitle, and optional action. */
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useArtistPagePalette } from '@/components/volta/ArtistPagePalette';
import { Text, View } from 'react-native';

import { colors, fontSize, radius, spacing, themed, tracking } from '@/theme';

interface Props {
  icon: keyof typeof Icon.glyphMap;
  title: string;
  subtitle?: string;
  ink?: { primary: string; secondary: string; subtle: string };
  action?: { label: string; onPress: () => void };
}

export function EmptyState({ icon, title, subtitle, action, ink }: Props) {
  const page = useArtistPagePalette();
  const palette = ink ? { text: ink.primary, textSecondary: ink.secondary } : page;
  return (
    <View style={styles.container}>
      <View style={[styles.iconWrap, ink && { backgroundColor: ink.subtle }]}>
        <Icon name={icon} size={40} color={palette?.textSecondary ?? colors.textSecondary} />
      </View>
      <Text style={[styles.title, palette && { color: palette.text }]}>{title}</Text>
      {subtitle ? <Text style={[styles.subtitle, palette && { color: palette.textSecondary }]}>{subtitle}</Text> : null}
      {action ? (
        <GlassPressable variant="prominent" tint={colors.accent} style={[styles.button, { backgroundColor: colors.accent }]} onPress={action.onPress}>
          <Text style={styles.buttonText}>{action.label}</Text>
        </GlassPressable>
      ) : null}
    </View>
  );
}

const styles = themed((colors) => ({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl,
    marginTop: spacing.xl,
  },
  iconWrap: {
    width: 88,
    height: 88,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHighlight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: fontSize.lg,
    letterSpacing: tracking.heading,
    fontWeight: '500',
    textAlign: 'center',
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
  button: {
    marginTop: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  buttonText: { color: colors.onAccent, fontSize: fontSize.sm, fontWeight: '600' },
}));
