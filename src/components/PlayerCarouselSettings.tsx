import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { PANELS, PlayerCarouselFace, TOOL_NAMES } from '@/components/PlayerCarouselFace';
import { SampleArt, usePreviewMusic } from '@/components/PlayerPreview';
import { SettingsGroup, SwitchList } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { CAROUSEL_TOOLS, placeCarouselPage, type SidePage, type CarouselPage, type CarouselTool } from '@/lib/playerCarousel';
import { useSettings } from '@/store/settings';
import { hydrateComments, useSongComments } from '@/store/songComments';
import { themed, useTheme } from '@/theme';

export function PlayerCarouselSettings() {
  const t = useT(), colors = useTheme();
  const config = useSettings(s => s.playerCarousel);
  const change = useSettings(s => s.setPlayerCarousel);
  useEffect(() => {
    if (config.enabled || config.pages.length < 2) void hydrateComments().catch(() => {});
  }, [config.enabled, config.pages.length]);
  const comments = useSongComments(s => s.servers.some(server => server.enabled));
  const [focus, setFocus] = useState<CarouselPage>('player');
  const { art, song, recent } = usePreviewMusic();
  const pages = config.pages;
  const page = pages.includes(focus) ? focus : 'player';
  const index = pages.indexOf(page);
  const name = (key: CarouselPage) => t(PANELS[key][0]);
  const action = (icon: keyof typeof Icon.glyphMap, label: string, press: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ disabled }}
      onPress={press} style={({ pressed }) => [styles.control, { opacity: disabled ? .24 : pressed ? .65 : 1 }]}>
      <Icon name={icon} size={20} color={colors.accent} />
    </Pressable>
  );
  const move = (key: SidePage, delta: -1 | 0 | 1) => {
    change({ ...config, pages: placeCarouselPage(pages, key, delta) });
    setFocus(delta ? key : 'player');
  };
  const available = (Object.keys(CAROUSEL_TOOLS) as SidePage[]).filter(key => !pages.includes(key) && (key !== 'comments' || comments));
  const tools: readonly CarouselTool[] = page === 'player' ? [] : CAROUSEL_TOOLS[page];
  return <SettingsGroup title={t('Player carousel')} description={t('Swipe across the cover in portrait music playback. Tap a panel below to preview or move it.')}>
    <SwitchList options={[{ label: t('Player carousel'), value: config.enabled, disabled: pages.length < 2,
      onChange: enabled => change({ ...config, enabled }) }]} />
    {config.enabled || pages.length < 2 ? <>
    <View style={styles.preview}>
      {action('chevron-back', t('Previous card'), () => setFocus(pages[index - 1]), index < 1)}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.card}>
        {page === 'player' ? <SampleArt uri={art} size={184} /> : <PlayerCarouselFace page={page} config={config} size={184}
          title={song?.title || t('Now playing')} artist={song?.artist} album={song?.album} next={recent[1]?.title} />}
      </View>
      {action('chevron-forward', t('Next card'), () => setFocus(pages[index + 1]), index >= pages.length - 1)}
    </View>
    <View style={styles.rail}>
      {pages.map(key => <Pressable key={key} accessibilityLabel={name(key)} accessibilityRole="button"
        accessibilityState={{ selected: page === key }} onPress={() => setFocus(key)}
        style={[styles.tab, page === key && { backgroundColor: colors.surfaceHighlight, borderColor: colors.accent }]}>
        <Icon name={PANELS[key][1]} size={18} color={page === key ? colors.accent : colors.textSecondary} />
      </Pressable>)}
    </View>
    <View style={styles.row}>
      <Text style={styles.label}>{name(page)}</Text>
      {page !== 'player' && <>
        {action('arrow-back', t('Move left'), () => move(page, -1), index === 0)}
        {action('arrow-forward', t('Move right'), () => move(page, 1), index === pages.length - 1)}
        {action('remove-circle-outline', t('Remove'), () => move(page, 0))}
      </>}
    </View>
    {tools.length > 1 && <SwitchList options={tools.map(key => {
      const value = !config.hidden.includes(key);
      return { label: t(TOOL_NAMES[key][0]), value,
        disabled: value && tools.filter(item => !config.hidden.includes(item)).length === 1,
        onChange: display => change({ ...config, hidden: display ? config.hidden.filter(k => k !== key) : [...config.hidden, key] }) };
    })} />}
    <SwitchList options={[{ label: t('Now playing strip'), value: config.strip, onChange: strip => change({ ...config, strip }) }]} />
    {available.map(key => <View key={key} style={styles.row}>
      <Text style={styles.label}>{name(key)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Add on left') + ' · ' + name(key)}
        style={styles.add} onPress={() => move(key, -1)}><Text style={styles.link}>{t('Add on left')}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Add on right') + ' · ' + name(key)}
        style={styles.add} onPress={() => move(key, 1)}><Text style={styles.link}>{t('Add on right')}</Text></Pressable>
    </View>)}
    </> : <View style={styles.rail} accessible accessibilityLabel={pages.map(name).join(' · ')}>
      {pages.map(key => <View key={key} style={styles.tab}>
        <Icon name={PANELS[key][1]} size={18} color={key === 'player' ? colors.accent : colors.textSecondary} />
      </View>)}
    </View>}
  </SettingsGroup>;
}

const styles = themed(c => ({
  preview: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingVertical: 10 },
  card: { width: 184, height: 184, borderRadius: 14, overflow: 'hidden', flexShrink: 1 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  label: { flex: 1, fontSize: 15, color: c.text, fontWeight: '500' },
  rail: { flexDirection: 'row', marginHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  tab: { flex: 1, maxWidth: 46, minHeight: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: 'transparent' },
  control: { minWidth: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  add: { paddingHorizontal: 6, minHeight: 44, justifyContent: 'center', flexShrink: 1 },
  link: { color: c.accent, fontSize: 14, fontWeight: '600' },
}));
