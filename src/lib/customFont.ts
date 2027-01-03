/**
 * The font file a user picks in Settings › Font.
 *
 * Only the file name is kept in settings, never the full path: on iOS the app's
 * document directory changes with an update or a restore from backup, and a
 * stored absolute path then points at nothing. The name is resolved against the
 * current directory every time.
 *
 * Every pick gets its own file and its own family name. expo-font does nothing
 * when asked to load a family it already has, so reusing one name kept showing
 * the first font picked in the session.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as Font from 'expo-font';

import { profileScopeId } from '@/store/auth';
import { hashKey } from './hashKey';

const PREFIX = 'custom-font-';
const ownedPrefix = () => PREFIX + hashKey(profileScopeId()) + '-';
let sequence = 0;

/** Where a stored font lives now. Accepts the old full-path values too. */
export function customFontPath(stored: string): string {
  return `${FileSystem.documentDirectory}${stored.split('/').pop()}`;
}

/** Loads the stored font under `family`. Resolves false if it can't be loaded. */
export async function loadCustomFont(family: string, stored: string): Promise<boolean> {
  if (Font.isLoaded(family)) return true;
  try {
    await Font.loadAsync({ [family]: { uri: customFontPath(stored) } });
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies and loads a picked font. Other profiles and restore points may still own older files.
 * Returns what goes into settings. Throws if the file is not a usable font.
 */
export async function importCustomFont(
  sourceUri: string,
  name: string,
): Promise<{ family: string; file: string }> {
  const ext = /\.otf$/i.test(name) ? 'otf' : 'ttf';
  const prefix = ownedPrefix();
  const id = Date.now().toString(36) + '-' + (++sequence).toString(36);
  const file = prefix + id + '.' + ext;
  const family = `CustomFont-${id}`;
  await FileSystem.copyAsync({ from: sourceUri, to: customFontPath(file) });
  try {
    await Font.loadAsync({ [family]: { uri: customFontPath(file) } });
  } catch (e) {
    await FileSystem.deleteAsync(customFontPath(file), { idempotent: true });
    throw e;
  }
  if (ownedPrefix() !== prefix) {
    await FileSystem.deleteAsync(customFontPath(file), { idempotent: true });
    throw new Error('Font profile changed');
  }
  return { family, file };
}

/** Legacy files may be inherited across accounts. Only unlink the exact
 * profile-owned file the user removed, never sweep the document directory. */
export async function removeCustomFontFiles(previous?: string | null): Promise<void> {
  const prefix = ownedPrefix();
  if (!previous?.startsWith(prefix) || !/^[a-z0-9]+-[a-z0-9]+\.(ttf|otf)$/.test(previous.slice(prefix.length))) return;
  await FileSystem.deleteAsync(customFontPath(previous), { idempotent: true });
}
