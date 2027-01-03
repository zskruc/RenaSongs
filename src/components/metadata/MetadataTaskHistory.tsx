import { router } from 'expo-router';
import { memo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { SettingRow, SettingsGroup, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import type { BulkMetadataJob } from '@/lib/metadata/bulkJobDb';
import { metadataJobSummary, type MetadataJob } from '@/lib/metadata/jobs';
import { metadataOperation } from '@/lib/metadata/repository';
import { metadataRunIsBusy } from '@/lib/metadata/runLock';
import { useMetadataBulk } from '@/store/metadataBulk';
import { useMetadataScraping } from '@/store/metadataScraping';
import { useToast } from '@/store/toast';
import { useTheme } from '@/theme';

type Task = BulkMetadataJob | MetadataJob;
const PREVIEW_COUNT = 3;

function currentStore(job: Task) {
  const state = 'counts' in job ? useMetadataBulk.getState() : useMetadataScraping.getState();
  return state.jobs.some((item) => item.id === job.id && item.createdAt === job.createdAt) ? state : undefined;
}

// resume() settles when the worker finishes. Remount only this control on
// status changes so that Pause is available as soon as the worker starts.
function TaskControl({ job }: { job: Task }) {
  const t = useT(), palette = useTheme();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const pause = job.status === 'running';
  const change = async () => {
    const store = currentStore(job);
    if (pending.current || !store || store.jobs.find((item) => item.id === job.id)?.status !== job.status) return;
    if (!pause && metadataRunIsBusy()) {
      useToast.getState().show(t('A metadata task is already running'));
      return;
    }
    pending.current = true;
    setBusy(true);
    const owner = metadataOperation();
    try {
      if (pause) await store.stop(job.id);
      else await store.resume(job.id);
    } catch {
      if (owner.current()) useToast.getState().show(t('Could not complete this action. Existing progress was kept.'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <Pressable accessibilityRole="button" accessibilityLabel={t(pause ? 'Pause task' : 'Resume task')}
    accessibilityHint={job.title} accessibilityState={{ busy, disabled: busy }} disabled={busy}
    style={({ pressed }) => [styles.control, pressed && styles.pressed]} onPress={() => void change()}>
    {busy ? <ActivityIndicator color={palette.accent} /> : <View style={[styles.circle, { backgroundColor: palette.surfaceHighlight }]}>
      <Icon name={pause ? 'pause' : 'play'} size={16} color={palette.accent} />
    </View>}
  </Pressable>;
}

const TaskRow = memo(function TaskRow({ job }: { job: Task }) {
  const t = useT(), palette = useTheme();
  const bulk = 'counts' in job;
  const summary = bulk
    ? { completed: job.counts.processed, total: job.counts.queued, review: job.counts.needsReview, failed: job.counts.failed }
    : metadataJobSummary(job);
  const { completed, total, review, failed } = summary;
  const scanning = bulk && !job.enumerationDone;
  const actionable = job.status === 'running' || (job.status === 'paused' && (bulk || completed < total));
  const detail = [
    t(job.status), scanning ? t('Scanned {n} songs', { n: job.counts.scanned }) : `${completed}/${total}`,
    review > 0 && t('{n} need review', { n: review }), failed > 0 && t('{n} failed::metadata', { n: failed }),
  ].filter(Boolean).join(' · ');
  const open = () => {
    if (currentStore(job)) router.push({ pathname: bulk ? '/metadata/bulk-task' : '/metadata/task', params: { id: job.id } });
  };
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel={job.title} accessibilityValue={{ text: detail }}
      onPress={open} style={({ pressed }) => [styles.details, pressed && styles.pressed]}>
      <View style={styles.content}>
        <Text numberOfLines={1} style={settingsStyles.rowLabel}>{job.title}</Text>
        <Text style={settingsStyles.rowDescription}>{detail}</Text>
        {actionable && !scanning && total > 0 ? <View style={[styles.track, { backgroundColor: palette.surfaceHighlight }]}>
          <View style={[styles.fill, { backgroundColor: palette.accent, width: `${Math.min(100, 100 * completed / total)}%` }]} />
        </View> : null}
      </View>
      {!actionable ? <Icon name="chevron-forward" size={15} color={palette.textMuted} /> : null}
    </Pressable>
    {actionable ? <TaskControl key={job.status} job={job} /> : null}
  </View>;
});

// Keep per-song progress publications out of the settings screen. The stores
// own loading, checkpoints and account fences. This view never starts a job.
export const MetadataTaskHistory = memo(function MetadataTaskHistory() {
  const t = useT();
  const bulk = useMetadataBulk((state) => state.jobs);
  const single = useMetadataScraping((state) => state.jobs);
  const bulkReady = useMetadataBulk((state) => state.ready);
  const ready = useMetadataScraping((state) => state.ready);
  const loadFailed = useMetadataBulk((state) => state.error === 'Could not load metadata tasks');
  const [expanded, setExpanded] = useState(false);
  const jobs: Task[] = [...bulk, ...single].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
  const shown = expanded ? jobs : jobs.slice(0, PREVIEW_COUNT);
  return <SettingsGroup compact title={t('Recent metadata tasks')}>
    {loadFailed && <SettingRow label={t('Could not load metadata tasks')} right={t('Retry')}
      onPress={() => void useMetadataBulk.getState().hydrate(true)} />}
    {!loadFailed && !jobs.length && ready && bulkReady && <SettingRow label={t('No metadata tasks yet')} icon="time-outline" />}
    {shown.map((job) => <TaskRow key={('counts' in job ? 'bulk:' : 'single:') + job.id} job={job} />)}
    {jobs.length > PREVIEW_COUNT && <SettingRow expanded={expanded}
      label={expanded ? t('Show less') : t('Show all {n}', { n: jobs.length })} onPress={() => setExpanded((open) => !open)} />}
  </SettingsGroup>;
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  details: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 16 },
  content: { flex: 1, minWidth: 0 },
  track: { height: 4, marginTop: 7, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  control: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginEnd: 8 },
  circle: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
});
