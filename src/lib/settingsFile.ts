/**
 * Settings to a file and back (#243): a new phone, or somebody else's app set up
 * the way yours is.
 *
 * The file is JSON with a header, so a file from anything else is refused
 * before it touches a setting, and `format` leaves room for a later version
 * that has to read this one differently. The settings themselves need no such
 * care: they are read through the same checks and migrations as the ones saved
 * on the phone, so a file from an older version is just an older blob.
 *
 * The equalizer, the pins and the playlist folders go beside them, and a file
 * without them leaves the ones here alone (see `settingsExtras`).
 */
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import {
  accountMarks,
  savedFolders,
  readEqualizer,
  readLibrary,
  sameAccount,
  type SavedEqualizer,
  type SavedLibrary,
} from '@/lib/settingsExtras';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useEqualizer } from '@/store/equalizer';
import { exportPins, importPins } from '@/store/pins';
import { exportPlaylistOrganization, mergePlaylistOrganization } from '@/store/playlistOrganization';
import { exportedSettings, useSettings } from '@/store/settings';

const APP = 'resonus-settings';
const FORMAT = 1;

export interface SettingsFile {
  settings: Record<string, unknown>;
  equalizer: SavedEqualizer | null;
  library: SavedLibrary | null;
}

function savedEqualizer(): SavedEqualizer | undefined {
  const { supported, enabled, bands, levels } = useEqualizer.getState();
  if (!supported) return undefined;
  return { enabled, bands: bands.map((b, i) => ({ freq: b.centerFreq, level: levels[i] ?? 0 })) };
}

/** Server accounts only: the local profile's playlists live on this phone. */
async function savedLibrary(profile: string): Promise<SavedLibrary | undefined> {
  const { auth } = useAuthStore.getState();
  if (!auth) return undefined;
  const [pins, data] = await Promise.all([exportPins(profile), exportPlaylistOrganization(profile)]);
  // Temporary playlists are still in this device's outbox. They have no
  // corresponding server id on the phone receiving this backup.
  const permanent = (id: string) => !id.startsWith('tmp_');
  return {
    account: accountMarks(auth),
    pins: Object.fromEntries(Object.entries(pins).filter(([id]) => !id.startsWith('playlist:tmp_'))),
    folders: savedFolders(data).map((group) => ({ ...group, playlists: group.playlists.filter(permanent) })),
    hidden: data.hidden.filter(permanent),
  };
}

/** Are the file's pins and folders from the account in use? */
export function fromThisAccount(library: SavedLibrary): boolean {
  return sameAccount(library.account, useAuthStore.getState().auth);
}

export async function applySettingsFile({ settings, equalizer, library }: SettingsFile): Promise<void> {
  const profile = profileScopeId();
  const current = captureLyricOwner(profile);
  if (equalizer) await useEqualizer.getState().hydrate();
  if (!current()) throw new Error('Profile changed');
  if (library && fromThisAccount(library)) {
    const pins = await mergePlaylistOrganization(profile, library, current);
    await importPins(profile, pins, current);
  }
  if (!current()) throw new Error('Profile changed');
  if (equalizer) useEqualizer.getState().restore(equalizer);
  useSettings.getState().importSettings(settings);
}

/** Writes the file and opens the share sheet; false when there is none. */
export async function shareSettingsFile(): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  const profile = profileScopeId();
  const current = captureLyricOwner(profile);
  const [library] = await Promise.all([savedLibrary(profile), useEqualizer.getState().hydrate()]);
  if (!current()) throw new Error('Profile changed');
  const body = {
    app: APP,
    format: FORMAT,
    version: Constants.expoConfig?.version ?? null,
    exportedAt: new Date().toISOString(),
    settings: exportedSettings(),
    equalizer: savedEqualizer(),
    library,
  };
  const day = body.exportedAt.slice(0, 10);
  const file = new File(Paths.cache, `resonus-settings-${day}.json`);
  file.create({ overwrite: true });
  file.write(JSON.stringify(body, null, 2));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
  return true;
}

/**
 * Asks for a file and returns what it holds, `null` when nothing was picked.
 * Throws when the file is not one of ours, or is from a newer format.
 */
export async function pickSettingsFile(): Promise<SettingsFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    // Anything: a .json that went through a chat app or a file manager often
    // comes back as `application/octet-stream`, and the header decides anyway.
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  const source = new File(result.assets[0].uri);
  if (source.size > 8 * 1024 * 1024) throw new Error('Settings file too large');
  const parsed = JSON.parse(await source.text()) as {
    app?: unknown;
    format?: unknown;
    settings?: unknown;
    equalizer?: unknown;
    library?: unknown;
  };
  if (
    parsed?.app !== APP ||
    parsed.format !== FORMAT ||
    !parsed.settings ||
    typeof parsed.settings !== 'object' ||
    Array.isArray(parsed.settings)
  ) {
    throw new Error('Not a Resonus settings file');
  }
  return {
    settings: parsed.settings as Record<string, unknown>,
    equalizer: readEqualizer(parsed.equalizer),
    library: readLibrary(parsed.library),
  };
}
