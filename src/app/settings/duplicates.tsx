import { useMemo, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Song } from '@/api/subsonic';
import Icon from '@/components/Icon';
import { Dialog } from '@/components/Dialog';
import { DuplicateAuditionProvider, stopDuplicateAudition } from '@/components/DuplicateAudition';
import { DuplicateSongRow, type ReviewRow } from '@/components/DuplicateSongRows';
import { SelectList, SettingsGroup, SettingsPage, SettingRow, settingsStyles } from '@/components/SettingsUI';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useDuplicateScan, type DuplicateScope } from '@/hooks/useDuplicateScan';
import { useT } from '@/i18n';
import { formatBytes } from '@/lib/format';
import { cancelCleanup, cleanupSnapshot, dismissCleanup, startCleanup, subscribeCleanup, type DuplicateAction } from '@/lib/duplicateCleanup';
import { planCopies, toggleCopy, type DuplicatePlan, type DuplicateStrategySelection } from '@/lib/duplicateSelection';
import type { DuplicateStrategy } from '@/lib/duplicateSongs';
import { useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

const ReviewList = Animated.createAnimatedComponent(FlatList<ReviewRow>);
const firstPage = 100;
const noChoices: DuplicateStrategySelection = new Map();
const modes: Record<DuplicateScope, string> = {
  library: 'Library', downloads: 'Downloads', versions: 'Other versions', hidden: 'Hidden songs',
};

export default function DuplicateSongsPage() {
  const t = useT(), theme = useTheme();
  const server = useAuthStore(s => !!s.auth);
  const [tab, setTab] = useState<DuplicateScope>('library');
  const mode = !server && tab === 'downloads' ? 'library' : tab;
  const task = useSyncExternalStore(subscribeCleanup, cleanupSnapshot);
  const busy = task?.status === 'running';
  const scan = useDuplicateScan(mode, busy && task.mode === 'remove');
  const visibleTask = task?.scope.profile === scan.scope.profile && task?.scope.source === scan.scope.source ? task : undefined;
  const [strategy, setStrategy] = useState<DuplicateStrategy>('quality');
  const [review, setReview] = useState<{token: object; choices: DuplicateStrategySelection}>();
  const choices = review?.token === scan.reviewKey ? review.choices : noChoices;
  const [expanded, expand] = useState<string>();
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(firstPage);
  const [pending, setPending] = useState<{token: object; action: DuplicateAction}>();
  const action = pending?.token === scan.token ? pending.action : undefined;
  const dockScroll = useLiquidDockScrollHandler(), bottom = useScreenBottomPadding();
  const downloads = mode === 'downloads', hidden = mode === 'hidden', versions = mode === 'versions';
  const canChoose = !versions && !hidden;
  const disabled = busy || scan.libraryTask;
  const query = filter.trim().toLowerCase();
  const recommended = useMemo(() => (scan.groups ?? []).map(g => planCopies(g, versions ? 'quality' : strategy, scan.locks)),
    [scan.groups, scan.locks, strategy, versions]);
  const plans = useMemo(() => choices.size ? recommended.map(p => choices.has(p.id)
    ? planCopies(p, strategy, scan.locks, choices.get(p.id)) : p) : recommended,
  [recommended, choices, strategy, scan.locks]);
  const matches = useMemo(() => query ? plans.filter(p => p.artist.toLowerCase().includes(query)
    || p.songs.some(s => s.title.toLowerCase().includes(query) || s.album?.toLowerCase().includes(query))) : plans, [plans, query]);
  const entries = useMemo(() => hidden ? Array.from(scan.hidden?.values() ?? []).filter(s => !query ||
    [s.artist, s.album, s.title].some(v => v.toLowerCase().includes(query))) : [], [scan.hidden, hidden, query]);
  const rows = useMemo(() => {
    const items: ReviewRow[] = [];
    if (hidden) return entries.slice(0, limit).map((entry): ReviewRow => ({ kind: 'hidden', key: entry.id, entry }));
    for (const plan of matches.slice(0, limit)) {
      const open = expanded === plan.id;
      items.push({kind:'group', key: 'group:' + plan.id, plan, open});
      if (!open) continue;
      for (const song of plan.songs) items.push({kind:'song', key:'song:' + song.id, plan, song, last: versions && song === plan.songs.at(-1)});
      if (!versions) items.push({kind:'action', key: 'action:' + plan.id, plan});
    }
    return items;
  }, [hidden, entries, matches, expanded, limit, versions]);
  const { targets, count, bytes } = useMemo(() => {
    const targets = matches.filter(p => p.remove.length);
    const count = targets.reduce((sum, p) => sum + p.remove.length, 0);
    const bytes = downloads ? targets.reduce((sum, p) => sum + p.bytes, 0) : 0;
    return { targets, count, bytes };
  }, [matches, downloads]);
  const total = hidden ? entries.length : matches.length;
  const ask = (next: DuplicateAction) => {
    stopDuplicateAudition();
    setPending({ token: scan.token, action: next });
  };
  const clean = (selection: DuplicatePlan[]) => ask({ mode: downloads ? 'remove' : 'hide', plans: selection });
  function keep(plan: DuplicatePlan, song: Song) {
    const updated = toggleCopy(plan, song.id);
    if (!updated) return useToast.getState().show(t('Keep at least one copy in this group.'));
    const next = new Map(choices);
    next.set(plan.id, updated);
    setReview({ token: scan.reviewKey, choices: next });
  }
  function reset() { setReview(undefined); setFilter(''); expand(undefined); setLimit(firstPage); setPending(undefined); }
  const confirmCount = !action ? 0 : action.mode === 'restore' ? action.copies.length : action.plans.reduce((n, p) => n + p.remove.length, 0);
  const decision = action?.mode === 'remove' ? t('Remove {n} downloaded copies?', {n: confirmCount}) :
    action?.mode === 'restore' ? t('Restore {n} songs?', {n: confirmCount}) : t('Hide {n} duplicate copies?', {n: confirmCount});
  const explanation = downloads ? t('Only RenaSongs downloads can be removed. Shared files and queued tracks are protected. At least one separate download is kept per group.') :
    hidden ? t('Hidden only in the Songs list. Albums, playlists and the original files stay intact.') :
    versions ? t('Different titles or durations may indicate live recordings, remasters or edits. Preview only.') :
    t('Matches use the same song title, artist and two-second duration bucket. Review before hiding. Original files are kept.');
  return <SettingsPage title={t('Duplicate songs')} headerAction={
    <Pressable accessibilityRole="button" accessibilityLabel={t('Scan again')} style={styles.icon}
      disabled={busy || scan.loading} onPress={() => { reset(); scan.refresh(); }}>
      <Icon name="refresh-outline" size={22} color={busy || scan.loading ? theme.textMuted : theme.accent} />
    </Pressable>}>
    <DuplicateAuditionProvider sessionKey={expanded} disabled={busy || !!action}>
      <ReviewList key={mode} data={rows} keyExtractor={item => item.key} initialNumToRender={10}
        maxToRenderPerBatch={8} windowSize={5} onScroll={dockScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: bottom + spacing.xl }}
        ListHeaderComponent={<View style={styles.stack}>
          <View style={styles.tabs}>
            {(Object.keys(modes) as DuplicateScope[]).filter(v => v !== 'downloads' || server).map(v =>
              <Pressable key={v} accessibilityRole="tab" accessibilityState={{selected: v === mode}} style={[styles.tab, v === mode && styles.current]}
                onPress={() => { if (v !== mode) { reset(); setTab(v); } }}>
                <Text style={[styles.tabText, v === mode && styles.chosen]}>{t(modes[v])}</Text>
              </Pressable>)}
          </View>
          {visibleTask && <SettingsGroup>
            <SettingRow icon={busy ? 'hourglass-outline' : visibleTask.status === 'finished' && visibleTask.succeeded === visibleTask.total ? 'checkmark-circle-outline' : 'information-circle-outline'}
              label={busy ? t('Processing {done} of {total}', { done:visibleTask.done, total:visibleTask.total }) :
                visibleTask.status === 'cancelled' ? t('Cancelled · {n} updated', {n:visibleTask.succeeded}) :
                visibleTask.status === 'failed' ? t('Cleanup interrupted · {n} updated', {n:visibleTask.succeeded}) :
                visibleTask.mode === 'restore' ? t('Restored {n} songs', {n:visibleTask.succeeded}) :
                visibleTask.mode === 'hide' ? t('Hidden {n} copies', {n:visibleTask.succeeded}) : t('Removed {n} downloads', {n:visibleTask.succeeded})}
              description={!busy && visibleTask.succeeded < visibleTask.total ? t('{n} unchanged. Refresh to review the remaining copies.', {n:visibleTask.total-visibleTask.succeeded}) : undefined}
              right={busy ? t('Cancel') : t('Dismiss')} onPress={busy ? cancelCleanup : dismissCleanup} />
          </SettingsGroup>}
          {(query || (hidden ? scan.hidden?.size ?? 0 : plans.length) > 6) && <View style={styles.search}>
            <Icon name="search-outline" size={18} color={theme.textSecondary} />
            <TextInput style={styles.input} value={filter} maxLength={128} placeholder={t('Song, artist or album')} placeholderTextColor={theme.textSecondary}
              onChangeText={value => { setFilter(value); setLimit(firstPage); }} />
            {!!filter && <Pressable style={styles.icon} accessibilityLabel={t('Clear')} onPress={() => setFilter('')}>
              <Icon name="close-circle" size={20} color={theme.textSecondary} /></Pressable>}
          </View>}
          {canChoose && !scan.error && !scan.loading && !!plans.length &&
            <SettingsGroup title={t('Duplicate overview')} help={explanation}>
              <View style={styles.summary}>
                <Metric label={t('Duplicate groups')} value={String(total)} />
                <Metric label={t(downloads ? 'To remove' : 'To hide')} value={String(count)} />
                {downloads && <Metric label={t('Estimated savings')} value={bytes || !count ? formatBytes(bytes) : '—'} />}
              </View>
              <SelectList<DuplicateStrategy> label={t('Prefer to keep')} disabled={disabled} options={[
                {value:'quality',label:t('Best quality')}, {value:'bitrate',label:t('Highest bitrate')},
                {value:'size',label:t('Largest file')}, {value:'newest',label:t('Most recently added')},
              ]} value={strategy} onChange={value => { if (value !== strategy) { setStrategy(value); setReview(undefined); } }} />
              <SettingRow icon={downloads ? 'trash-outline' : 'eye-off-outline'} destructive={downloads}
                label={t(downloads ? 'Remove selected downloads ({n})' : 'Hide selected copies ({n})', {n:count})} disabled={disabled || !count}
                onPress={() => clean(targets)} />
            </SettingsGroup>}
          {hidden && !!entries.length && <SettingRow icon="eye-outline" label={t('Restore all shown ({n})', {n:entries.length})} disabled={busy}
            onPress={() => ask({mode:'restore',copies:entries})} />}
          <Text style={styles.note}>{scan.libraryTask ? t('Finish the library download before removing copies.') : explanation}</Text>
          {scan.loading && <View style={styles.status}><ActivityIndicator color={theme.accent} /><Text style={styles.note}>
            {scan.count ? t('Reading library: {n} songs', {n:scan.count}) : t('Checking for duplicates…')}
          </Text></View>}
          {scan.error && <SettingRow icon="refresh-outline" label={t('Scan again')} description={t('Could not read the music catalogue. Try refreshing.')} onPress={scan.refresh} />}
          {!scan.error && !scan.loading && !!total && <View style={styles.reviewHeader}>
            <Text style={settingsStyles.groupSectionTitle}>
              {hidden ? t('Hidden songs') : versions ? t('Other versions') : t('Review copies')} · {total}
            </Text>
            {!!choices.size && <Pressable accessibilityRole="button" disabled={disabled} hitSlop={8} onPress={() => setReview(undefined)}>
              <Text style={styles.reset}>{t('Reset to recommendations')}</Text>
            </Pressable>}
          </View>}
        </View>}
        ListEmptyComponent={!scan.loading && !scan.error ? <View style={styles.empty}>
          <Icon name={query ? 'search-outline' : 'checkmark-circle-outline'} size={38} color={theme.textSecondary} />
          <Text style={styles.message}>{query ? t('No matching songs') : hidden ? t('No hidden songs') : versions ? t('No other versions found') : t('No duplicate candidates found')}</Text>
        </View> : null}
        ListFooterComponent={total > limit ? <View style={styles.more}><SettingRow icon="add-circle-outline" label={t('Show more ({n} remaining)', {n:total-limit})} onPress={() => setLimit(limit + firstPage)} /></View> : null}
        renderItem={({item}) => <DuplicateSongRow row={item} downloads={downloads} readOnly={versions} disabled={disabled} newest={strategy==='newest'}
          onExpand={expand} onClean={plan => clean([plan])} onKeep={keep} onRestore={entry => ask({mode:'restore',copies:[entry]})} />} />
    </DuplicateAuditionProvider>
    <Dialog visible={!!action} title={decision} messageColor={theme.text} destructive={action?.mode === 'remove'}
      message={action?.mode === 'remove' ? t('Only selected offline files in this app will be removed. The server library will not change. You can download them again.') :
        action?.mode === 'restore' ? t('The selected songs will reappear in the Songs list.') :
        t('This only hides copies from the Songs list. You can restore them here under Hidden songs. No files will be deleted.')}
      confirmLabel={action?.mode === 'remove' ? t('Remove downloads') : action?.mode === 'restore' ? t('Restore') : t('Hide copies')}
      onCancel={() => setPending(undefined)} onConfirm={() => {
        setPending(undefined);
        if (action && !busy) void startCleanup(scan.scope, action);
      }} />
  </SettingsPage>;
}

function Metric({label, value}: {label:string;value:string}) {
  return <View style={styles.metric}><Text style={styles.value} adjustsFontSizeToFit numberOfLines={1}>{value}</Text><Text style={styles.caption}>{label}</Text></View>;
}

const styles = themed(theme => ({
  icon:{width:44,height:44,alignItems:'center',justifyContent:'center'},
  stack:{gap:spacing.md,paddingTop:spacing.sm},
  reviewHeader:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:30},
  reset:{color:theme.accent,fontWeight:'500',fontSize:fontSize.sm,paddingHorizontal:spacing.sm},
  tabs:{flexDirection:'row',padding:3,borderRadius:radius.lg,backgroundColor:theme.surface},
  tab:{flex:1,minHeight:42,justifyContent:'center',paddingHorizontal:3,paddingVertical:6,borderRadius:radius.lg-3},
  current:{backgroundColor:theme.surfaceHighlight},
  tabText:{fontSize:13,fontWeight:'500',textAlign:'center',color:theme.textSecondary},
  chosen:{fontWeight:'700',color:theme.text},
  summary:{flexDirection:'row',paddingVertical:spacing.lg,paddingHorizontal:spacing.sm},
  metric:{flex:1,alignItems:'center',gap:spacing.xs},
  value:{fontSize:26,fontWeight:'700',fontVariant:['tabular-nums'],color:theme.text},
  caption:{fontSize:13,color:theme.textSecondary,textAlign:'center'},
  note:{color:theme.textSecondary,fontSize:13,lineHeight:19,paddingHorizontal:spacing.sm},
  status:{flexDirection:'row',alignItems:'center',padding:spacing.md},
  message:{color:theme.textSecondary,fontSize:fontSize.md,textAlign:'center'},
  empty:{alignItems:'center',paddingVertical:spacing.xxl,gap:spacing.md},
  more:{paddingTop:spacing.md},
  search:{backgroundColor:theme.surface,flexDirection:'row',alignItems:'center',paddingHorizontal:spacing.md,borderRadius:radius.lg},
  input:{flex:1, minHeight:46, paddingHorizontal:spacing.sm,color:theme.text,fontSize:fontSize.md},
}));
