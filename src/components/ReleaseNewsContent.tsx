import { Image } from 'expo-image';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { GlassPressable } from '@/components/glass';
import { useT } from '@/i18n';
import type { Release } from '@/lib/appUpdate';
import { PROJECT_NAME } from '@/lib/project';
import { ownReleaseMediaUrl, readableReleaseBody } from '@/lib/releaseNews';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

/** Shared content for the existing update glass card and the About page.
 * Screenshots are optional own-repository release images, never upstream art. */
export function ReleaseNewsContent({ release, installed = false, emptyMessage }: { release: Release; installed?: boolean; emptyMessage?: string }) {
  const t = useT(); useTheme();
  const highlights = release.highlights?.filter((card) => !!ownReleaseMediaUrl(card.imageUrl));
  return <View style={styles.content}>
    <Text style={styles.version}>{PROJECT_NAME} {release.version}</Text>
    {installed ? <Text style={styles.subtitle}>{t('Installed version')}</Text> : null}
    {highlights?.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
      {highlights.map((card) => <View key={card.imageUrl} style={styles.highlight}>
        <Image source={{ uri: card.imageUrl }} style={styles.image} contentFit="contain" transition={0} />
        {card.title ? <Text style={styles.highlightTitle}>{card.title}</Text> : null}
      </View>)}
    </ScrollView> : null}
    {release.body ? <Text selectable style={styles.body}>{readableReleaseBody(release.body)}</Text>
      : release.notes ? (['added', 'changed', 'fixed'] as const).map((kind) => release.notes![kind].length ? <View key={kind} style={styles.section}>
        <Text style={styles.heading}>{t(kind === 'added' ? 'New features' : kind === 'changed' ? 'Changes' : 'Fixes')}</Text>
        {release.notes![kind].map((line, index) => <Text selectable key={index} style={styles.body}>• {line}</Text>)}
      </View> : null) : <Text style={styles.subtitle}>{emptyMessage ?? t('Release notes are not published for this version yet.')}</Text>}
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(release.pageUrl)} style={styles.link}>
      <Text style={styles.linkText}>{t('View release on GitHub')}</Text>
    </Pressable>
  </View>;
}

export function ReleaseUpdateAction({ progress, downloading, start, cancel }: {
  progress: number; downloading: boolean; start(): void; cancel(): void;
}) {
  const t = useT(), theme = useTheme();
  const percent = Math.max(0, Math.min(100, Math.round(progress * 100)));
  return <View style={styles.actions}>
    {downloading ? <View style={styles.progress} accessibilityRole="progressbar" accessibilityLabel={t('Downloading update')}
      accessibilityValue={{ min: 0, max: 100, now: percent }}>
      <View style={[styles.progressFill, { width: `${percent}%`, backgroundColor: theme.accent }]} />
      <Text style={styles.progressText}>{t('Downloading update')} · {percent}%</Text>
    </View> : <GlassPressable variant="subtle" accessibilityRole="button" onPress={start} style={styles.update}>
      <Text style={[styles.updateText, { color: theme.accent }]}>{t('Update')}</Text>
    </GlassPressable>}
    <GlassPressable variant="subtle" accessibilityRole="button" onPress={cancel} style={styles.cancel}>
      <Text style={styles.subtitle}>{t(downloading ? 'Cancel' : 'Close')}</Text>
    </GlassPressable>
  </View>;
}

const styles = themed((colors) => ({
  content: { gap: spacing.md }, version: { color: colors.text, fontSize: fontSize.lg, fontWeight: '600', lineHeight: 28 },
  subtitle: { color: colors.textSecondary, fontSize: fontSize.sm, lineHeight: 21 },
  body: { color: colors.text, fontSize: fontSize.sm, lineHeight: 23 },
  section: { gap: spacing.sm }, heading: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  cards: { gap: spacing.md }, highlight: { width: 228, padding: spacing.sm, borderRadius: radius.lg, backgroundColor: colors.surfaceHighlight, gap: spacing.sm },
  image: { width: 212, height: 300, borderRadius: radius.md }, highlightTitle: { color: colors.text, fontSize: fontSize.sm, fontWeight: '500', lineHeight: 21 },
  link: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' }, linkText: { color: colors.accent, fontSize: fontSize.sm, fontWeight: '500' },
  actions: { paddingTop: spacing.md, gap: spacing.sm }, update: { minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: radius.lg, backgroundColor: colors.surfaceHighlight },
  updateText: { fontSize: fontSize.md, fontWeight: '600' }, cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  progress: { height: 48, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.surfaceHighlight, alignItems: 'center', justifyContent: 'center' },
  progressFill: { position: 'absolute', left: 0, top: 0, bottom: 0, opacity: 0.24 }, progressText: { color: colors.text, fontSize: fontSize.sm, fontWeight: '500' },
}));
