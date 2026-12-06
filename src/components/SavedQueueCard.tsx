import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';

import { COVER, songCoverUrl } from '@/api/data';
import { Cover } from '@/components/Cover';
import Icon from '@/components/Icon';
import { songsLabel, useT } from '@/i18n';
import { formatDuration } from '@/lib/format';
import { resumeSavedQueue, SOURCE_FAVORITES, SOURCE_HISTORY } from '@/store/player';
import type { SavedQueueEntry } from '@/lib/savedQueue';
import { useSavedQueues } from '@/store/savedQueues';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

export function useSavedQueueEntries() {
  const scope = useSavedQueues((state) => state.scope);
  const entries = useSavedQueues((state) => state.entries);
  useEffect(() => {
    if (scope) void useSavedQueues.getState().load().catch(() => {});
  }, [scope]);
  return entries;
}

export function SavedQueueCard({ entry, compact, width }: {
  entry: SavedQueueEntry;
  compact?: boolean;
  width?: number;
}) {
  const t = useT();
  const palette = useTheme();
  const language = useSettings((state) => state.language);
  const scope = useSavedQueues((state) => state.scope);
  const toast = useToast((state) => state.show);
  const name = entry.name === SOURCE_FAVORITES ? t('Favorites') :
    entry.name === SOURCE_HISTORY ? t('History') : entry.name || t('Saved queue');
  const count = songsLabel(entry.songCount, language);
  const uri = songCoverUrl(entry.currentSong, COVER.thumb);
  const ownsScope = () => !!scope && scope === useSavedQueues.getState().scope;
  const play = () => {
    if (!ownsScope()) return;
    const reportFailure = () => {
      if (ownsScope()) toast(t("Couldn't resume the queue"));
    };
    void resumeSavedQueue(entry.id).then((played) => { if (!played) reportFailure(); }).catch(reportFailure);
  };
  const remove = () => {
    if (!ownsScope()) return;
    const undo = useSavedQueues.getState().remove(entry.id);
    if (undo) toast(t('Saved queue removed'), { label: t('Undo'), run: undo });
  };
  return (
    <View style={[styles.card, !compact && { width }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Resume queue: {name}', { name })}
        onPress={play} style={({ pressed }) => [styles.body, compact && styles.compact, pressed && styles.pressed]}>
        <Cover uri={uri} size={compact ? 46 : 58} placeholderIcon="layers-outline" />
        <View style={compact ? styles.rowCopy : styles.copy}>
          <Text style={styles.title} numberOfLines={1}>{name}</Text>
          <Text style={styles.meta} numberOfLines={1}>{entry.currentSong.title}</Text>
          <Text style={styles.meta} numberOfLines={1}>{count} · {formatDuration(entry.positionSec)}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Remove saved queue: {name}', { name })}
        hitSlop={4} onPress={remove}
        style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
        <Icon name="close" size={18} color={palette.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = themed((colors) => ({
  card: { borderRadius: radius.lg, backgroundColor: colors.surface, position: 'relative' },
  body: { gap: spacing.sm, padding: spacing.sm },
  compact: { flexDirection: 'row', alignItems: 'center', paddingEnd: 44 },
  pressed: { opacity: 0.65 },
  copy: { minWidth: 0, gap: 2 },
  rowCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: fontSize.sm, fontWeight: '600', color: colors.text },
  meta: { fontSize: fontSize.xs, color: colors.textSecondary },
  remove: { position: 'absolute', end: 2, top: 2, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
}));
