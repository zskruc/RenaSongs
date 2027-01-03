import { Paths } from 'expo-file-system';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { getCatalogSongPage } from '@/api/data';
import { Dialog } from '@/components/Dialog';
import { SettingRow } from '@/components/SettingsUI';
import { songsLabel, useT } from '@/i18n';
import { transcodeTarget } from '@/lib/audioQuality';
import { discardLibraryPreview, stageLibraryPage, type LibraryDownload } from '@/lib/downloadsDb';
import { formatBytes } from '@/lib/format';
import { collectCatalogPages } from '@/lib/musicToolsCatalog';
import { useAuthStore } from '@/store/auth';
import { LIBRARY_DISK_RESERVE, serverDir, useDownloads } from '@/store/downloads';
import { useLibraries } from '@/store/libraries';
import { useNetworkType } from '@/store/networkType';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';

type Preview = { plan: LibraryDownload; bytes: number; unknown: boolean; current: () => boolean };

export function WholeLibraryDownload() {
  const t = useT();
  const router = useRouter();
  const toast = useToast((s) => s.show);
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const lang = useSettings((s) => s.language);
  const hydrated = useDownloads((s) => s.hydrated);
  const task = useDownloads((s) => s.libraryTask);
  const work = useRef<{ dir: string; token: string } | null>(null);
  const [preview, setPreview] = useState<Preview>();
  const [scanned, setScanned] = useState<number>();
  const [busy, setBusy] = useState(false);
  const manager = () => router.push('/settings/download-manager');

  function discard() {
    const job = work.current;
    work.current = null;
    if (job) void discardLibraryPreview(job.dir, job.token).catch(() => {});
  }

  useEffect(() => () => discard(), []);

  function stop() {
    discard();
    setScanned(undefined);
    setPreview(undefined);
    setBusy(false);
  }

  async function scan() {
    if (!auth || work.current) return;
    const { downloadBitRate, downloadLosslessOnly, downloadWifiOnly } = useSettings.getState();
    if (downloadWifiOnly && useNetworkType.getState().cellular) return toast(t('Connect to Wi-Fi to download'));
    const folders = useLibraries.getState().disabled;
    const job = { dir: serverDir(auth), token: `${Date.now()}-${Math.random()}` };
    const current = () => work.current === job && useAuthStore.getState().auth === auth && !useAuthStore.getState().offline
      && useLibraries.getState().disabled === folders && useDownloads.getState().hydrated
      && useSettings.getState().downloadBitRate === downloadBitRate && useSettings.getState().downloadLosslessOnly === downloadLosslessOnly
      && !(useSettings.getState().downloadWifiOnly && useNetworkType.getState().cellular);
    work.current = job;
    setScanned(0);
    let seq = 0, bytes = 0, total = 0, unknown = false;
    try {
      await collectCatalogPages(getCatalogSongPage, current, (n) => { if (current()) setScanned(n); }, async (songs) => {
        const { files } = useDownloads.getState();
        const missing = songs.filter((s) => !files[s.id] && !s.localUri && !s.url && !s.podcastChannelId);
        if (!missing.length) return;
        for (const song of missing) {
          const kbps = transcodeTarget(song, downloadBitRate, '', downloadLosslessOnly).bitRate || song.bitRate;
          if (song.duration && song.duration > 0 && kbps && kbps > 0) bytes += 125 * song.duration * kbps;
          else unknown = true;
        }
        total += missing.length;
        await stageLibraryPage(job.dir, job.token, seq++, missing, current);
      });
      if (!current()) throw new Error('Library changed');
      if (!total) { stop(); toast(t('No new songs to download')); return; }
      const free = Paths.availableDiskSpace;
      if (free < bytes + LIBRARY_DISK_RESERVE) {
        stop();
        toast(t('Not enough space. Free up storage and try again.'));
        return;
      }
      setPreview({ plan: { token: job.token, total, completed: 0 }, bytes, unknown, current });
    } catch {
      if (work.current === job) { stop(); toast(t('Could not prepare the library download')); }
    }
  }

  async function confirm() {
    if (!auth || !preview || busy || !work.current) return;
    const job = work.current;
    setBusy(true);
    setPreview(undefined);
    try {
      if (!preview.current() || Paths.availableDiskSpace < preview.bytes + LIBRARY_DISK_RESERVE
        || !await useDownloads.getState().startLibrary(auth, preview.plan)) throw new Error('Plan expired');
      if (work.current === job) {
        work.current = null;
        stop();
        manager();
      }
    } catch {
      if (work.current === job) { stop(); toast(t('Could not prepare the library download')); }
    }
  }

  return <>
    <SettingRow label={t('Download entire library')} icon="cloud-download-outline"
      disabled={busy || (!task && (!auth || offline || !hydrated))}
      description={task ? t('View progress in the download manager')
        : scanned != null ? t('Checked {n} songs. Tap to cancel.', { n: scanned })
        : t('Check enabled libraries and estimate space before downloading missing songs.')}
      onPress={task ? manager : scanned != null ? stop : () => void scan()} />
    <Dialog visible={!!preview} title={t('Download entire library')}
      message={preview ? (preview.bytes ? t('{songs} will be saved to this device (about {size}).', {
        songs: songsLabel(preview.plan.total, lang), size: formatBytes(preview.bytes),
      }) : t('{songs} will be saved to this device.', { songs: songsLabel(preview.plan.total, lang) })) + (preview.unknown ? '\n' + t('Some songs have no size estimate and need additional space.') : '') : undefined}
      confirmLabel={t('Download')} onCancel={stop} onConfirm={() => void confirm()} />
  </>;
}
