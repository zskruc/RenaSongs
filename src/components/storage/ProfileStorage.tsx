import { Paths } from 'expo-file-system';
import { useIsFocused, useRouter } from 'expo-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { Dialog } from '@/components/Dialog';
import { SettingRow, SettingsGroup } from '@/components/SettingsUI';
import { songsLabel, useT } from '@/i18n';
import { appStorageParts, appStorageTotal, type StorageParts } from '@/lib/appStorage';
import { formatBytes } from '@/lib/format';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { primaryUrl } from '@/lib/serverUrls';
import { StorageBudgets } from './StorageBudgets';
import { inspectLibraryHealth } from '@/lib/storage/libraryHealth';
import { inspectMirrorArtwork } from '@/lib/storage/coverAudit';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { songCacheDir } from '@/store/songCache';
import { activeServerDir, cleanDownloadTemporaries, inspectDownloadFiles, useDownloads } from '@/store/downloads';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

/** Disk space (total and free), or null if the system doesn't expose it. */
function diskSpace(): { total: number; free: number } | null {
  try {
    const total = Paths.totalDiskSpace;
    const free = Paths.availableDiskSpace;
    if (total > 0 && free >= 0) return { total, free };
  } catch {
    // a platform that does not support it, say
  }
  return null;
}

/** Color dot + label with size, for the bar legend. */
function LegendItem({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>
        {label} · {value}
      </Text>
    </View>
  );
}

/** Color of the "other" segment (what the rest of the device occupies). */
const OTHER_COLOR = '#7a7a7a';

const styles = themed((colors) => ({
  storageBody: { padding: spacing.lg },
  bar: {
    flexDirection: 'row',
    height: 10,
    borderRadius: radius.pill,
    overflow: 'hidden',
    marginTop: spacing.xs,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.lg,
    rowGap: spacing.xs,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  legendDot: { width: 8, height: 8, borderRadius: radius.pill },
  legendText: { color: colors.textSecondary, fontSize: fontSize.xs },
}));

type Options = { refreshKey?: number; removeLabel?: string; songLimit?: ReactNode };
type Report = {
  files: Record<string, string>;
  music?: Awaited<ReturnType<typeof inspectDownloadFiles>>;
  covers?: Awaited<ReturnType<typeof inspectMirrorArtwork>>;
  health: Awaited<ReturnType<typeof inspectLibraryHealth>>;
};
type Confirmation = { files: Record<string, string>; kind: 'music' | 'temporary'; message: string };

export function ProfileStorage(props: Options) {
  const focused = useIsFocused();
  const [epoch, setEpoch] = useState(0);
  // A -> B -> A in one render must invalidate the first confirmation too.
  useEffect(() => useAuthStore.subscribe((next, before) => {
    if (next.auth !== before.auth || next.offlineSource !== before.offlineSource
      || next.offline !== before.offline || next.autoOffline !== before.autoOffline)
      setEpoch(n => n + 1);
  }), []);
  const profile = profileScopeId();
  if (!focused || profile === 'default') return null;
  return <StorageDetails key={epoch + '/' + profile} profile={profile} {...props} />;
}

function StorageDetails({ profile, refreshKey, removeLabel, songLimit }: Options & { profile: string }) {
  const { accent } = useTheme();
  const t = useT(), router = useRouter(), toast = useToast(s => s.show);
  const language = useSettings(s => s.language);
  const auth = useAuthStore(s => s.auth);
  const current = useMemo(() => captureLyricOwner(profile), [profile]);
  const files = useDownloads(s => s.files);
  const ready = useDownloads(s => s.catalogReady);
  const hydrated = useDownloads(s => s.hydrated);
  const [refresh, setRefresh] = useState(0);
  const [parts, setParts] = useState<StorageParts | null>();
  const [report, setReport] = useState<Report>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const count = Object.keys(files).length;
  const disk = useMemo(() => parts ? diskSpace() : null, [parts]);
  const total = parts ? appStorageTotal(parts) : 0;
  const audit = report?.files === files && (!auth || ready) ? report : undefined;
  const inspecting = useRef(0);
  useEffect(() => () => { inspecting.current++; }, []);
  const owner = useMemo(() => {
    if (!auth) return t('Local music');
    try { return auth.username + ' · ' + new URL(primaryUrl(auth)).host; }
    catch { return auth.username; }
  }, [auth, t]);

  // A snapshot on entry or explicit refresh. Do not start a recursive disk
  // measurement for every completed track during a bulk download.
  useEffect(() => {
    let active = true;
    const valid = () => active && current();
    void Promise.resolve().then(async () => {
      if (!valid()) return;
      setParts(undefined);
      setReport(undefined);
      const value = await appStorageParts(profile, valid);
      if (valid()) setParts(value);
    }).catch(() => { if (valid()) setParts(null); });
    return () => { active = false; };
  }, [profile, current, refresh, refreshKey]);

  async function run(action: () => Promise<void>, error: string) {
    if (!current() || running.current) return;
    running.current = true;
    setBusy(true);
    try { await action(); }
    catch { if (current()) toast(error); }
    finally { running.current = false; setBusy(false); }
  }

  function inspect() {
    setReport(undefined);
    void run(async () => {
      const token = ++inspecting.current;
      const valid = () => token === inspecting.current && current() &&
        (!auth || (files === useDownloads.getState().files && useDownloads.getState().catalogReady));
      const [music, covers, health] = await Promise.all([
        auth ? inspectDownloadFiles(valid) : undefined, auth ? inspectMirrorArtwork(profile, valid) : undefined,
        inspectLibraryHealth(profile, valid, auth ? { dir: activeServerDir(), cacheDir: songCacheDir(auth) }
          : useAuthStore.getState().offlineSource),
      ]);
      if (valid()) setReport({ files, music, covers, health });
    }, t('Could not check these files. Try again when downloads have stopped.'));
  }

  function askCleanup(music: NonNullable<Report['music']>) {
    setConfirmation({ kind: 'temporary', files,
      message: t('Clear unused download fragments older than 72 hours for {name}? Found {count} files ({size}).', {
        name: owner, count: music.temporary, size: formatBytes(music.temporaryBytes),
      }),
    });
  }

  function askDelete() {
    void run(async () => {
      const bytes = await useDownloads.getState().usageBytes();
      if (!current()) return;
      if (files !== useDownloads.getState().files) return toast(t('Downloads changed. Review them and try again.'));
      setConfirmation({
        kind: 'music', files,
        message: t('Delete {count} downloaded songs (about {size}) for {name}? This stops music downloads and removes automatic download playlists. Your own playlists, podcasts, other profiles and original files are kept.', {
          name: owner, count, size: formatBytes(bytes),
        }),
      });
    }, t('Could not measure downloads. Try again.'));
  }

  function confirm() {
    const target = confirmation;
    setConfirmation(undefined);
    if (!target || !current()) return;
    if (!ready || target.files !== useDownloads.getState().files) {
      toast(t('Downloads changed. Review them and try again.'));
      return;
    }
    void run(async () => {
      try {
        if (target.kind === 'music') {
          await useDownloads.getState().clearAll(target.files);
          if (current()) toast(t('Downloads deleted'));
        } else {
          const removed = await cleanDownloadTemporaries(current);
          if (current()) toast(t('Removed {count} temporary files.', { count: removed }));
        }
      } finally {
        if (current()) setRefresh(n => n + 1);
      }
    }, t('Cleanup incomplete. Review storage and try again.'));
  }

  return (
    <>
      <SettingsGroup title={t('Storage used')}>
        <SettingRow label={owner} description={t('Managed files for this profile. Shared data and original music files are excluded.')}
          right={parts ? formatBytes(total) : parts === null ? t('Unavailable') : '…'} />
        {disk && parts && (
          <View style={styles.storageBody}>
            <View style={styles.bar}>
              <View style={{ flex: Math.max(0, disk.total - disk.free - total) / disk.total, backgroundColor: OTHER_COLOR }} />
              <View style={{ flex: total / disk.total, backgroundColor: accent }} />
              <View style={{ flex: disk.free / disk.total, backgroundColor: colors.surfaceHighlight }} />
            </View>
            <View style={styles.legend}>
              <LegendItem color={OTHER_COLOR} label={t('Other')} value={formatBytes(Math.max(0, disk.total - disk.free - total))} />
              <LegendItem color={accent} label={t('This profile')} value={formatBytes(total)} />
              <LegendItem color={colors.surfaceHighlight} label={t('Free')} value={formatBytes(disk.free)} />
            </View>
          </View>
        )}
        {parts && (
          <>
            {auth && <SettingRow label={t('Downloads and index')} right={formatBytes(parts.downloads)}
              description={ready ? songsLabel(count, language) : undefined} />}
            {auth && <SettingRow label={t('Song cache')} right={formatBytes(parts.cache)}
              chevron onPress={() => router.push('/settings/cache')} />}
            <SettingRow label={t('Podcast storage')} right={formatBytes(parts.podcasts)}
              chevron onPress={() => router.push('/settings/podcast-storage')} />
            <SettingRow label={auth ? t('Offline library') : t('Local library index')}
              description={auth ? t('Library metadata copy') : undefined}
              right={formatBytes(parts.library)} />
            {auth && <SettingRow label={t('Offline library covers')} right={formatBytes(parts.offlineArtwork)} />}
            <SettingRow label={t('Lyrics and local metadata')} right={formatBytes(parts.documents)} />
            <SettingRow label={t('Custom artwork')} right={formatBytes(parts.customArtwork)} />
            {auth && <SettingRow label={t('Pending changes')} right={formatBytes(parts.outbox)} />}
            <SettingRow label={t('Shared lyric and radio caches')}
              description={`${t('Lyrics')} · ${formatBytes(parts.shared.lyrics)}\n${t('Radio station art')} · ${formatBytes(parts.shared.radioCovers)}\n${t('Excluded from the profile total.')}`} />
            <SettingRow label={t('Playlist covers')} right={formatBytes(parts.shared.playlistCovers)}
              description={t('Excluded from the profile total.')} />
          </>
        )}
        <SettingRow label={t('Refresh storage usage')} icon="refresh-outline" disabled={busy || parts === undefined}
          onPress={() => setRefresh(n => n + 1)} />
      </SettingsGroup>
      <StorageBudgets profile={profile} current={current} songLimit={songLimit} busy={busy} run={run}
        refresh={() => setRefresh(n => n + 1)} />
      <SettingsGroup title={t('Library health')}>
        <SettingRow label={t('Duplicate songs')} chevron onPress={() => router.push('/settings/duplicates')} disabled={busy} />
        {auth && !ready ? (
          <SettingRow label={hydrated ? t('Retry loading the download index') : t('Loading download index…')}
            disabled={!hydrated || busy} onPress={() => void run(() => useDownloads.getState().hydrate(), t('Download index unavailable'))} />
        ) : (
          <>
            <SettingRow label={auth ? t('Check downloads and offline covers') : t('Check local music')} icon="search-outline"
              description={t('Report missing and unindexed files without deleting anything.')}
              disabled={busy} onPress={inspect} />
            {audit && (
              <>
                <SettingRow label={t('Index checks')} description={t('Checked {checked} · Failed {failed} · Skipped {skipped}', {
                  checked: audit.health.indexes, failed: audit.health.failed, skipped: audit.health.skipped,
                })} />
                <SettingRow label={t('Music files checked')} right={String(audit.health.checked)}
                  description={t('Abnormal size or path {bad} · Unverified {unknown}', {
                    bad: audit.health.abnormal, unknown: audit.health.unreadable,
                  })} />
                <SettingRow label={t('Invalid index entries')} right={String(audit.health.invalidRows)} />
                <SettingRow label={t('Repeated file references')} right={String(audit.health.shared)} />
                {!auth && <SettingRow label={t('Missing files')} right={String(audit.health.missing)} />}
                {audit.music && audit.covers && (
                  <>
                    <SettingRow label={t('Missing files')} description={t('Music {songs} · Covers {covers}', {
                      songs: audit.music.missing, covers: audit.covers.missing,
                    })} />
                    <SettingRow label={t('Unindexed files')} description={t('Music {songs} · Covers {covers}', {
                      songs: audit.music.unindexed, covers: audit.covers.unindexed,
                    })} />
                    <SettingRow label={t('Pending file deletions')} right={String(audit.music.pendingDeletes)} />
                    <SettingRow label={t('Old download fragments')} right={formatBytes(audit.music.temporaryBytes)}
                      description={t('Only unused temporary files older than 72 hours.')} />
                    {audit.music.temporary > 0 && (
                      <SettingRow label={t('Remove old download fragments')} disabled={busy} destructive
                        onPress={() => { if (audit.music) askCleanup(audit.music); }} />
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </SettingsGroup>
      {auth && ready && count > 0 && removeLabel && (
        <SettingsGroup title={t('Download maintenance')}>
          <SettingRow icon="trash-outline" label={removeLabel}
            description={t('Downloaded music for {name} only.', { name: owner })}
            disabled={busy} destructive onPress={askDelete} />
        </SettingsGroup>
      )}
      <Dialog visible={!!confirmation && current()}
        title={confirmation?.kind === 'music' ? t('Delete downloaded music?') : t('Remove old download fragments')}
        message={confirmation?.message ?? ''} confirmLabel={t('Delete')} destructive
        onCancel={() => setConfirmation(undefined)} onConfirm={confirm} />
    </>
  );
}
