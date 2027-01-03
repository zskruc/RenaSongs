/**
 * Updating Resonus from inside Resonus.
 *
 * The app is not on a store: it is an APK on GitHub, and whoever does not use
 * Obtainium finds out about a new version by going to look. Which means they
 * mostly don't, and reports keep arriving against versions fixed two releases
 * ago. So the app asks GitHub itself, a few times a day, and can fetch and hand
 * the APK to Android's installer.
 *
 * Two halves on purpose. Knowing there is an update costs nothing and is on by
 * default; installing one asks for a system permission and is only ever
 * reached by pressing Update.
 */
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { GITHUB_REPOSITORY, RELEASES_API, RELEASES_PAGE } from './project';
import { parseReleaseNotes, type ReleaseNotes } from './releaseNotes';
import { releaseHighlights, type ReleaseHighlight } from './releaseNews';
import { getItem, setItem } from './storage';

export { RELEASES_PAGE } from './project';

const native = requireOptionalNativeModule<{
  canInstall: () => boolean;
  openInstallSettings: () => boolean;
  verify: (fileUri: string, version: string, digest: string, bytes: number) => Promise<boolean>;
  install: (fileUri: string) => boolean;
}>('ApkInstall');

/**
 * Every six hours. It used to be a day, which sounds like plenty until you
 * notice what a day means to a music player: the process stays alive for as
 * long as Android lets it, so "once a day" was really "once, on the launch
 * after the last one expired", and someone who opens the app every morning to
 * press play could go a week without the question ever coming round. Six hours
 * lands at least once in a normal day's use, and it is still one request.
 */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
// A check of the original project's releases must not delay the first check
// of this fork after updating an existing Glass installation.
// Valid Android SecureStore characters only. Channel clocks are independent.
const LAST_CHECK_KEY = 'update_last_check.' + GITHUB_REPOSITORY.replace('/', '.');
export type UpdateChannel = 'stable' | 'preview';

export interface Release {
  /** Without the leading `v`, to compare with the app's own version. */
  version: string;
  /** Where the APK is, or undefined for a release published without one. */
  apkUrl?: string;
  /** Bytes, for warning before spending them on mobile data. */
  size?: number;
  sha256?: string;
  /** The release page, for when installing is not on the table. */
  pageUrl: string;
  /** Its notes by section, for the prompt's summary; undefined if unreadable. */
  notes?: ReleaseNotes;
  /** Own repository content, retained for handwritten/bilingual release notes. */
  body?: string;
  highlights?: ReleaseHighlight[];
}

export function currentVersion(): string {
  return Constants.expoConfig?.version ?? '0.0.0';
}

/**
 * Semver order, enough for the tags this project publishes: `0.6.5`,
 * `0.6.5-beta.3`. Numbers compare as numbers, or `0.6.10` would sit below
 * `0.6.9`; a version with a prerelease tag sits BELOW the same version
 * without one, which is what makes 0.6.5 an update for someone on
 * 0.6.5-beta.3.
 */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core, pre] = v.replace(/^v/, '').split('-', 2);
    return { parts: core.split('.').map((n) => parseInt(n, 10) || 0), pre };
  };
  const left = split(a);
  const right = split(b);
  for (let i = 0; i < Math.max(left.parts.length, right.parts.length); i++) {
    const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return comparePre(left.pre, right.pre);
}

// Compare numeric preview segments as numbers, including preview.10 vs preview.9.
function comparePre(a: string, b: string): -1 | 0 | 1 {
  const left = a.split('.');
  const right = b.split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i];
    const y = right[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numeric = /^\d+$/.test(x) && /^\d+$/.test(y);
    if (numeric) return Number(x) < Number(y) ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function ownReleaseUrl(value: unknown, kind: 'page' | 'apk'): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    const base = `/${GITHUB_REPOSITORY.toLowerCase()}/releases/`;
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.search || url.hash) return;
    const path = url.pathname.toLowerCase();
    if (kind === 'page' && path.startsWith(`${base}tag/`)) return url.toString();
    if (kind === 'apk' && path.startsWith(`${base}download/`) && path.endsWith('.apk')) return url.toString();
  } catch { /* Never offer another project's download or release page. */ }
}

type ReleaseAsset = { name?: string; browser_download_url?: string; size?: number; digest?: string };

function releaseInfo(raw: unknown, channel: UpdateChannel): Release | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as { tag_name?: string; html_url?: string; body?: string; draft?: boolean;
    prerelease?: boolean; assets?: ReleaseAsset[] };
  const tag = body.tag_name;
  if (body.draft || typeof tag !== 'string' || !/^v?\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.-]+)?$/.test(tag)) return null;
  const version = tag.replace(/^v/, '');
  const preview = version.includes('-');
  if (channel === 'stable' && (preview || body.prerelease)) return null;
  if (preview && !/-(preview|beta|rc)\.\d+$/i.test(tag)) return null;
  const page = ownReleaseUrl(body.html_url, 'page');
  const pageUrl = page?.endsWith('/tag/' + tag) ? page : RELEASES_PAGE;
  const assets = (Array.isArray(body.assets) ? body.assets : []).filter(asset => {
    const name = asset?.name;
    if (typeof name !== 'string' || !/^[\w.-]+\.apk$/.test(name) ||
        /(?:^|[-_.])(jam|debug|experimental|x86(?:_64)?|armeabi)(?:[-_.]|$)/i.test(name)) return false;
    return ownReleaseUrl(asset.browser_download_url, 'apk')?.endsWith('/download/' + tag + '/' + name);
  });
  const primary = assets.filter(a => /(?:arm64-v8a|universal)\.apk$/i.test(a.name!));
  const apk = primary.length === 1 ? primary[0] : assets.length === 1 ? assets[0] : undefined;
  const text = typeof body.body === 'string' ? body.body.slice(0, 200_000) : undefined;
  const highlights = releaseHighlights(text);
  const digest = /^sha256:([a-f0-9]{64})$/i.exec(apk?.digest ?? '')?.[1];
  return { version, apkUrl: ownReleaseUrl(apk?.browser_download_url, 'apk'),
    size: typeof apk?.size === 'number' && Number.isSafeInteger(apk.size) && apk.size > 0 ? apk.size : undefined,
    ...(digest ? { sha256: digest.toLowerCase() } : {}),
    pageUrl, notes: parseReleaseNotes(text),
    ...(text ? { body: text } : {}), ...(highlights.length ? { highlights } : {}) };
}

async function fetchOwnRelease(endpoint: string, signal?: AbortSignal, channel: UpdateChannel = 'stable', list = false): Promise<Release | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort(); else signal?.addEventListener('abort', abort, { once: true });
  let stop!: () => void;
  const stopped = new Promise<never>((_resolve, reject) => { stop = () => reject(new Error('Release request stopped')); });
  controller.signal.addEventListener('abort', stop, { once: true });
  if (controller.signal.aborted) stop();
  const timer = setTimeout(abort, 20_000);
  try {
    return await Promise.race([(async () => {
      const res = await fetch(endpoint, { headers: { Accept: 'application/vnd.github+json' }, signal: controller.signal });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const body: unknown = await res.json();
      if (controller.signal.aborted) throw new Error('Release request stopped');
      if (!list) return releaseInfo(body, channel);
      if (!Array.isArray(body)) throw new Error('Invalid release list');
      let best: Release | null = null;
      for (const raw of body) {
        const release = releaseInfo(raw, channel);
        if (!release?.apkUrl || !release.size || !release.sha256) continue;
        if (!best || compareVersions(release.version, best.version) > 0) best = release;
      }
      return best;
    })(), stopped]);
  } finally {
    clearTimeout(timer); controller.signal.removeEventListener('abort', stop); signal?.removeEventListener('abort', abort);
  }
}

async function fetchLatest(channel: UpdateChannel): Promise<Release | null> {
  if (channel === 'stable') return fetchOwnRelease(RELEASES_API);
  return fetchOwnRelease('https://api.github.com/repos/' + GITHUB_REPOSITORY + '/releases?per_page=30', undefined, channel, true);
}

/** Installed notes always target that exact tag, never the latest release. */
export async function installedReleaseNotes(version = currentVersion(), signal?: AbortSignal): Promise<Release | null> {
  if (!/^\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.-]+)?$/.test(version)) return null;
  const release = await fetchOwnRelease(`https://api.github.com/repos/${GITHUB_REPOSITORY}/releases/tags/v${encodeURIComponent(version)}`, signal, 'preview');
  return release?.version === version ? release : null;
}

/**
 * The release worth telling someone about, or null when this is already it.
 *
 * Throws if the asking failed, which the caller that has somebody waiting for
 * an answer needs to tell apart. `force` is the button in Settings; without it
 * the day's throttle applies and nobody is waiting.
 */
export async function checkForUpdate(force = false, channel: UpdateChannel = 'stable'): Promise<Release | null> {
  const clock = channel === 'preview' ? LAST_CHECK_KEY + '.preview' : LAST_CHECK_KEY;
  if (!force) {
    const last = Number((await getItem(clock).catch(() => null)) ?? 0);
    if (Date.now() - last < CHECK_EVERY_MS) return null;
  }
  const latest = await fetchLatest(channel);
  // Only a check that reached GitHub counts against the throttle: one that
  // failed on a dead network would otherwise buy silence for a whole day.
  if (latest) void setItem(clock, String(Date.now())).catch(() => {});
  if (!latest) return null;
  return compareVersions(latest.version, currentVersion()) > 0 ? latest : null;
}

/** Where the APK is downloaded to. Its own folder: the provider shares it. */
function updatesDir() {
  const dir = new Directory(Paths.cache, 'updates');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/**
 * Downloads the APK, reporting progress from 0 to 1.
 *
 * The folder is emptied first: a cancelled or superseded download is 57 MB of
 * somebody's storage, and the only copy worth keeping is the one being
 * installed right now.
 */
export async function downloadApk(
  release: Release,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<string | null> {
  if (!release.apkUrl) return null;
  if (!ownReleaseUrl(release.apkUrl, 'apk')) throw new Error('Untrusted update source');
  if (signal.aborted) return null;
  const rejectUpdate = () => Object.assign(new Error('Invalid update package'), { name: 'ApkVerificationError' });
  if (!release.sha256 || !release.size || !native?.verify) throw rejectUpdate();
  const dir = updatesDir();
  for (const entry of dir.list()) entry.delete();
  const file = await File.downloadFileAsync(release.apkUrl, dir, {
    signal,
    onProgress: ({ bytesWritten, totalBytes }) => {
      const total = totalBytes > 0 ? totalBytes : (release.size ?? 0);
      if (total > 0) onProgress(Math.min(1, bytesWritten / total));
    },
  });
  if (signal.aborted) return null;
  if (!await native.verify(file.uri, release.version, release.sha256, release.size).catch(() => false)) {
    if (!signal.aborted) try { file.delete(); } catch { /* Cleared at next startup. */ }
    throw rejectUpdate();
  }
  return signal.aborted ? null : file.uri;
}

/** Throws away whatever a previous run left behind. */
export function clearDownloadedApk(): void {
  try {
    const dir = new Directory(Paths.cache, 'updates');
    if (dir.exists) dir.delete();
  } catch {
    // Cache: the system clears it too, and failing to is not worth a word.
  }
}

/** Is installing possible at all on this build? */
export function canInstallApks(): boolean {
  return typeof native?.verify === 'function';
}

/** Has the user granted "install unknown apps" to Resonus? */
export function canInstallNow(): boolean {
  try {
    return native?.canInstall() ?? false;
  } catch {
    return false;
  }
}

/** Opens the system screen holding that toggle. */
export function openInstallSettings(): void {
  try {
    native?.openInstallSettings();
  } catch {
    // No such screen on this device: the release page is the way out.
  }
}

/** Hands the APK to Android's installer. False if nothing opened. */
export function installApk(fileUri: string): boolean {
  try {
    return native?.install(fileUri) ?? false;
  } catch {
    return false;
  }
}
