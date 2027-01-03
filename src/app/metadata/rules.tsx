import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Dialog } from '@/components/Dialog';
import { DockScrollView } from '@/components/DockScrollView';
import { FIELD_LABELS } from '@/components/metadata/MetadataUI';
import { useScraperPreferences } from '@/components/metadata/useScraperPreferences';
import { SettingsGroup, SettingsPage, SettingRow, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { FIELD_MODES, RULE_FIELDS, type FieldMode, type FieldPreference, type FieldRules, type RuleField } from '@/lib/metadata/models';
import { useTheme } from '@/theme';
import { canSupply } from '@/lib/metadata/providers';

const labels: Record<FieldMode, string> = {
  inherit: 'Use default rule', skip: 'Do not scrape', fillMissing: 'Only fill when missing', overwrite: 'Replace existing value',
};

export default function FieldRulesScreen() {
  const t = useT(), colors = useTheme();
  const { field } = useLocalSearchParams<{ field?: string }>();
  const { settings, sources, save, ready, busy, error, reload } = useScraperPreferences();
  const [confirm, setConfirm] = useState(false);
  const rules = settings.rules ?? {};
  const selected = RULE_FIELDS.find(id => id === field);
  const all = field === 'all';
  const activeSources = (id: RuleField) => sources.filter(s => s.enabled && canSupply(s.id, id, s.profile));
  const title = selected ? t(FIELD_LABELS[selected]) : all ? t('Apply to all fields') : t('Field rules');
  const change = (ids: RuleField[], patch: Partial<FieldPreference>) => {
    const next: FieldRules = { ...rules };
    for (const id of ids) {
      const rule = { mode: 'inherit' as FieldMode, ...rules[id], ...patch };
      if (rule.mode === 'inherit' && !rule.preferredSource) delete next[id];
      else next[id] = rule;
    }
    void save({ rules: next });
  };
  const edit = (id: RuleField | 'all') => router.push({ pathname: '/metadata/rules', params: { field: id } });
  const renderField = (id: RuleField) => {
    const mode = rules[id]?.mode ?? 'inherit';
    const source = mode !== 'skip' && activeSources(id).find(s => s.id === rules[id]?.preferredSource);
    return <SettingRow key={id} label={t(FIELD_LABELS[id])} chevron
      right={t(labels[mode])} description={source ? source.name : undefined} disabled={busy} onPress={() => edit(id)} />;
  };
  const sourceList = selected ? activeSources(selected) : [];
  const preferred = selected ? sourceList.find(s => s.id === rules[selected]?.preferredSource) : undefined;
  const choice = selected ? rules[selected]?.mode ?? 'inherit' : undefined;
  return <SettingsPage title={title}>
    {error ? <View style={settingsStyles.content}><SettingsGroup><SettingRow label={t('Retry')} onPress={reload} /></SettingsGroup></View>
      : !ready ? <ActivityIndicator />
      : <DockScrollView contentContainerStyle={settingsStyles.content}>
        {selected || all ? <>
          <SettingsGroup title={t('Field rules')} description={all ? t('This changes how all ten fields are filled. Preferred sources stay the same.')
            : t('The default follows your batch selection. A missing-only task always keeps existing values.')}>
            {FIELD_MODES.map(mode => <SettingRow key={mode} label={t(labels[mode])}
              icon={(selected ? mode === choice : RULE_FIELDS.every(id => (rules[id]?.mode ?? 'inherit') === mode)) ? 'checkmark-circle' : 'ellipse-outline'}
              disabled={busy} onPress={() => {
                if (all && mode === 'overwrite') setConfirm(true);
                else change(selected ? [selected] : RULE_FIELDS, { mode });
              }} />)}
          </SettingsGroup>
          {selected && choice !== 'skip' ? <SettingsGroup title={t('Preferred source')}
            description={sourceList.length ? t('If this source has no reliable match, try the other enabled sources in order.')
              : t('Enable a compatible source to scrape this field.')}>
            <SettingRow label={t('Use source order')} icon={!preferred ? 'checkmark-circle' : 'ellipse-outline'} disabled={busy}
              onPress={() => change([selected], { preferredSource: undefined })} />
            {sourceList.map(s => <SettingRow key={s.id} label={s.name} icon={preferred === s ? 'checkmark-circle' : 'ellipse-outline'}
              disabled={busy} onPress={() => change([selected], { preferredSource: s.id })} />)}
          </SettingsGroup> : null}
        </> : <>
          <SettingsGroup title={t('Default rule')} description={t('Rules apply to automatic matches. Manual edits and explicitly chosen releases stay under your control.')}>
            <SwitchList options={[{ label: t('Only fill missing tag fields'), value: settings.onlyMissing, disabled: busy,
              onChange: onlyMissing => { void save({ onlyMissing }); } }]} />
          </SettingsGroup>
          <SettingsGroup title={t('Song tags')}>{RULE_FIELDS.filter(id => id !== 'cover' && id !== 'lyrics').map(renderField)}</SettingsGroup>
          <SettingsGroup title={t('Artwork and lyrics')}>{renderField('cover')}{renderField('lyrics')}</SettingsGroup>
          <SettingsGroup title={t('Bulk changes')}>
            <SettingRow label={t('Apply to all fields')} icon="layers-outline" chevron onPress={() => edit('all')} />
            <SettingRow label={t('Clear field overrides')} disabled={busy || !Object.keys(rules).length} destructive onPress={() => setConfirm(true)} />
          </SettingsGroup>
          <Text style={settingsStyles.groupSectionDescription}>{t('Changes stay on this device. Your audio files and server tags are never modified.')}</Text>
        </>}
      </DockScrollView>}
    <Dialog visible={confirm} messageColor={colors.text} title={all ? t('Replace existing values?') : t('Clear field overrides')}
      message={all ? t('Future automatic matches can replace all selected fields in this app. Missing-only tasks still keep existing values.')
        : t('Restore the default mode and source order for all fields? Saved metadata will not change.')}
      confirmLabel={all ? t('Apply to all fields') : t('Reset')} destructive onCancel={() => setConfirm(false)}
      onConfirm={() => { setConfirm(false); if (all) change(RULE_FIELDS, { mode: 'overwrite' }); else void save({ rules: undefined }); }} />
  </SettingsPage>;
}
