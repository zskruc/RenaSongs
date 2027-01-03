import * as FS from 'expo-file-system/legacy';
import type { BackupOwner } from '../personalBackup';
import type { PersonalBackup } from '../personalBackupModels';
import { hashKey } from '../hashKey';
import { finishLyricRestore } from '../lyricLibraryDb';
import { finishMetadataRestore } from '../metadata/repository';
import { rollbackLocalExtras } from '../restoreLocalExtras';
import { queryClient } from '../query';
import { importGlassBackup } from '@/store/glassTuning';
import { flushRestoredSettings, useSettings } from '@/store/settings';
import { importCustomFont } from '../customFont';
import type { Categories } from './categories';
import { utf8Bytes } from '../backupBytes';

const busy = new Set<string>();
const root = (o: BackupOwner) => {
  o.check();
  if (!FS.documentDirectory || !o.profile || o.profile === 'default') throw Error('Storage unavailable');
  return FS.documentDirectory + 'restore-points/' + hashKey(o.profile) + '/' + hashKey(o.source) + '/';
};
interface Point { ticket: string; flags: Categories; before: PersonalBackup }
const dirOf = (o: BackupOwner, ticket: string) => root(o) + ticket + '/';
async function available(owner: BackupOwner) {
  const dir = root(owner);
  if (!(await FS.getInfoAsync(dir)).exists) return [];
  owner.check();
  return (await FS.readDirectoryAsync(dir)).filter(n => /^p-\d{13}-[a-z0-9]+$/.test(n)).sort().reverse();
}
async function load(owner: BackupOwner, ticket: string): Promise<Point> {
  const raw = await FS.readAsStringAsync(dirOf(owner, ticket) + 'point.json');
  owner.check();
  const point: Point = JSON.parse(raw);
  if (point.ticket !== ticket || point.before.library !== owner.library) throw Error('Library changed. Reopen this page.');
  return point;
}
export async function restorePointDate(owner: BackupOwner) {
  const [ticket] = await available(owner);
  // Avoid reading and parsing a full rollback document (including its font)
  // just to render a date in Settings.
  owner.check();
  return ticket ? new Date(Number(ticket.split('-')[1])).toISOString() : undefined;
}
async function revert(owner: BackupOwner, ticket: string) {
  const { flags, before } = await load(owner, ticket);
  const scope = hashKey(owner.profile);
  owner.check();
  if (flags.lyrics) await finishLyricRestore(scope, ticket, owner.current, true);
  if (flags.records || flags.artwork) await finishMetadataRestore(owner.profile, ticket, owner.current, true);
  owner.check();
  const { glass, ...local } = before.extras;
  if (Object.keys(local).length) await rollbackLocalExtras(local, owner);
  owner.check();
  if (flags.appearance) {
    if (glass !== undefined) await importGlassBackup(glass, owner.current);
    owner.check();
    let font: { family: string; file: string } | null = null;
    if (before.font) {
      const file = dirOf(owner, ticket) + 'font.tmp';
      await FS.writeAsStringAsync(file, before.font.base64, { encoding: FS.EncodingType.Base64 });
      owner.check(); font = await importCustomFont(file, before.font.name);
      owner.check();
    }
    useSettings.getState().importSettings(before.settings, font);
    await flushRestoredSettings();
  }
  owner.check();
  await FS.deleteAsync(dirOf(owner, ticket), { idempotent: true });
  void queryClient.invalidateQueries();
}
async function serialized<T>(owner: BackupOwner, work: () => Promise<T>) {
  owner.check();
  if (busy.has(owner.profile)) throw Error('Restore already running');
  busy.add(owner.profile);
  try { return await work(); } finally { busy.delete(owner.profile); }
}
export function undoPersonalRestore(owner: BackupOwner) {
  return serialized(owner, async () => {
    const [ticket] = await available(owner);
    if (!ticket) throw Error('No local restore point');
    await revert(owner, ticket);
  });
}

/** The independent owner survives route cancellation but never a profile switch.
 * A complete point is published by directory rename before the first local edit. */
export function protectedRestore<T>(owner: BackupOwner, flags: Categories, before: PersonalBackup,
  check: () => void, apply: (ticket: string) => Promise<T>) {
  return serialized(owner, async () => {
    const prior = await available(owner);
    const ticket = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    const dir = dirOf(owner, ticket), stage = root(owner) + 'staging-' + ticket + '/';
    check();
    const text = JSON.stringify({ ticket, flags, before });
    try {
      await FS.makeDirectoryAsync(stage, { intermediates: true });
      await FS.writeAsStringAsync(stage + 'point.json', text);
      const info = await FS.getInfoAsync(stage + 'point.json');
      if (!info.exists || info.size !== utf8Bytes(text) || await FS.readAsStringAsync(stage + 'point.json') !== text) throw Error('Incomplete restore point');
      check(); await FS.moveAsync({ from: stage, to: dir });
    } finally { await FS.deleteAsync(stage, { idempotent: true }).catch(() => {}); }
    let result: T;
    try { check(); result = await apply(ticket); check(); }
    catch {
      if (!owner.current()) throw Error('Library changed. Reopen this page.');
      try { await revert(owner, ticket); } catch { throw Error('Automatic rollback incomplete. Retry Undo.'); }
      throw Error('Local changes were rolled back.');
    }
    // A failed import must not consume the previous successful undo. Cleanup
    // of superseded journals must never roll back a successful application.
    for (const old of prior) {
      try {
        owner.check();
        await finishLyricRestore(hashKey(owner.profile), old, owner.current, false);
        await finishMetadataRestore(owner.profile, old, owner.current, false);
        await FS.deleteAsync(dirOf(owner, old), { idempotent: true });
      } catch { break; }
    }
    return result;
  });
}
