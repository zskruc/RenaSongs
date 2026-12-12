import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, View } from 'react-native';

import { listAddedChannels } from '@/api/podcasts';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { Message } from '@/components/Message';
import { SelectList, SettingsGroup } from '@/components/SettingsUI';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { PODCAST_SMART_LIST_LIMITS, type PodcastSmartList, type PodcastSmartListDraft } from '@/lib/podcastDb';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

const bounds = PODCAST_SMART_LIST_LIMITS;

function wholeNumber(value: string, max: number): number | undefined {
  const number = Number(value.trim());
  return /^\d+$/.test(value.trim()) && number >= 1 && number <= max ? number : undefined;
}

interface Props {
  rule?: PodcastSmartList;
  profile: string;
  saving: boolean;
  onSave(draft: PodcastSmartListDraft): void;
}

export function PodcastSmartListEditor({ rule, profile, saving, onSave }: Props) {
  const t = useT();
  useTheme();
  const listPad = useListPadding(spacing.lg);
  const bottomPad = useScreenBottomPadding();
  const [name, setName] = useState(rule?.name ?? '');
  const [allShows, setAllShows] = useState(rule?.channelIds == null);
  const [selected, setSelected] = useState(rule?.channelIds ?? []);
  const [status, setStatus] = useState(rule?.status ?? 'unplayed');
  const [order, setOrder] = useState(rule?.order ?? 'newest');
  const [minutes, setMinutes] = useState(rule?.maxDurationSec ? String(rule.maxDurationSec / 60) : '');
  const [limit, setLimit] = useState(String(rule?.limit ?? 30));
  const [search, setSearch] = useState('');
  const shows = useQuery({
    queryKey: ['podcastChannels', profile],
    queryFn: async ({ signal }) => {
      const owns = captureLyricOwner(profile);
      if (signal.aborted || !owns()) throw new Error('Podcast profile changed');
      const values = await listAddedChannels();
      if (signal.aborted || !owns()) throw new Error('Podcast profile changed');
      return values;
    },
    enabled: !allShows,
  });
  const episodes = wholeNumber(limit, bounds.episodes);
  const maxMinutes = minutes.trim() ? wholeNumber(minutes, bounds.minutes) : null;
  const draft = name.trim() && episodes && maxMinutes !== undefined && (allShows || selected.length)
    ? { name, channelIds: allShows ? null : selected, status, order, limit: episodes, maxDurationSec: maxMinutes ? maxMinutes * 60 : null }
    : undefined;
  const query = search.trim().toLowerCase();
  const available = shows.data ?? [];
  const availableIds = new Set(available.map(({ id }) => id));
  const choices = allShows ? [] : [...available, ...(shows.data ? selected.filter((id) => !availableIds.has(id))
    .map((id) => ({ id, title: t('Unsubscribed show'), author: undefined })) : [])]
    .filter(({ title, author }) => !query || title.toLowerCase().includes(query) || author?.toLowerCase().includes(query));

  return <View style={styles.editor}>
    <FlatList data={choices} keyExtractor={({ id }) => id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: listPad, paddingVertical: spacing.sm, gap: spacing.sm }}
      ListHeaderComponent={<View style={styles.form}>
        <View style={styles.field}>
          <Text style={styles.label}>{t('Name')}</Text>
          <TextInput style={styles.input} accessibilityLabel={t('Name')} value={name} editable={!saving}
            onChangeText={setName} maxLength={bounds.name} />
        </View>
        <SettingsGroup>
          <SelectList label={t('Shows')} value={allShows} onChange={setAllShows} disabled={saving} options={[
            { value: true, label: t('All subscribed shows') }, { value: false, label: t('Selected shows') },
          ]} />
          <SelectList label={t('Listening status')} value={status} onChange={setStatus} disabled={saving} options={[
            { value: 'all', label: t('All episodes') }, { value: 'unplayed', label: t('Unplayed') },
            { value: 'progress', label: t('In progress') }, { value: 'played', label: t('Played') },
          ]} />
          <SelectList label={t('Sort by')} value={order} onChange={setOrder} disabled={saving} options={[
            { value: 'newest', label: t('Newest first') }, { value: 'oldest', label: t('Oldest first') },
            { value: 'shortest', label: t('Shortest first') },
          ]} />
        </SettingsGroup>
        <View style={styles.field}>
          <Text style={styles.label}>{t('Maximum duration (minutes)')}</Text>
          <TextInput style={styles.input} accessibilityLabel={t('Maximum duration (minutes)')} value={minutes}
            editable={!saving} inputMode="numeric" onChangeText={setMinutes} maxLength={4}
            placeholder={t('No limit')} placeholderTextColor={colors.textMuted} />
          {maxMinutes === undefined ? <Text style={styles.detail}>1–{bounds.minutes}</Text> : null}
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>{t('Episode limit')}</Text>
          <TextInput style={styles.input} accessibilityLabel={t('Episode limit')} value={limit}
            editable={!saving} inputMode="numeric" onChangeText={setLimit} maxLength={3} />
          {episodes === undefined ? <Text style={styles.detail}>1–{bounds.episodes}</Text> : null}
        </View>
        {!allShows ? <View style={styles.field}>
          <Text style={styles.label}>{t('Selected shows')}</Text>
          {!selected.length ? <Text style={styles.detail}>{t('Select at least one show.')}</Text> : null}
          {selected.length === bounds.shows ? <Text style={styles.detail}>{t('Choose up to {n} shows.', { n: bounds.shows })}</Text> : null}
          <TextInput style={styles.input} accessibilityLabel={t('Find a podcast')} value={search} editable={!saving}
            onChangeText={setSearch} placeholder={t('Find a podcast')} placeholderTextColor={colors.textMuted} />
        </View> : null}
      </View>}
      renderItem={({ item: { id, title } }) => {
        const checked = selected.includes(id);
        const disabled = saving || !checked && selected.length >= bounds.shows;
        return <GlassPressable style={styles.choice} accessibilityRole="checkbox" accessibilityState={{ checked, disabled }}
          disabled={disabled} onPress={() => setSelected((old) => old.includes(id) ? old.filter((value) => value !== id) : [...old, id])}>
          <Text style={styles.choiceTitle}>{title}</Text>
          <Icon name={checked ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={checked ? colors.accent : colors.textMuted} />
        </GlassPressable>;
      }}
      ListEmptyComponent={allShows ? null : shows.isPending ? <ActivityIndicator color={colors.accent} /> : shows.isError
        ? <Message text={t("Couldn't load your podcasts.")} onRetry={() => { void shows.refetch(); }} />
        : <Text style={styles.detail}>{t(query ? 'No results' : 'No podcasts')}</Text>} />
    <View style={{ paddingHorizontal: listPad, paddingTop: spacing.sm, paddingBottom: bottomPad }}>
      <GlassPressable variant="prominent" tint={colors.accent} style={[styles.save, (!draft || saving) && { opacity: .55 }]}
        disabled={!draft || saving} accessibilityRole="button" onPress={() => { if (draft) onSave(draft); }}>
        <Text style={styles.saveText}>{t(saving ? 'Saving…' : 'Save')}</Text>
      </GlassPressable>
    </View>
  </View>;
}

const styles = themed((colors) => ({
  editor: { flex: 1 }, form: { gap: spacing.md }, field: { gap: spacing.xs },
  label: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  detail: { color: colors.textSecondary, fontSize: fontSize.sm },
  input: { borderRadius: radius.md, minHeight: 44, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceHighlight, color: colors.text, fontSize: fontSize.md },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44, padding: spacing.sm,
    borderRadius: radius.md, backgroundColor: colors.surfaceHighlight },
  choiceTitle: { flex: 1, color: colors.text, fontSize: fontSize.md },
  save: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: colors.accent },
  saveText: { color: colors.onAccent, fontWeight: '600', fontSize: fontSize.md },
}));
