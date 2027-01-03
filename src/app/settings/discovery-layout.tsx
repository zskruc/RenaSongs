/** Account-specific presentation controls. Untouched defaults retain both existing themes. */
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { DiscoveryPreview, SEARCH_LABELS } from '@/components/DiscoveryPreview';
import { DockScrollView } from '@/components/DockScrollView';
import { GlassPressable, GlassSwitch } from '@/components/glass';
import Icon from '@/components/Icon';
import { SettingsPage, SettingsGroup, SettingsPanel, SettingRow, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import type { SearchSectionKey } from '@/lib/discoveryPreferences';
import { useDiscoveryPreferences } from '@/store/discoveryPreferences';
import { spacing, useTheme } from '@/theme';

const presets = [
  ['Default layout', 'comfortable', ['lyrics', 'artists', 'albums', 'songs', 'playlists', 'radio']],
  ['Compact music', 'compact', ['songs', 'albums', 'artists', 'playlists', 'lyrics', 'radio']],
  ['Lyrics first', 'comfortable', ['lyrics', 'songs', 'artists', 'albums', 'playlists', 'radio']],
] as const;

export default function DiscoveryLayoutSettings() {
  const t = useT(), colors = useTheme(), prefs = useDiscoveryPreferences();
  const { search } = prefs.data;
  const { sections } = search;
  const onlyOne = sections.filter(s => s.enabled).length === 1;
  const move = (key: SearchSectionKey, direction: -1 | 1) => void prefs.change(data => {
    const rows = data.search.sections.slice();
    const from = rows.findIndex(item => item.key === key), to = from + direction;
    if (from < 0 || !rows[to]) return data;
    [rows[to], rows[from]] = [rows[from], rows[to]];
    return { ...data, search: { ...data.search, sections: rows } };
  });
  const toggle = (key: SearchSectionKey, enabled: boolean) => void prefs.change(data => {
    const rows = data.search.sections.map(row => row.key === key ? { ...row, enabled } : row);
    if (!rows.some(row => row.enabled)) return data;
    return { ...data, search: { ...data.search, sections: rows } };
  });

  return <SettingsPage title={t('Search result layout')}>
    <DockScrollView contentContainerStyle={settingsStyles.content}>
      <Text style={settingsStyles.sectionDescription}>{t('Search presets change section order and density. Individual changes are saved for this account.')}</Text>
      <SettingsPanel style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: spacing.sm }}>
        {presets.map(([label, density, keys]) => {
          const selected = search.density === density && keys.every((key, i) => sections[i]?.key === key && sections[i].enabled);
          return <GlassPressable key={label} accessibilityRole="button" accessibilityState={{ selected }}
            onPress={() => void prefs.change(data => ({ ...data, search: { density, sections: keys.map(key => ({ key, enabled: true })) } }))}
            style={{ padding: 11, borderRadius: 14, backgroundColor: colors.surfaceHighlight,
              borderWidth: 1, borderColor: selected ? colors.accent : 'transparent' }}>
            <Text style={{ color: colors.text }}>{t(label)}</Text>
          </GlassPressable>;
        })}
      </SettingsPanel>
      <SettingsGroup>
        <View style={settingsStyles.row}>
          <Text style={[settingsStyles.rowLabel, { flex: 1 }]}>{t('Compact search results')}</Text>
          <GlassSwitch accessibilityLabel={t('Compact search results')} value={search.density === 'compact'}
            onValueChange={value => void prefs.change(data => ({ ...data, search: { ...data.search, density: value ? 'compact' : 'comfortable' } }))} />
        </View>
      </SettingsGroup>
      <DiscoveryPreview search={search} />
      <SettingsGroup>
        {sections.map(({ key, enabled }, index) => <View key={key} style={settingsStyles.row}>
          <Text style={[settingsStyles.rowLabel, { flex: 1 }]}>{t(SEARCH_LABELS[key])}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {([-1, 1] as const).map(direction => {
              const disabled = !sections[index + direction];
              return <GlassPressable key={direction} disabled={disabled} accessibilityRole="button"
                accessibilityLabel={t(direction === -1 ? 'Move up' : 'Move down') + ' · ' + t(SEARCH_LABELS[key])}
                onPress={() => move(key, direction)} style={{ width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={direction === -1 ? 'arrow-up' : 'arrow-down'} color={disabled ? colors.textMuted : colors.accent} size={20} />
              </GlassPressable>;
            })}
          </View>
          <GlassSwitch accessibilityLabel={t(SEARCH_LABELS[key])} value={enabled}
            disabled={enabled && onlyOne} onValueChange={value => toggle(key, value)} />
        </View>)}
      </SettingsGroup>
      <SettingsGroup><SettingRow label={t('Music search index')} chevron onPress={() => router.push('/settings/music-search')} /></SettingsGroup>
      {prefs.error ? <Text style={{ color: colors.text }}>{t('Could not save changes. Please try again.')}</Text> : null}
    </DockScrollView>
  </SettingsPage>;
}
