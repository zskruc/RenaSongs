import { Pressable, Text, View } from 'react-native';
import { Cover } from '@/components/Cover';
import { DuplicateAuditionButton } from '@/components/DuplicateAudition';
import Icon from '@/components/Icon';
import { SettingsListItem, SettingRow } from '@/components/SettingsUI';
import { COVER, songCoverUrl } from '@/api/data';
import type { Song } from '@/api/subsonic';
import { useT } from '@/i18n';
import { duplicateSongBytes, duplicateSongSuffix } from '@/lib/duplicateSongs';
import { formatBytes, formatDuration } from '@/lib/format';
import type { DuplicatePlan, HiddenCopy } from '@/lib/duplicateSelection';
import { songAddedAt } from '@/lib/smartRules';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

export type ReviewRow =
  | { kind: 'hidden'; key: string; entry: HiddenCopy }
  | { kind: 'group'; key: string; plan: DuplicatePlan; open: boolean }
  | { kind: 'song'; key: string; plan: DuplicatePlan; song: Song; last: boolean }
  | { kind: 'action'; key: string; plan: DuplicatePlan };

function details(song: Song, date: boolean) {
  const rate = song.dlBitRate || song.bitRate, size = duplicateSongBytes(song), added = date && songAddedAt(song);
  return [
    duplicateSongSuffix(song)?.toUpperCase(),
    !song.dlBitRate && song.bitDepth ? song.bitDepth + ' bit' : '',
    !song.dlBitRate && song.samplingRate ? song.samplingRate / 1000 + ' kHz' : '',
    rate ? rate + ' kbps' : '', size ? formatBytes(size) : '', song.duration ? formatDuration(song.duration) : '',
    added ? new Date(added).toLocaleDateString() : '',
  ].filter(Boolean).join(' · ');
}

export function DuplicateSongRow({ row, readOnly, downloads, disabled, newest, onExpand, onKeep, onClean, onRestore }: {
  row: ReviewRow; readOnly: boolean; downloads: boolean; disabled: boolean; newest: boolean;
  onExpand: (id: string | undefined) => void;
  onKeep: (plan: DuplicatePlan, song: Song) => void;
  onClean: (plan: DuplicatePlan) => void;
  onRestore: (entry: HiddenCopy) => void;
}) {
  const t = useT(), theme = useTheme();
  if (row.kind === 'hidden') {
    const {entry} = row;
    return <View style={styles.block}><SettingsListItem first last>
      <View style={styles.head}>
        <View style={styles.body}>
          <Text numberOfLines={2} style={styles.title}>{entry.title}</Text>
          <Text numberOfLines={2} style={styles.sub}>{[entry.artist, entry.album, formatDuration(entry.seconds)].filter(Boolean).join(' · ')}</Text>
        </View>
        <Pressable accessibilityRole="button" style={styles.restore} disabled={disabled} onPress={() => onRestore(entry)}>
          <Text style={styles.link}>{t('Restore')}</Text>
        </Pressable>
      </View>
    </SettingsListItem></View>;
  }
  const {plan} = row;
  if (row.kind === 'group') return <View style={styles.block}>
    <SettingsListItem first last={!row.open}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: row.open }} style={styles.head}
        onPress={() => onExpand(row.open ? undefined : plan.id)}>
        <Cover size={44} uri={songCoverUrl(plan.songs[0], COVER.thumb)} resetKey={plan.songs[0].id} />
        <View style={styles.body}>
          <Text numberOfLines={row.open ? 3 : 1} style={styles.title}>{plan.title}</Text>
          <Text numberOfLines={1} style={styles.sub}>{plan.artist}{!readOnly && plan.songs[0].duration ? ' · ' + formatDuration(plan.songs[0].duration) : ''}</Text>
        </View>
        <View style={styles.pill}><Text style={styles.count}>{plan.songs.length}</Text></View>
        <Icon name={row.open ? 'chevron-up' : 'chevron-down'} color={theme.textSecondary} size={17} />
      </Pressable>
    </SettingsListItem>
  </View>;
  if (row.kind === 'action') return <SettingsListItem first={false} last>
    <SettingRow icon={downloads ? 'trash-outline' : 'eye-off-outline'} destructive={downloads}
      label={t(downloads ? 'Remove downloads in group ({n})' : 'Hide copies in group ({n})', {n: plan.remove.length})}
      disabled={!plan.remove.length || disabled} onPress={() => onClean(plan)} />
  </SettingsListItem>;
  const {song} = row;
  const locked = plan.locked.has(song.id), kept = plan.kept.has(song.id);
  const reason = locked ? t('Protected copy') : kept ? t('Keep copy') : t(downloads ? 'To remove' : 'To hide');
  const quality = details(song, newest);
  return <SettingsListItem first={false} last={row.last}>
    <View style={styles.copy}>
      <DuplicateAuditionButton song={song} disabled={song.unavailable} />
      <View style={styles.body}>
        <Text style={styles.song} numberOfLines={3}>{readOnly ? song.title : song.album || song.title}</Text>
        {!!(readOnly && song.album) && <Text style={styles.sub} numberOfLines={2}>{song.album}</Text>}
        {!!quality && <Text style={styles.quality}>{quality}</Text>}
        {!readOnly && song.id === plan.preferred && !locked && <Text style={styles.preferred}>{t('Recommended copy')}</Text>}
      </View>
      {!readOnly && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: kept, disabled: locked || disabled }}
        accessibilityLabel={[song.album || song.title, quality, reason].join(' ')}
        style={styles.check} disabled={locked || disabled} onPress={() => onKeep(plan, song)}>
        <Icon name={locked ? 'lock-closed-outline' : kept ? 'checkmark-circle' : 'ellipse-outline'}
          size={24} color={kept && !locked ? theme.accent : theme.textSecondary} />
        <Text style={[styles.tag, !kept && downloads && {color: theme.danger}]}>{reason}</Text>
      </Pressable>}
    </View>
  </SettingsListItem>;
}

const styles = themed(theme => ({
  block: { paddingTop: spacing.sm },
  head: { paddingHorizontal: spacing.md, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  body: { flex: 1, minWidth: 0, gap: 3 },
  title: { color: theme.text, fontWeight: '600', fontSize: fontSize.md },
  sub: { color: theme.textSecondary, fontSize: fontSize.sm },
  pill: { backgroundColor: '#FF950021', borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3 },
  count: { color: theme.text, fontWeight: '600', fontVariant: ['tabular-nums'], fontSize: fontSize.sm },
  copy: { flexDirection: 'row', paddingVertical: spacing.md, paddingHorizontal: spacing.sm, alignItems: 'center', gap: spacing.sm },
  song: { color: theme.text, fontWeight: '500', fontSize: 15 },
  quality: { color: theme.textSecondary, fontSize: 13, lineHeight: 18 },
  preferred: { color: theme.accent, fontSize: 13, fontWeight: '600' },
  check: { minHeight: 46, minWidth: 52, maxWidth: '27%', gap: 4, alignItems: 'center', justifyContent: 'center' },
  tag: { color: theme.textSecondary, textAlign: 'center', fontSize: fontSize.xs },
  restore: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  link: { color: theme.accent, fontSize: fontSize.sm, fontWeight: '600' },
}));
