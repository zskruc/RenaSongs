import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { CAROUSEL_TOOLS, type CarouselTool, type SidePage, type PlayerCarouselConfig } from '@/lib/playerCarousel';

export const PANELS = {
  sound: ['Sound', 'options-outline'], explore: ['Explore', 'compass-outline'],
  upNext: ['Up next', 'list-outline'], stage: ['Stage', 'sparkles-outline'],
  lyrics: ['Lyrics', 'mic-outline'], comments: ['Comments', 'chatbubbles-outline'],
  player: ['Player', 'play-circle-outline'],
} as const;
export const TOOL_NAMES = {
  album: ['Go to album', 'disc-outline'], artist: ['Go to artist', 'person-outline'],
  equalizer: ['Equalizer', 'options-outline'], speed: ['Playback speed', 'speedometer-outline'],
  output: ['Devices', 'laptop-outline'], queue: ['View queue', 'list-outline'],
  shuffle: ['Shuffle', 'shuffle'], repeat: ['Repeat', 'repeat'],
  artwork: ['Full-screen artwork', 'expand-outline'], spectrum: ['Live audio spectrum', 'pulse-outline'],
  lyrics: ['Lyrics', 'mic-outline'], comments: ['View comments', 'chatbubbles-outline'],
} as const;

/** Same face in the settings sample and the live player. Preview is inert. */
export function PlayerCarouselFace({ page, config, size, title, album, artist, next, onTool, unavailable, selected, onHome }: {
  page: SidePage; config: PlayerCarouselConfig; size: number; title: string; album?: string; artist?: string; next?: string;
  onTool?: (key: CarouselTool) => void; unavailable?: Partial<Record<CarouselTool, boolean>>;
  selected?: Partial<Record<CarouselTool, boolean>>; onHome?: () => void;
}) {
  const t = useT();
  const compact = size < 248;
  const actions: readonly CarouselTool[] = CAROUSEL_TOOLS[page];
  const label = (action: CarouselTool) =>
    (action === 'album' && album) || (action === 'artist' && artist) || t(TOOL_NAMES[action][0]);
  return <View style={[styles.base, { padding: compact ? 9 : 16, gap: compact ? 5 : 9 }]}>
    <View style={styles.header}>
      <Icon name={PANELS[page][1]} color="#FFFFFF" size={compact ? 15 : 20} />
      <Text style={[styles.title, { fontSize: compact ? 15 : 21 }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{t(PANELS[page][0])}</Text>
      <Pressable onPress={onHome} disabled={!onHome} accessibilityRole="button" accessibilityLabel={t('Show cover')} hitSlop={6} style={styles.home}>
        <Icon name="disc-outline" color="#FFFFFF" size={compact ? 17 : 21} />
      </Pressable>
    </View>
    <View style={{ flex: 1, justifyContent: 'center', gap: compact ? 5 : 8 }}>
      {actions.map(key => config.hidden.includes(key) ? null : <Pressable key={key} accessibilityRole="button"
        accessibilityLabel={t(TOOL_NAMES[key][0])} accessibilityState={{ selected: selected?.[key] }}
        onPress={() => onTool?.(key)} disabled={!onTool || unavailable?.[key]}
        style={({ pressed }) => [styles.tool, { maxHeight: compact ? 44 : 59, opacity: unavailable?.[key] ? .5 : pressed ? .72 : 1 },
          selected?.[key] && { backgroundColor: '#FFFFFF38' }]}>
        <Icon name={TOOL_NAMES[key][1]} color="white" size={compact ? 14 : 19} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.label, { fontSize: compact ? 12 : 16 }]}>{label(key)}</Text>
          {key === 'queue' && next && !compact ? <Text style={styles.sub} numberOfLines={1}>{next}</Text> : null}
        </View>
        <Icon name={selected?.[key] ? 'checkmark' : 'chevron-forward'} color="#FFFFFFCC" size={compact ? 13 : 15} />
      </Pressable>)}
    </View>
    {config.strip && <Pressable onPress={onHome} disabled={!onHome} accessibilityLabel={t('Show cover')} accessibilityRole="button" style={styles.strip}>
      <Icon name="musical-note" size={13} color="#FFFFFFCC" />
      <Text style={styles.sub} numberOfLines={1}>{title}</Text>
    </Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  base: { flex: 1, backgroundColor: '#171721CA', borderRadius: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 28 },
  home: { padding: 5 },
  title: { flex: 1, color: 'white', fontWeight: '700' },
  tool: { flex: 1, alignItems: 'center', flexDirection: 'row', borderRadius: 13, backgroundColor: '#FFFFFF17', paddingHorizontal: 10, gap: 7 },
  label: { color: '#FFFFFF', fontWeight: '600' },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 22 },
  sub: { color: '#FFFFFFCC', fontSize: 12, flexShrink: 1 },
});
