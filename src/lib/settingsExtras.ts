/**
 * What an exported settings file carries besides the settings: the equalizer,
 * the pins and the playlist folders. Here, the part that decides what of it is
 * of use on the phone that imports it.
 */
import { hashKey } from './hashKey';
import type { PlaylistOrganization } from './playlistOrganization';

/** Same wire format as Resonus, plus RenaSongs' visibility flags. */
export interface PlaylistFolder {
  id: string;
  name: string;
  created: number;
  playlists: string[];
  hidden?: true;
}

export interface SavedEqualizer {
  enabled: boolean;
  /** Each band's center in Hz and its gain in millibels. */
  bands: { freq: number; level: number }[];
}

/** Pins and folders hold the server's ids, so they say whose they are. */
export interface SavedLibrary {
  account: string[];
  pins: Record<string, number>;
  folders: PlaylistFolder[];
  hidden?: string[];
}

type Account = { username: string; serverUrl: string; urls?: string[]; scopeUrl?: string };

/**
 * One mark per address of the account. Hashed: the file gets shared, and where
 * somebody's server is has no place in it.
 */
export function accountMarks(auth: Account): string[] {
  const urls = [auth.scopeUrl, auth.serverUrl, ...(auth.urls ?? [])].filter((u): u is string => !!u);
  const bare = urls.map((u) => u.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase());
  return [...new Set(bare.map((u) => hashKey(`${u}|${auth.username}`)))];
}

/** Any address in common is enough: home and away are the same account. */
export function sameAccount(saved: string[], auth: Account | null): boolean {
  if (!auth) return false;
  const here = accountMarks(auth);
  return saved.some((m) => here.includes(m));
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Null when the file has none, as the ones from before this do. */
export function readEqualizer(data: unknown): SavedEqualizer | null {
  if (!isObject(data) || !Array.isArray(data.bands) || data.bands.length > 256) return null;
  const bands = data.bands.filter(
    (b): b is { freq: number; level: number } =>
      isObject(b) && isNumber(b.freq) && b.freq > 0 && b.freq <= 200000 && isNumber(b.level) && Math.abs(b.level) <= 100000,
  );
  if (!bands.length) return null;
  return {
    enabled: data.enabled === true,
    bands: bands.map(({ freq, level }) => ({ freq, level })).sort((a, b) => a.freq - b.freq),
  };
}

/** Null when there is nothing in it to import. */
export function readLibrary(data: unknown): SavedLibrary | null {
  if (!isObject(data)) return null;
  const pins = Object.fromEntries(
    Object.entries(isObject(data.pins) ? data.pins : {}).filter((e): e is [string, number] =>
      /^(?:album|folder|playlist|radio):.{1,1024}$/.test(e[0]) && isNumber(e[1]) && e[1] > 0),
  );
  const folders = (Array.isArray(data.folders) ? data.folders : [])
    .filter((f) => isObject(f) && typeof f.id === 'string' && typeof f.name === 'string')
    .map((f) => ({
      id: f.id as string,
      name: (f.name as string).trim().slice(0, 60),
      created: isNumber(f.created) ? f.created : 0,
      playlists: strings(f.playlists).filter(Boolean),
      ...(f.hidden === true ? { hidden: true as const } : {}),
    })).filter((folder) => folder.id && folder.id.length <= 1024 && folder.name);
  const hidden = strings(data.hidden).filter(Boolean);
  if (!folders.length && !Object.keys(pins).length && !hidden.length) return null;
  return { account: strings(data.account), pins, folders, ...(hidden.length ? { hidden } : {}) };
}

/**
 * The saved curve on this phone's bands, which are not the same on every one:
 * between two saved bands, the point on the line that joins them.
 */
export function levelsFor(
  saved: SavedEqualizer['bands'],
  freqs: number[],
  min: number,
  max: number,
): number[] {
  if (!saved.length) return freqs.map(() => 0);
  return freqs.map((freq) => {
    const above = saved.findIndex((b) => b.freq >= freq);
    let level: number;
    if (above === -1) level = saved[saved.length - 1].level;
    else if (above === 0 || saved[above].freq === freq) level = saved[above].level;
    else {
      const a = saved[above - 1];
      const b = saved[above];
      const along = Math.log(freq / a.freq) / Math.log(b.freq / a.freq);
      level = a.level + (b.level - a.level) * along;
    }
    return Math.round(Math.min(max, Math.max(min, level)));
  });
}

/** The pins here stay; the file's are added while they fit. */
export function mergePins(
  here: Record<string, number>,
  saved: Record<string, number>,
  limit: number,
): Record<string, number> {
  const out = { ...here };
  let room = limit - Object.keys(here).length;
  for (const [key, at] of Object.entries(saved).sort((a, b) => a[1] - b[1])) {
    if (key in out) continue;
    if (room-- <= 0) break;
    out[key] = at;
  }
  return out;
}

/**
 * The file's folders and the ones here, none lost. The same folder, by id or by
 * name, becomes one, and a playlist filed in two places goes where the file says.
 */
export function mergeFolders(here: PlaylistFolder[], saved: PlaylistFolder[]): PlaylistFolder[] {
  const taken = new Set<string>();
  const out: PlaylistFolder[] = here.map((f) => ({ ...f }));
  const filedBySaved = new Set(saved.flatMap((f) => f.playlists));
  for (const f of out) f.playlists = f.playlists.filter((id) => !filedBySaved.has(id));
  for (const f of saved) {
    const mine = f.playlists.filter((id) => !taken.has(id) && !!taken.add(id));
    const byName = out.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
    const match = out.find((x) => x.id === f.id) ?? byName;
    if (match) {
      if (!byName || byName === match) match.name = f.name;
      if (f.hidden) match.hidden = true;
      match.playlists = [...mine, ...match.playlists];
    } else {
      out.push({ ...f, playlists: mine });
    }
  }
  return out;
}

/** The file's pins, a folder's on the one here it was joined with by name. */
export function pinsOnMerged(
  pins: Record<string, number>,
  saved: PlaylistFolder[],
  merged: PlaylistFolder[],
): Record<string, number> {
  const out = { ...pins };
  for (const f of saved) {
    const at = out[`folder:${f.id}`];
    if (at === undefined || merged.some((x) => x.id === f.id)) continue;
    const joined = merged.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
    delete out[`folder:${f.id}`];
    if (joined) out[`folder:${joined.id}`] ??= at;
  }
  return out;
}

export function savedFolders(data: PlaylistOrganization): PlaylistFolder[] {
  const members = new Map<string, string[]>();
  for (const [id, groupId] of Object.entries(data.assignments)) {
    const ids = members.get(groupId) ?? [];
    ids.push(id);
    members.set(groupId, ids);
  }
  return data.groups.map((group) => ({ ...group, created: 0, playlists: members.get(group.id) ?? [] }));
}

export function mergePlaylistLibrary(here: PlaylistOrganization, library: SavedLibrary) {
  const merged = mergeFolders(savedFolders(here), library.folders);
  const data: PlaylistOrganization = {
    ...here,
    groups: merged.map(({ id, name, hidden }) => ({ id, name, ...(hidden ? { hidden } : {}) })),
    assignments: Object.fromEntries(merged.flatMap((f) => f.playlists.map((id) => [id, f.id]))),
    hidden: [...new Set([...here.hidden, ...(library.hidden ?? [])])],
  };
  const ids = new Set(merged.map((group) => group.id));
  const pins = Object.fromEntries(Object.entries(pinsOnMerged(library.pins, library.folders, merged))
    .filter(([id]) => !id.startsWith('folder:') || ids.has(id.slice(7))));
  return { data, pins };
}
