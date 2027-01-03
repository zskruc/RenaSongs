import type { ReactNode } from 'react';
import { SelectList, SettingRow, SettingsGroup } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { hashKey } from '@/lib/hashKey';
import { trimMirrorCoverBudget } from '@/lib/mirrorCovers';
import { trimPodcastCatalogBudget } from '@/lib/podcastStorage';
import { useAuthStore } from '@/store/auth';
import { CACHE_LIMITS_MB, useSettings } from '@/store/settings';
import { useSongCache } from '@/store/songCache';
import { useToast } from '@/store/toast';

type Options = {
  profile: string; songLimit?: ReactNode; current: () => boolean; busy: boolean;
  run: (action: () => Promise<void>, onError: string) => Promise<void>; refresh: () => void;
};

export function StorageBudgets({ profile, songLimit, current, busy, run, refresh }: Options) {
  const t = useT();
  const server = useAuthStore(s => !!s.auth);
  const offline = useAuthStore(s => s.offline);
  const hydrated = useSettings(s => s.hydrated);
  const covers = useSettings(s => s.mirrorCacheLimitMb);
  const podcasts = useSettings(s => s.podcastCacheLimitMb);
  const disabled = busy || !hydrated;
  const options = CACHE_LIMITS_MB.map(value => ({
    value, label: value === 0 ? t('No limit') : value >= 1024 ? value / 1024 + ' GB' : value + ' MB',
  }));
  function apply() {
    void run(async () => {
      const valid = () => current() && useSettings.getState().hydrated &&
        useSettings.getState().mirrorCacheLimitMb === covers && useSettings.getState().podcastCacheLimitMb === podcasts;
      if (!valid()) return;
      if (server) {
        if (useSettings.getState().songCache) await useSongCache.getState().trim();
        if (covers && valid()) await trimMirrorCoverBudget(hashKey(profile), covers, valid);
      }
      if (podcasts && valid()) {
        const result = await trimPodcastCatalogBudget({ expectedProfile: profile, current: valid, catalogLimitMb: podcasts });
        if (result.failedFiles) throw new Error('Pending artwork cleanup');
      }
      if (valid()) {
        refresh();
        useToast.getState().show(t('Cache limits applied. Protected files are kept.'));
      }
    }, t('Cleanup incomplete. Review storage and try again.'));
  }
  return <SettingsGroup title={t('Cache limits')}
    description={t('When online, idle cleanup trims automatic covers and old podcast previews in batches. Downloads and saved data can exceed these limits.')}>
    {songLimit}
    {server && <SelectList label={t('Automatic cover images')} options={options} disabled={disabled}
      value={covers} onChange={value => { if (current()) useSettings.getState().setMirrorCacheLimitMb(value); }} />}
    <SelectList label={t('Podcast catalog')} options={options} disabled={disabled}
      description={t('Only over budget, unused previews expire after 1 hour instead of 3 days. Subscriptions, favorites, downloads and progress are kept.')}
      value={podcasts} onChange={value => { if (current()) useSettings.getState().setPodcastCacheLimitMb(value); }} />
    <SettingRow label={t('Apply limits now')} icon="refresh-outline" disabled={disabled || (server && offline) || (!server && !podcasts)}
      onPress={apply} />
  </SettingsGroup>;
}
