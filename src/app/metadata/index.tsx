import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import ReorderableList from 'react-native-reorderable-list';
import { Dialog } from '@/components/Dialog';
import { DockScrollView } from '@/components/DockScrollView';
import { GlassSwitch } from '@/components/glass';
import Icon from '@/components/Icon';
import { MetadataTaskHistory } from '@/components/metadata/MetadataTaskHistory';
import { useScraperPreferences } from '@/components/metadata/useScraperPreferences';
import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { SettingsGroup, SettingsPage, SettingRow, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { useAccent } from '@/hooks/useAccent';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import { DEFAULT_METADATA_SETTINGS } from '@/lib/metadata/models';
import { useMetadataBulk } from '@/store/metadataBulk';
import { useMetadataScraping, metadataTargetIsCurrent } from '@/store/metadataScraping';
import { usePlaybackAdaptations } from '@/store/playbackAdaptations';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { spacing, useTheme } from '@/theme';

type Source = ReturnType<typeof useScraperPreferences>['sources'][number];
const badges: Record<string, { icon: keyof typeof Icon.glyphMap; tint: string; caption: string }> = {
  itunes: { icon: 'musical-notes-outline', tint: '#F94765', caption: 'Tags and album artwork' },
  musicbrainz: { icon: 'disc-outline', tint: '#9662DE', caption: 'Recording details and artwork' },
  lrclib: { icon: 'document-text-outline', tint: '#168E77', caption: 'Plain and synced lyrics' },
  amll: { icon: 'pulse-outline', tint: '#3487EC', caption: 'Time-synced TTML lyrics' },
};
function SourceRow({ source, busy, toggle }: { source: Source; busy: boolean; toggle: (enabled: boolean) => void }) {
  const t = useT(), colors = useTheme(), accent = useAccent();
  const badge = source.profile ? undefined : badges[source.id];
  const tint = badge?.tint ?? accent;
  const description = badge ? t(badge.caption) : source.profile?.capabilities.map(c => t(c === 'lyrics' ? 'Lyrics' : c === 'cover' ? 'Artwork' : 'Metadata')).join(' · ');
  return <View style={[settingsStyles.row, settingsStyles.groupedRow, styles.sourceRow]}>
    <Pressable style={styles.sourceLabel} accessibilityLabel={source.name} accessibilityRole="switch"
      accessibilityState={{ checked: source.enabled, disabled: busy }} accessibilityHint={description}
      disabled={busy} onPress={() => toggle(!source.enabled)}>
      <View style={settingsStyles.iconSlot}>
        <Icon name={badge?.icon ?? 'globe-outline'} size={24} color={source.enabled ? tint : colors.textMuted} />
      </View>
      <View style={settingsStyles.rowLabelBox}>
        <View style={styles.name}>
          <Text numberOfLines={2} style={[settingsStyles.rowLabel, styles.shrink]}>{source.name}</Text>
          {source.id === 'amll' ? <Text style={[styles.pill, { color: tint, backgroundColor: tint + '20' }]}>{t('Word by word')}</Text> : null}
        </View>
        {description ? <Text style={settingsStyles.rowDescription}>{description}</Text> : null}
      </View>
    </Pressable>
    {source.profile ? <Pressable style={styles.action} disabled={busy} accessibilityRole="button"
      accessibilityLabel={t('Configure {name}', { name: source.name })}
      onPress={() => router.push({ pathname: '/metadata/sources', params: { sourceId: source.id } })}>
      <Icon name="options-outline" size={21} color={accent} />
    </Pressable> : null}
    <GlassSwitch value={source.enabled} disabled={busy} onValueChange={toggle} trackColor={{ false: colors.control, true: accent }}
      thumbColor={colors.knob} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
  </View>;
}

function PlaybackOptions() {
  const t = useT();
  const source = useSettings(s => s.lyricsSource);
  const setLyrics = useSettings(s => s.setLyricsSource);
  const ready = usePlaybackAdaptations(s => s.ready);
  const cover = usePlaybackAdaptations(s => s.autoCover);
  const lastOnline = useRef<'local' | 'online'>(source === 'online' ? 'online' : 'local');
  useEffect(() => {
    if (!ready) void usePlaybackAdaptations.getState().hydrate().catch(() => {});
  }, [ready]);
  return <SettingsGroup title={t('During playback')}>
    <SwitchList options={[
      { label: t('Automatically look up lyrics'), help: t('Where to get lyrics from. Online search uses LRCLIB (sends the artist and title).'),
        value: source !== 'off', onChange: (enabled) => {
          if (source !== 'off') lastOnline.current = source;
          setLyrics(enabled ? lastOnline.current : 'off');
        } },
      { label: t('Fill missing artwork during playback'), help: t('Look up an exact album match and save its cover in this app.'),
        value: cover, disabled: !ready, onChange: value => {
          void usePlaybackAdaptations.getState().setOption('autoCover', value)
            .catch(() => useToast.getState().show(t('Couldn’t save playback preferences')));
        } },
    ]} />
  </SettingsGroup>;
}

function TargetActions() {
  const t = useT(), target = useMetadataScraping(s => s.target);
  if (!metadataTargetIsCurrent(target)) return null;
  return <SettingsGroup title={target.title ?? target.songs[0]?.title}>
    {target.songs.length ? <SettingRow icon="search-outline" label={t(target.songs.length === 1 ? 'Find metadata for this song' : 'Batch metadata review')}
      chevron onPress={() => router.push(target.songs.length === 1 ? '/metadata/song' : '/metadata/batch')} /> : null}
    {target.id ? <SettingRow icon="image-outline" label={t('Choose local artwork')} chevron onPress={() => router.push('/metadata/artwork')} /> : null}
    {target.kind !== 'song' && target.id ? <SettingRow icon="book-outline" label={t('Find a sourced biography')} chevron onPress={() => router.push('/metadata/insight')} /> : null}
  </SettingsGroup>;
}

export default function MetadataCentre() {
  const t = useT(), accent = useAccent(), bottom = useScreenBottomPadding(), colors = useTheme();
  const { settings, sources, save, ready, busy, error, reload } = useScraperPreferences();
  const [reorder, setReorder] = useState(false), [confirm, setConfirm] = useState(false);
  useEffect(() => { void useMetadataBulk.getState().hydrate(true); }, []);
  const action = (label: string, onPress: () => void) => <Pressable accessibilityRole="button" disabled={busy}
    onPress={onPress} style={styles.action}><Text style={[styles.actionText, { color: accent }]}>{label}</Text></Pressable>;
  return <SettingsPage title={t('Metadata & scraping')} headerAction={reorder ? action(t('Done'), () => setReorder(false)) : undefined}>
    {error ? <View style={settingsStyles.content}><SettingsGroup><SettingRow label={t('Retry')} onPress={reload} /></SettingsGroup></View>
      : !ready ? <ActivityIndicator color={accent} />
      : reorder ? <ReorderableList data={sources} keyExtractor={item => item.id} shouldUpdateActiveItem
        ListHeaderComponent={<Text style={[settingsStyles.sectionDescription, styles.orderNote]}>{t('Drag sources into priority order. The first reliable match for each field wins.')}</Text>}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: bottom }}
        renderItem={({ item, index }) => <SettingsReorderItem index={index} count={sources.length}>
          <SettingsReorderRow label={item.name} icon={item.profile ? 'globe-outline' : badges[item.id].icon}>
            <Text style={settingsStyles.rowDescription}>{index + 1}</Text>
          </SettingsReorderRow>
        </SettingsReorderItem>}
        onReorder={({ from, to }) => {
          const order = sources.map(s => s.id);
          if (from === to || !order[from]) return;
          order.splice(to, 0, ...order.splice(from, 1));
          void save({ order });
        }} />
      : <DockScrollView contentContainerStyle={settingsStyles.content}>
        <TargetActions />
        <View>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={settingsStyles.groupedSectionTitle}>{t('Scraping sources')}</Text>
            {action(t('Reorder'), () => setReorder(true))}
          </View>
          <SettingsGroup iconInset>
            {sources.map(source => <SourceRow key={source.id} source={source} busy={busy} toggle={on => {
              const enabled = settings.enabled.filter(id => id !== source.id);
              if (on) enabled.push(source.id);
              void save({ enabled }, on ? source.id : undefined);
            }} />)}
            <SettingRow label={t('Field rules')} icon="options-outline" chevron onPress={() => router.push('/metadata/rules')} />
            <SettingRow label={t('Custom scraping sources')} icon="add-circle-outline" chevron onPress={() => router.push('/metadata/sources')} />
          </SettingsGroup>
        </View>
        <SettingsGroup title={t('Scraping options')} help={t('Field rules take priority over this default. Filling missing metadata never replaces existing values.')}>
          <SwitchList options={[{ label: t('Only fill missing tag fields'), value: settings.onlyMissing, disabled: busy,
            onChange: onlyMissing => { void save({ onlyMissing }); } }]} />
          <SettingRow label={t('Reset scraping preferences')} destructive disabled={busy} onPress={() => setConfirm(true)} />
        </SettingsGroup>
        <PlaybackOptions />
        <SettingsGroup title={t('Scraping actions')} description={t('Changes stay on this device. Your audio files and server tags are never modified.')}>
          <SettingRow icon="color-wand-outline" label={t('Fill missing metadata')} chevron
            onPress={() => router.push({ pathname: '/metadata/bulk', params: { kind: 'missing' } })} />
          <SettingRow icon="refresh-outline" label={t('Rescrape library')} chevron
            onPress={() => router.push({ pathname: '/metadata/bulk', params: { kind: 'all' } })} />
          <SettingRow icon="list-outline" label={t('Batch scrape metadata')} chevron onPress={() => router.push('/metadata/bulk')} />
          <SettingRow icon="pricetags-outline" label={t('Reread embedded tags')} chevron onPress={() => router.push({ pathname: '/metadata/bulk', params: { method: 'embedded' } })} />
        </SettingsGroup>
        <MetadataTaskHistory />
      </DockScrollView>}
    <Dialog visible={confirm} messageColor={colors.text} title={t('Reset scraping preferences')} confirmLabel={t('Reset')} destructive
      message={t('Restore built-in sources, priority and field rules. Custom sources will be kept but disabled. Saved metadata and playback preferences stay unchanged.')}
      onCancel={() => setConfirm(false)} onConfirm={() => {
        setConfirm(false);
        void save({ ...DEFAULT_METADATA_SETTINGS, rules: undefined });
      }} />
  </SettingsPage>;
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingEnd: 12 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontSize: 15, fontWeight: '500' },
  sourceRow: { minHeight: 67, gap: 6 },
  sourceLabel: { flexDirection: 'row', flex: 1, minHeight: 44, alignItems: 'center', gap: 12 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  shrink: { flexShrink: 1 },
  pill: { paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden', borderRadius: 10, fontSize: 11, fontWeight: '600' },
  orderNote: { margin: 16 },
});
