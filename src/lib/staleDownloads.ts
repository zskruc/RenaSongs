import * as FileSystem from 'expo-file-system/legacy';
import { AppState } from 'react-native';
import { songIdsInLibraries } from '@/api/navidrome';
import { getAlbum, searchAlbums, type SubsonicAuth } from '@/api/subsonic';
import { albumSongs, albumsByIds, songsByIds } from '@/lib/downloadsDb';
import { hashKey } from '@/lib/localLibrary';
import { primaryUrl } from '@/lib/serverUrls';
import { deleteItem, getItem, setItemStrict } from '@/lib/storage';
import { useAuthStore } from '@/store/auth';
import { relocateSavedAlbum, serverDir, useDownloads } from '@/store/downloads';
import { findStaleAlbum, planStaleAlbum } from './staleDownloadsPlan';

const WEEK = 7 * 86400000;
const SCAN_SIZE = 120;
const MAX_ALBUMS = 8;
const MAX_TRACKS = 150;
const SEARCH_LIMIT = 30;

type Cursor = { after?: string; finishedAt?: number };
interface Job { cancelled: boolean; done?: Promise<void> }
const running = new Map<string, Job>();
const reports = new Map<string, string>();

function stampKey(auth: SubsonicAuth): string {
  return `resonus.staleCheck.${hashKey(`${primaryUrl(auth)}|${auth.username}`)}`;
}

export function staleDownloadStatus(auth: SubsonicAuth | null): string {
  return auth ? reports.get(stampKey(auth)) ?? 'not checked this session' : 'no server profile';
}

export async function clearStaleDownloadProfile(auth: SubsonicAuth): Promise<void> {
  const key = stampKey(auth), job = running.get(key);
  if (job) { job.cancelled = true; await job.done; }
  reports.delete(key);
  await deleteItem(key);
}

function parseCursor(raw: string | null): Cursor {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return { after: typeof parsed.after === 'string' ? parsed.after : undefined,
        finishedAt: Number.isFinite(parsed.finishedAt) ? parsed.finishedAt : undefined };
    }
  } catch { /* The cursor is a cache, and is safe to replace. */ }
  return {};
}

/** Slow, read-only server discovery. Only high-confidence local rows can move. */
export function fixStaleDownloads(auth: SubsonicAuth): Promise<void> {
  if (auth.serverType !== 'navidrome'
    || useAuthStore.getState().auth !== auth || useAuthStore.getState().offline) return Promise.resolve();
  const key = stampKey(auth);
  const pending = running.get(key);
  if (pending?.done) return pending.done;

  const job: Job = { cancelled: false };
  const unsubscribe = useAuthStore.subscribe((state) => {
    if (state.auth !== auth || state.offline) job.cancelled = true;
  });
  const work = (async () => {
    const cursor = parseCursor(await getItem(key));
    if (job.cancelled) return;
    if (!useDownloads.getState().hydrated || !useDownloads.getState().catalogReady || AppState.currentState !== 'active') return;
    const active = () => !job.cancelled && useAuthStore.getState().auth === auth && AppState.currentState === 'active'
      && useDownloads.getState().catalogReady;
    if (active()) await (await import('./relinkDownloads')).replayDownloadMoves(serverDir(auth), active);
    if (!active() || !(auth.ndPassword ?? auth.password) || cursor.finishedAt && Date.now() - cursor.finishedAt < WEEK) return;
    await (await import('./navidromeRepair')).repairIfMigrated(auth);
    if (job.cancelled) return;
    const { files } = useDownloads.getState();
    const owns = () => !job.cancelled && useAuthStore.getState().auth === auth && !useAuthStore.getState().offline;
    const current = () => owns() && AppState.currentState === 'active'
      && files === useDownloads.getState().files && Object.keys(useDownloads.getState().active).length === 0;
    if (!current()) return;
    const ids = Object.keys(files).sort();
    const start = cursor.after ? ids.findIndex((id) => id > cursor.after!) : 0;
    const page = start < 0 ? [] : ids.slice(start, start + SCAN_SIZE);
    if (!page.length) {
      await setItemStrict(key, JSON.stringify({ finishedAt: Date.now() }));
      reports.set(key, ids.length ? 'catalog checked' : 'no downloaded tracks');
      return;
    }

    // Require at least one existing ID to confirm that this account and native
    // endpoint address the same library. Sample beyond the current page too.
    const sample = ids.filter((_, index) => index % Math.max(1, Math.ceil(ids.length / 24)) === 0);
    const known = await songIdsInLibraries(auth, [...new Set([...page, ...sample])], []);
    if (!current()) return;
    if (known.size === 0) {
      reports.set(key, 'no download IDs confirmed; kept all files');
      return;
    }
    const missing = page.filter((id) => !known.has(id));
    const dir = serverDir(auth);
    const rows = await songsByIds(dir, missing);
    const reviewed = new Set<string>();
    let moved = 0, duplicates = 0, unresolved = 0, processed = 0;
    try {
      for (const id of page) {
        if (!current()) return;
        const albumId = rows.get(id)?.albumId;
        if (albumId && !reviewed.has(albumId)) {
          if (reviewed.size >= MAX_ALBUMS) break;
          reviewed.add(albumId);
          const [old] = await albumsByIds(dir, [albumId]);
          const tracks = await albumSongs(dir, albumId);
          if (!current()) return;
          if (!old || !tracks.length || tracks.length > MAX_TRACKS) {
            unresolved++; processed++; continue;
          }
          const results = await searchAlbums(auth, old.name, SEARCH_LIMIT);
          if (!current()) return;
          const candidate = findStaleAlbum(old, results, SEARCH_LIMIT, true);
          if (!candidate) { unresolved++; processed++; continue; }
          const { album, songs } = await getAlbum(auth, candidate.id);
          if (!current()) return;
          const affected = album.id === old.id ? tracks.filter(track => missing.includes(track.id)) : tracks;
          const plan = album.id === candidate.id ? planStaleAlbum(old, affected, album, songs, files) : undefined;
          if (plan === 'duplicate') { duplicates++; processed++; continue; }
          if (!plan) { unresolved++; processed++; continue; }
          const confirmed = await songIdsInLibraries(auth, plan.songs.flatMap((track) => [track.from, track.to]), []);
          if (!current()) return;
          if (!plan.songs.every((track) => !confirmed.has(track.from) && confirmed.has(track.to))) {
            unresolved++; processed++; continue;
          }
          let usable = true;
          for (const track of plan.songs) {
            if (!current()) return;
            const info = await FileSystem.getInfoAsync(track.localUri);
            if (!info.exists || info.isDirectory || info.size <= 0) { usable = false; break; }
          }
          if (usable && await relocateSavedAlbum(auth, plan, current)) moved += plan.songs.length;
          else unresolved++;
        } else if (!albumId && !known.has(id)) unresolved++;
        processed++;
      }
      if (!current()) return;
      const remaining = start + processed < ids.length;
      reports.set(key, `${moved} relinked tracks, ${duplicates} duplicate albums kept, ${unresolved} unresolved${remaining ? ' (scan continues next startup)' : ''}`);
      await setItemStrict(key, JSON.stringify(remaining ? { after: page[processed - 1] } : { finishedAt: Date.now() }));
    } finally {
      if (moved && owns()) {
        await useDownloads.getState().hydrate();
        if (active()) await (await import('./relinkDownloads')).replayDownloadMoves(dir, active);
      }
    }
  })().catch(() => {
    if (!job.cancelled) reports.set(key, 'check interrupted; retained downloads');
  }).finally(() => {
    unsubscribe();
    if (running.get(key) === job) running.delete(key);
  });
  job.done = work;
  running.set(key, job);
  return work;
}
