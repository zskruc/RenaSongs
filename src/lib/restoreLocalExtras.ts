/** Only for a locally generated, same-library recovery point. Never send these writes to a server. */
import { importAlbumProgress } from '@/store/albumProgress';
import { importDiscoveryPreferences } from '@/store/discoveryPreferences';
import { importListeningTools } from '@/store/listeningTools';
import { importLongAudio } from '@/store/longAudio';
import { useLyricDisplay } from '@/store/lyricDisplay';
import { importLyricOffsets } from '@/store/lyricOffsets';
import { importPins } from '@/store/pins';
import { replacePlaylistRecovery } from '@/store/playlistRecovery';
import { importListeningLedger, replaceSmartRules } from './listeningDb';
import { restoreLocalCustomizations } from './localCustomizations';
import { restoreLocalPodcastBackup } from './localPodcastBackup';
import type { BackupOwner } from './personalBackup';
import { restorePersonalPlaybackBackup } from './personalPlaybackBackup';

/** Replacement is deliberate: additive imports leave newly added rows behind.
 * Replayable after interruption. Never clear a category absent from the snapshot. */
export async function rollbackLocalExtras(extras: Record<string, unknown>, owner: BackupOwner): Promise<void> {
  const { current, profile } = owner;
  const actions: Record<string, (value: unknown) => Promise<unknown>> = {
    localPodcasts: value => restoreLocalPodcastBackup(value, owner, true),
    personalPlayback: value => restorePersonalPlaybackBackup(value, owner, true),
    pins: value => importPins(profile, value, current, true),
    albumProgress: value => importAlbumProgress(value, current, true),
    discovery: value => importDiscoveryPreferences(profile, value),
    customizations: value => restoreLocalCustomizations(profile, value, { replace: true, current }),
    listeningTools: async value => {
      if (!(await importListeningTools(value, false))) throw new Error('Could not restore listening tools');
    },
    longAudio: value => importLongAudio(value, current, true),
    recovery: value => replacePlaylistRecovery(value, owner),
    listeningLedger: value => importListeningLedger(profile, value, current, true),
    smartRules: value => replaceSmartRules(profile, value, current),
    lyricOffsets: value => importLyricOffsets(value, profile, current, true),
    lyricDisplay: async value => {
      if (value !== 'original' && value !== 'both' && value !== 'translation' && value !== 'romanization')
        throw new Error('Invalid lyric display');
      await useLyricDisplay.getState().hydrate(profile, current);
      owner.check();
      if (!(await useLyricDisplay.getState().save(profile, value, current))) throw new Error('Could not restore lyric display');
    },
  };
  for (const [field, restore] of Object.entries(actions)) {
    if (!Object.hasOwn(extras, field)) continue;
    owner.check();
    await restore(extras[field]);
    owner.check();
  }
}
