import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { SwitchList } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import {
  artistNameLabel, DEFAULT_ARTIST_NAME_DISPLAY, normalizeArtistNameDisplay, type ArtistNameDisplay,
} from '@/lib/artistNameDisplay';
import { captureCustomizationOwner } from '@/lib/localCustomizations';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme';

function editable(saved: ArtistNameDisplay) {
  return { saved, enabled: saved.enabled, separators: saved.separators.join('\n'),
    protectedNames: saved.protectedNames.join('\n'), joiner: saved.joiner };
}

export function ArtistNameSettings() {
  const t = useT(), colors = useTheme();
  const saved = useSettings(s => s.artistNameDisplay), ready = useSettings(s => s.hydrated);
  const [draft, setDraft] = useState<ReturnType<typeof editable>>();
  const [example, setExample] = useState<string>();
  const sample = example ?? `AC/DC; ${t('Sample artist')} A / ${t('Sample artist')} B`;
  const form = draft?.saved === saved ? draft : editable(saved);
  const { enabled, separators, protectedNames, joiner } = form;
  const next = useMemo(() => normalizeArtistNameDisplay({
    enabled, separators: separators.split('\n'), protectedNames: protectedNames.split('\n'), joiner,
  }), [enabled, separators, protectedNames, joiner]);
  const valid = next !== DEFAULT_ARTIST_NAME_DISPLAY;
  const dirty = draft?.saved === saved;
  const owns = captureCustomizationOwner();
  const commit = (value: ArtistNameDisplay) => {
    const state = useSettings.getState();
    if (!owns() || !state.hydrated || state.artistNameDisplay !== saved) return;
    state.setArtistNameDisplay(value);
    setDraft(undefined);
  };
  const field = (key: 'separators' | 'protectedNames' | 'joiner', label: string, maxLength: number) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <TextInput accessibilityLabel={label} editable={ready} autoCorrect={false} autoCapitalize="none"
        multiline={key !== 'joiner'} maxLength={maxLength} value={form[key]}
        onChangeText={value => setDraft({ ...form, [key]: value })}
        style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceHighlight },
          key !== 'joiner' && styles.multiline]} />
    </View>
  );
  return <View>
    <SwitchList options={[{ label: t('Format combined artist names'), value: enabled, disabled: !ready,
      onChange: value => setDraft({ ...(valid ? form : editable(saved)), enabled: value }) }]} />
    <View style={styles.panel}>
      <Text style={[styles.note, { color: colors.textSecondary }]}>
        {t('Preview a credit below, then save to change artist labels on tracks, albums and the player. Original tags, aliases and artist links stay intact.')}
      </Text>
      {enabled ? <>
        {field('separators', t('Separators, one per line'), 1055)}
        {field('protectedNames', t('Protected artist names, one per line'), 65791)}
        {field('joiner', t('Join names with'), 16)}
      </> : null}
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.text }]}>{t('Artist credit to preview')}</Text>
        <TextInput accessibilityLabel={t('Artist credit to preview')} autoCapitalize="none" autoCorrect={false}
          value={sample} onChangeText={setExample} maxLength={1024}
          style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceHighlight }]} />
      </View>
      {valid ? <View style={[styles.result, { borderStartColor: colors.accent }]}>
        <Text style={[styles.note, { color: colors.textSecondary }]}>{t('Preview')}</Text>
        <Text numberOfLines={3} style={[styles.output, { color: colors.text }]}>{artistNameLabel(sample, next)}</Text>
      </View> : <Text accessibilityRole="alert" style={[styles.note, { color: colors.danger }]}>
        {t('Enter a visible joiner, up to 32 separators of 32 characters and up to 256 protected names of 256 characters.')}
      </Text>}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={!ready} style={styles.button}
          onPress={() => Alert.alert(t('Restore artist name defaults?'), undefined, [
            { text: t('Cancel'), style: 'cancel' },
            { text: t('Restore defaults'), style: 'destructive', onPress: () => commit(DEFAULT_ARTIST_NAME_DISPLAY) },
          ])}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>{t('Restore defaults')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={!ready || !dirty || !valid} onPress={() => commit(next)}
          style={[styles.button, { backgroundColor: colors.accent, opacity: ready && dirty && valid ? 1 : 0.5 }]}>
          <Text style={[styles.label, { color: colors.onAccent }]}>{t('Save')}</Text>
        </Pressable>
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  panel: { padding: 16, paddingTop: 0, gap: 14 },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '600' },
  note: { fontSize: 13, lineHeight: 19 },
  input: { fontSize: 16, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  multiline: { minHeight: 64, maxHeight: 148, textAlignVertical: 'top' },
  result: { gap: 4, borderStartWidth: 3, paddingStart: 12 },
  output: { fontSize: 17, fontWeight: '600' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 44, borderRadius: 22, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
});
