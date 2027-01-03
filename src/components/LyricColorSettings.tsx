import { useState } from 'react';
import { I18nManager, Pressable, StyleSheet, Text, View } from 'react-native';
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';

import { ColorPickerDialog } from '@/components/ColorPickerDialog';
import Icon from '@/components/Icon';
import { SettingAnchor } from '@/components/SettingAnchor';
import { SettingsGroup, settingsStyles } from '@/components/SettingsUI';
import { useLyricArtworkTint } from '@/hooks/useLyricArtworkTint';
import { useT } from '@/i18n';
import type { LyricAppearance } from '@/lib/lyricAppearance';
import { lyricPreviewTint } from '@/lib/lyricArtworkTint';
import { useSettings } from '@/store/settings';
import { spacing, useTheme, useThemeMode } from '@/theme';

type ColorKey = 'color' | 'gradientStart' | 'gradientEnd';
const OPTIONS: { mode: LyricAppearance['colorMode']; label: string; colors?: ColorKey[] }[] = [
  { mode: 'default', label: 'Default' },
  { mode: 'artwork', label: 'From artwork' },
  { mode: 'custom', label: 'Custom', colors: ['color'] },
  { mode: 'gradient', label: 'Gradient', colors: ['gradientStart', 'gradientEnd'] },
];
const PICKERS = {
  color: { label: 'Custom color', id: 'playerLyricsCustomColorPicker' },
  gradientStart: { label: 'Gradient start color', id: 'playerLyricsGradientStartColorPicker' },
  gradientEnd: { label: 'Gradient end color', id: 'playerLyricsGradientEndColorPicker' },
};

function GradientLabel({ label, start, end }: { label: string; start: string; end: string }) {
  const text = <Text style={[settingsStyles.rowLabel, styles.label, styles.mask]}>{label}</Text>;
  return <MaskedView style={styles.flexible} maskElement={text} pointerEvents="none">
    {/* Let the text measure the gradient, including accessibility font scaling and wrapping. */}
    <LinearGradient colors={[start, end]} start={{ x: I18nManager.isRTL ? 1 : 0, y: 0.5 }} end={{ x: I18nManager.isRTL ? 0 : 1, y: 0.5 }}>
      <Text style={[settingsStyles.rowLabel, styles.label, styles.measure]}>{label}</Text>
    </LinearGradient>
  </MaskedView>;
}

function Swatch({ field, value, onPress }: { field: ColorKey; value: string; onPress: () => void }) {
  const t = useT();
  return <Pressable accessibilityRole="button" accessibilityLabel={t(PICKERS[field].label)} accessibilityValue={{ text: value }}
    testID={PICKERS[field].id} style={({ pressed }) => [styles.hit, pressed && styles.pressed]} onPress={onPress}>
    <View pointerEvents="none" style={styles.ring}>
      <LinearGradient colors={['#FF375F', '#AF52DE', '#0A84FF', '#64D2FF']} style={styles.half} />
      <LinearGradient colors={['#FF375F', '#FF9F0A', '#FFD60A', '#30D158', '#64D2FF']} style={styles.half} />
      <View style={[styles.well, { backgroundColor: value, borderColor: settingsStyles.groupedPanel.backgroundColor }]} />
    </View>
  </Pressable>;
}

/** Primuse's four rows double as their previews. Only a picker save changes the stored color. */
export function LyricColorSettings() {
  const t = useT(), theme = useTheme(), dark = useThemeMode() === 'dark';
  const appearance = useSettings((state) => state.lyricAppearance);
  const update = useSettings((state) => state.setLyricAppearance);
  const artwork = useLyricArtworkTint(true, dark);
  const [picker, setPicker] = useState<ColorKey>();
  const title = t('Current lyric color');
  return <>
    <SettingAnchor label={title}>
      <SettingsGroup title={title} iconInset help={t('Only the current line and highlighted words change color. Other lines keep their existing style.')}>
        {OPTIONS.map(({ mode, label, colors }) => {
          const selected = appearance.colorMode === mode;
          const color = mode === 'artwork' ? artwork ?? theme.text
            : mode === 'custom' ? lyricPreviewTint(appearance.color, dark) : theme.text;
          return <View key={mode} style={[settingsStyles.row, settingsStyles.groupedRow]}>
            <Pressable accessibilityRole="radio" accessibilityLabel={t(label)} accessibilityState={{ checked: selected }}
              testID={`playerLyricsColorMode.${mode}`} onPress={() => update({ colorMode: mode })}
              style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
              <View style={settingsStyles.iconSlot}>
                {selected && <Icon name="checkmark" size={22} color={theme.accent} />}
              </View>
              {mode === 'gradient'
                ? <GradientLabel label={t(label)} start={lyricPreviewTint(appearance.gradientStart, dark)} end={lyricPreviewTint(appearance.gradientEnd, dark)} />
                : <Text style={[settingsStyles.rowLabel, styles.label, styles.flexible, { color }]}>{t(label)}</Text>}
            </Pressable>
            {colors?.map((field) => <Swatch key={field} field={field} value={appearance[field]} onPress={() => setPicker(field)} />)}
          </View>;
        })}
      </SettingsGroup>
    </SettingAnchor>
    {picker && <ColorPickerDialog initialColor={appearance[picker]} onCancel={() => setPicker(undefined)} onSave={(hex) => {
      update({ colorMode: picker === 'color' ? 'custom' : 'gradient', [picker]: hex });
      setPicker(undefined);
    }} />}
  </>;
}

const styles = StyleSheet.create({
  option: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flexible: { flexShrink: 1 },
  label: { fontWeight: '600' },
  mask: { color: '#000000' },
  measure: { opacity: 0 },
  pressed: { opacity: 0.55 },
  hit: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  ring: { width: 30, height: 30, borderRadius: 15, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  half: { width: 15, height: 30 },
  well: { position: 'absolute', width: 25, height: 25, borderRadius: 13, borderWidth: 2 },
});
