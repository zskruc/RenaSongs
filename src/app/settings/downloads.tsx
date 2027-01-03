/**
 * Settings › Downloads: quality, Wi-Fi only, used space (with visual
 * disk bar, Spotify-style) and full clear. Brings together what previously
 * lived split between "Quality & playback" and "Library". Offline, everything
 * about downloading is greyed out rather than taken away (#114): it needs a
 * server, but it is still where you left it. Used space and delete keep
 * working, since freeing space needs no network.
 */
import { DockScrollView } from '@/components/DockScrollView';
import { ProfileStorage } from '@/components/storage/ProfileStorage';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { WholeLibraryDownload } from '@/components/WholeLibraryDownload';
import {
  SelectList,
  SettingRow,
  SettingsGroup,
  SettingsPage,
  settingsStyles,
  SwitchList,
} from '@/components/SettingsUI';
import { songsLabel, useT } from '@/i18n';
import { formatBytes } from '@/lib/format';
import { useAuthStore } from '@/store/auth';
import { repairOfflineArtwork, serverDir, useDownloads, type OfflineArtworkMode } from '@/store/downloads';
import {
  BITRATE_OPTIONS,
  DOWNLOAD_CONCURRENCY_OPTIONS,
  SONG_CACHE_LIMITS_GB,
  TRANSCODE_FORMATS,
  useSettings,
} from '@/store/settings';
import { cacheBytes, useSongCache } from '@/store/songCache';
import { useToast } from '@/store/toast';
import { useTheme } from '@/theme';

export default function DownloadsSettings() {
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const t = useT();
  const router = useRouter();
  const toast = useToast((s) => s.show);
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const lang = useSettings((s) => s.language);
  const downloadBitRate = useSettings((s) => s.downloadBitRate);
  const setDownloadBitRate = useSettings((s) => s.setDownloadBitRate);
  const downloadFormat = useSettings((s) => s.downloadFormat);
  const setDownloadFormat = useSettings((s) => s.setDownloadFormat);
  const downloadLosslessOnly = useSettings((s) => s.downloadLosslessOnly);
  const setDownloadLosslessOnly = useSettings((s) => s.setDownloadLosslessOnly);
  const downloadConcurrency = useSettings((s) => s.downloadConcurrency);
  const setDownloadConcurrency = useSettings((s) => s.setDownloadConcurrency);
  const downloadWifiOnly = useSettings((s) => s.downloadWifiOnly);
  const setDownloadWifiOnly = useSettings((s) => s.setDownloadWifiOnly);
  const autoOfflineSwitch = useSettings((s) => s.autoOfflineSwitch);
  const setAutoOfflineSwitch = useSettings((s) => s.setAutoOfflineSwitch);
  const hideUnavailableOffline = useSettings((s) => s.hideUnavailableOffline);
  const setHideUnavailableOffline = useSettings((s) => s.setHideUnavailableOffline);
  const songCache = useSettings((s) => s.songCache);
  const setSongCache = useSettings((s) => s.setSongCache);
  const songCacheBitRate = useSettings((s) => s.songCacheBitRate);
  const setSongCacheBitRate = useSettings((s) => s.setSongCacheBitRate);
  const songCacheFormat = useSettings((s) => s.songCacheFormat);
  const setSongCacheFormat = useSettings((s) => s.setSongCacheFormat);
  const songCacheLimitGb = useSettings((s) => s.songCacheLimitGb);
  const setSongCacheLimitGb = useSettings((s) => s.setSongCacheLimitGb);
  const cacheEntries = useSongCache((s) => s.entries);
  const cacheCount = Object.keys(cacheEntries).length;
  const cacheUsed = cacheBytes(cacheEntries);
  const files = useDownloads((s) => s.files);
  const [storageRefresh, setStorageRefresh] = useState(0);
  const [artworkProgress, setArtworkProgress] = useState<{ done: number; total: number } | null>(null);
  const artworkJob = useRef<symbol | null>(null);
  const count = Object.keys(files).length;
  const canCheckArtwork = !!auth && !offline && count > 0 && artworkProgress === null;

  async function checkArtwork(mode: OfflineArtworkMode) {
    if (!canCheckArtwork || artworkJob.current) return;
    const job = Symbol();
    artworkJob.current = job;
    setArtworkProgress({ done: 0, total: 0 });
    let reportedAt = 0;
    try {
      const result = await repairOfflineArtwork(mode, (value) => {
        const now = Date.now();
        if (value.done !== value.total && now - reportedAt < 250) return;
        reportedAt = now;
        setArtworkProgress(value);
      });
      if (useAuthStore.getState().auth !== auth) return;
      if (result.wifiNeeded) toast(t('Connect to Wi-Fi to download'));
      else if (result.stopped) toast(t('Artwork check stopped'));
      else toast(t('Artwork updated: {updated} · Unavailable: {failed}', { updated: result.updated, failed: result.failed }));
      if (result.updated) setStorageRefresh(n => n + 1);
    } catch {
      if (useAuthStore.getState().auth === auth) toast(t('Could not check offline artwork'));
    } finally {
      artworkJob.current = null;
      setArtworkProgress(null);
    }
  }

  return (
    <SettingsPage title={t('Downloads & offline')}>
      <DockScrollView contentContainerStyle={settingsStyles.content}>
        <SettingsGroup title={t('Download manager')}>
          <SettingRow label={t('Download manager')}
            description={t('View song progress and pause, start or cancel your download queue.')}
            icon="download-outline" chevron onPress={() => router.push('/settings/download-manager')} />
          <WholeLibraryDownload key={auth && !offline ? serverDir(auth) : 'offline'} />
          <SettingRow label={t('Bulk artwork & lyrics')}
            description={t('Cache artwork and lyrics across your entire library.')}
            icon="download-outline" chevron onPress={() => router.push('/settings/media-cache')} />
        </SettingsGroup>
        <SettingsGroup title={t('Offline artwork')}>
          <SettingRow
            label={t('Repair missing artwork')}
            description={t('Fill in missing artwork for downloaded music.')}
            icon="image-outline"
            disabled={!canCheckArtwork}
            onPress={() => void checkArtwork('missing')}
          />
          <SettingRow
            label={t('Refresh offline artwork')}
            description={t('Check for new covers on the server.')}
            icon="refresh-outline"
            disabled={!canCheckArtwork}
            onPress={() => void checkArtwork('refresh')}
          />
          {artworkProgress && <SettingRow
            label={t('Checking artwork')}
            right={artworkProgress.total > 0 ? `${artworkProgress.done} / ${artworkProgress.total}` : '…'}
          />}
        </SettingsGroup>
        {/* The first title sticks to the header (no section margin). */}
        {/* Nothing can be downloaded without a server, so offline these are
            greyed out rather than taken away: what they say still holds for the
            next download, and a setting that moves house is one you hunt for
            through every other screen (#114). A line saying as much used to
            stand here; a whole section in grey already says it, and being told
            twice reads like being talked down to (raised by @ztx-lyghters). */}
        {/* Quality first and the codec under it, as in Quality & playback:
            at "Original" the original file is downloaded and the codec has
            nothing to do, so it reads as a pair and is greyed out (#72). */}
        <SettingsGroup title={t('Downloading')}>
          <SelectList
            label={t('Download quality')}
            description={t('Applies to new downloads only.')}
            // Only "Original" is a word; the rest are a number and a unit.
            options={BITRATE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.value === 0 ? t('Original') : opt.label,
            }))}
            value={downloadBitRate}
            onChange={setDownloadBitRate}
            disabled={offline}
          />
          <SelectList
            label={t('Download codec')}
            description={
              downloadBitRate > 0
                ? t('Your server must support it.')
                : t('At “Original” quality nothing is transcoded.')
            }
            options={TRANSCODE_FORMATS.map((v) => ({
              value: v,
              label: v === '' ? t('Server default') : v.toUpperCase(),
            }))}
            value={downloadFormat}
            onChange={setDownloadFormat}
            disabled={offline || downloadBitRate === 0}
            disabledLabel={downloadBitRate === 0 ? t('Not used') : undefined}
          />
          <SwitchList
            options={[
              {
                label: t('Transcode lossless files only'),
                description: t(
                  'MP3, AAC, Opus and other lossy files are downloaded as they are. Only files like FLAC are transcoded.',
                ),
                value: downloadLosslessOnly,
                onChange: setDownloadLosslessOnly,
                disabled: offline || downloadBitRate === 0,
              },
            ]}
          />
          <SelectList
            label={t('Simultaneous downloads')}
            options={DOWNLOAD_CONCURRENCY_OPTIONS.map((n) => ({ value: n, label: String(n) }))}
            value={downloadConcurrency}
            onChange={setDownloadConcurrency}
            disabled={offline}
          />
          <SwitchList
            options={[
              {
                label: t('Download over Wi-Fi only'),
                value: downloadWifiOnly,
                onChange: setDownloadWifiOnly,
                disabled: offline,
              },
            ]}
          />
        </SettingsGroup>
        <SettingsGroup title={t('Song cache')}>
          <SwitchList
            options={[
              {
                label: t('Cache songs you play'),
                description: t(
                  'Songs you stream are kept on this phone and play from it next time, with or without a connection. The next song in the queue is fetched ahead, so it is not streamed at all. When the cache is full, the songs played longest ago make room.',
                ),
                value: songCache,
                onChange: setSongCache,
              },
            ]}
          />
          <SelectList
            label={t('Cache quality')}
            description={t('Applies to new cached songs only. Streaming and offline downloads keep their own quality.')}
            options={[{ value: -1, label: t('Same as streaming') }, ...BITRATE_OPTIONS.map((opt) => ({
              value: opt.value, label: opt.value === 0 ? t('Original') : opt.label,
            }))]}
            value={songCacheBitRate}
            onChange={setSongCacheBitRate}
            disabled={!songCache}
          />
          <SelectList
            label={t('Cache codec')}
            options={TRANSCODE_FORMATS.map((v) => ({
              value: v, label: v === '' ? t('Server default') : v.toUpperCase(),
            }))}
            value={songCacheFormat}
            onChange={setSongCacheFormat}
            disabled={!songCache || songCacheBitRate <= 0}
            disabledLabel={songCacheBitRate < 0 ? t('Same as streaming') : songCacheBitRate === 0 ? t('Not used') : undefined}
          />
          {/* Also with the cache off, while it still holds something: that is
              where it is emptied. */}
          {songCache || cacheCount > 0 ? (
            <SettingRow
              label={t('Cached songs')}
              right={`${formatBytes(cacheUsed)} · ${songsLabel(cacheCount, lang)}`}
              chevron
              onPress={() => router.push('/settings/cache')}
            />
          ) : null}
        </SettingsGroup>
        <SettingsGroup title={t('Offline')}>
        <SwitchList
          options={[
            {
              label: t('Automatic offline mode'),
              value: autoOfflineSwitch,
              onChange: setAutoOfflineSwitch,
            },
            {
              label: t('Hide unavailable songs'),
              value: hideUnavailableOffline,
              onChange: setHideUnavailableOffline,
            },
          ]}
        />
        </SettingsGroup>
        <ProfileStorage refreshKey={storageRefresh} removeLabel={t('Delete all downloads')} songLimit={
          <SelectList
            label={t('Cache size')} description={t('Song cache')}
            options={SONG_CACHE_LIMITS_GB.map((gb) => ({ value: gb, label: `${gb} GB` }))}
            value={songCacheLimitGb}
            onChange={(gb) => {
              setSongCacheLimitGb(gb);
              void useSongCache.getState().trim().catch(() => toast(t('Some cached songs could not be removed. Try again.')));
            }}
            disabled={!songCache}
          />
        } />
      </DockScrollView>
    </SettingsPage>
  );
}
