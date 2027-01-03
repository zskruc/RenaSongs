import { LinearGradient } from 'expo-linear-gradient';
import { ScrollView, Text, View } from 'react-native';

import Icon from '@/components/Icon';
import { LyricPreviewLines } from '@/components/LyricPreviewLines';
import { PLAYER_BUTTON_ICONS, SampleArt, usePreviewMusic } from '@/components/PlayerPreview';
import { toneOf, useCoverTint } from '@/hooks/useDominantColor';
import { useT } from '@/i18n';
import { lyricArtworkTint } from '@/lib/lyricArtworkTint';
import { PLAYER_MENU_ACTIONS, type PlayerMenuKind } from '@/lib/playerMenuActions';
import { useSettings } from '@/store/settings';
import { themed, useTheme } from '@/theme';

const passive = { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;

export function MiniPlayerPreview() {
  const t = useT(), theme = useTheme();
  const { song, art } = usePreviewMusic();
  const buttons = useSettings(s => s.miniPlayerButtons);
  const blur = useSettings(s => s.blurMiniPlayer);
  const icon = (name: keyof typeof Icon.glyphMap) => <Icon name={name} size={19} color={theme.text} />;
  return <View {...passive} style={styles.mini}>
    <LinearGradient colors={[theme.accent + '45', theme.surfaceHighlight, theme.accent + '26']}
      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.backdrop}>
      <View style={[styles.bar, { backgroundColor: theme.surface + (blur ? 'A8' : 'FF') }]}>
        <SampleArt small uri={art} />
        <View style={styles.details}>
          <Text style={styles.title} numberOfLines={1}>{song?.title || t('Sample track')}</Text>
          <Text style={styles.sub} numberOfLines={1}>{song?.artist || t('Sample artist')}</Text>
        </View>
        {buttons === 'previousNext' && icon('play-back')}
        {icon('play')}
        {buttons === 'favorite' && icon('heart-outline')}
        {(buttons === 'next' || buttons === 'previousNext') && icon('play-forward')}
      </View>
    </LinearGradient>
  </View>;
}

export function PlayerButtonsPreview() {
  const { accent } = useTheme();
  const buttons = useSettings(s => s.playerButtons);
  const spread = useSettings(s => s.playerButtonsLayout === 'spread');
  return <View {...passive} style={[styles.buttons, spread && styles.spread]}>
    {buttons.filter(button => button.enabled).map(({ key }) => (
      <Icon key={key} name={PLAYER_BUTTON_ICONS[key]} size={21} color={accent} />
    ))}
  </View>;
}

export function LyricsCardPreview() {
  const t = useT(), theme = useTheme();
  const tinted = useSettings(s => s.lyricsCardBackground === 'color');
  const { art } = usePreviewMusic();
  const palette = useCoverTint(art);
  const source = palette.known ? palette.color : '#735A94';
  const dark = tinted || theme.text === '#FFFFFF';
  const ink = tinted ? '#FFFFFF' : theme.text;
  return <View {...passive} style={[styles.card, { backgroundColor: tinted ? toneOf(source, .31, .55) : theme.surfaceHighlight }]}>
    <View style={styles.heading}>
      <Text style={[styles.title, { color: ink }]}>{t('Lyrics')}</Text>
      <Icon name="expand-outline" size={16} color={ink} />
    </View>
    <LyricPreviewLines card ink={ink} artworkTint={lyricArtworkTint(source, dark)} />
  </View>;
}

export function PlayerMenuPreview({ kind, hidden }: { kind: PlayerMenuKind; hidden: readonly string[] }) {
  const t = useT(), theme = useTheme();
  const shown = Object.entries(PLAYER_MENU_ACTIONS[kind]).filter(([key]) => !hidden.includes(key));
  return <View style={styles.menu}>
    <View style={styles.heading}>
      <Text style={styles.title}>{t('More options')}</Text>
      <Text style={styles.sub}>{t('{n} items', { n: shown.length })}</Text>
    </View>
    {!!shown.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions}>
      {shown.map(([key, label]) => <View key={key} style={styles.action}>
        <Icon name="checkmark" size={14} color={theme.accent} />
        <Text style={styles.title}>{t(label)}</Text>
      </View>)}
    </ScrollView>}
  </View>;
}

const styles = themed(c => ({
  mini: { margin: 12, borderRadius: 18, overflow: 'hidden' },
  backdrop: { padding: 12 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 13,
    borderRadius: 30, borderWidth: 1, borderColor: c.text + '0E' },
  details: { flex: 1, minWidth: 0, gap: 1 },
  title: { fontSize: 14, fontWeight: '600', color: c.text },
  sub: { fontSize: 12, color: c.textSecondary },
  buttons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 24,
    paddingHorizontal: 22, paddingVertical: 15, marginHorizontal: 16, marginBottom: 10, backgroundColor: c.surface, borderRadius: 18 },
  spread: { justifyContent: 'space-between', gap: 0 },
  card: { marginHorizontal: 14, marginVertical: 12, padding: 14, gap: 10, borderRadius: 18, overflow: 'hidden' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  menu: { marginHorizontal: 16, padding: 12, marginBottom: 12, borderRadius: 18, gap: 10, backgroundColor: c.surface },
  actions: { gap: 8 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 12,
    borderRadius: 20, backgroundColor: c.surfaceHighlight },
}));
