import type { Playlist, Song } from '@/api/subsonic';

export type PlaylistGroup = { id: string; name: string; hidden?: true };
export interface PlaylistOrganization {
  groups: readonly PlaylistGroup[];
  assignments: Readonly<Record<string, string>>;
  hidden: readonly string[];
  recentDestinations?: readonly string[];
}

export const EMPTY_PLAYLIST_ORGANIZATION: PlaylistOrganization = {
  groups: [],
  assignments: {},
  hidden: [],
};

export type PlaylistOrganizationChange =
  | { type: 'saveGroup'; id: string; name: string; playlistId?: string }
  | { type: 'removeGroup'; id: string }
  | { type: 'hideGroup'; id: string; hidden: boolean }
  | { type: 'assign'; playlistId: string; groupId: string | null }
  | { type: 'remapPlaylist'; from: string; to: string }
  | { type: 'hidePlaylist'; playlistId: string; hidden: boolean }
  | { type: 'rememberDestination'; playlistId: string };

const RECENT_DESTINATIONS = 20;

function validName(name: string) {
  return name.trim().slice(0, 60);
}

export function parsePlaylistOrganization(raw: string | null): PlaylistOrganization {
  if (!raw) return EMPTY_PLAYLIST_ORGANIZATION;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
    || !('groups' in value) || !Array.isArray(value.groups) || !('assignments' in value)
    || !value.assignments || typeof value.assignments !== 'object' || Array.isArray(value.assignments)
    || !('hidden' in value) || !Array.isArray(value.hidden)) {
    throw new Error('Invalid playlist organization');
  }
  const groups: PlaylistGroup[] = [];
  const ids = new Set<string>();
  for (const group of value.groups) {
    if (!group || typeof group.id !== 'string' || !group.id || ids.has(group.id) || typeof group.name !== 'string') continue;
    const name = validName(group.name);
    if (!name) continue;
    ids.add(group.id);
    groups.push({ id: group.id, name, hidden: group.hidden === true ? true : undefined });
  }
  const assignments = Object.fromEntries(Object.entries(value.assignments)
    .filter(([, groupId]) => typeof groupId === 'string' && ids.has(groupId))) as Record<string, string>;
  const hidden = [...new Set(value.hidden.filter((id): id is string => typeof id === 'string' && !!id))];
  const recent = 'recentDestinations' in value && Array.isArray(value.recentDestinations)
    ? [...new Set(value.recentDestinations.filter((id): id is string => typeof id === 'string' && !!id))].slice(0, RECENT_DESTINATIONS)
    : undefined;
  return { groups, assignments, hidden, ...(recent?.length ? { recentDestinations: recent } : {}) };
}

export function changePlaylistOrganization(current: PlaylistOrganization, change: PlaylistOrganizationChange): PlaylistOrganization {
  switch (change.type) {
    case 'saveGroup': {
      const name = validName(change.name);
      if (!name) return current;
      if (current.groups.some((group) => group.id !== change.id && group.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('Playlist group already exists');
      }
      const groups = current.groups.some((group) => group.id === change.id)
        ? current.groups.map((group) => group.id === change.id ? { ...group, name } : group)
        : [...current.groups, { id: change.id, name }];
      return { ...current, groups, assignments: change.playlistId
        ? { ...current.assignments, [change.playlistId]: change.id } : current.assignments };
    }
    case 'removeGroup':
      return {
        ...current,
        groups: current.groups.filter((group) => group.id !== change.id),
        assignments: Object.fromEntries(Object.entries(current.assignments).filter(([, groupId]) => groupId !== change.id)),
      };
    case 'hideGroup':
      return { ...current, groups: current.groups.map((group) => group.id === change.id
        ? { ...group, hidden: change.hidden ? true : undefined } : group) };
    case 'assign': {
      if (change.groupId !== null && !current.groups.some((group) => group.id === change.groupId)) return current;
      const assignments = change.groupId === null
        ? Object.fromEntries(Object.entries(current.assignments).filter(([id]) => id !== change.playlistId))
        : { ...current.assignments, [change.playlistId]: change.groupId };
      return { ...current, assignments };
    }
    case 'hidePlaylist':
      return { ...current, hidden: change.hidden
        ? [...new Set([...current.hidden, change.playlistId])]
        : current.hidden.filter((id) => id !== change.playlistId) };
    case 'rememberDestination':
      return !change.playlistId || current.recentDestinations?.[0] === change.playlistId ? current : {
        ...current,
        recentDestinations: [change.playlistId, ...(current.recentDestinations ?? []).filter((id) => id !== change.playlistId)]
          .slice(0, RECENT_DESTINATIONS),
      };
    case 'remapPlaylist': {
      const group = assignedPlaylistGroup(current, change.from);
      const hidden = current.hidden.includes(change.from);
      const recent = current.recentDestinations?.includes(change.from);
      if (change.from === change.to || !group && !hidden && !recent) return current;
      const assignments = Object.fromEntries(Object.entries(current.assignments).filter(([id]) => id !== change.from));
      return {
        ...current,
        assignments: group && !assignedPlaylistGroup(current, change.to)
          ? { ...assignments, [change.to]: group } : assignments,
        hidden: hidden ? [...new Set(current.hidden.map((id) => id === change.from ? change.to : id))] : current.hidden,
        ...(recent ? { recentDestinations: [...new Set(current.recentDestinations!.map((id) => id === change.from ? change.to : id))] } : {}),
      };
    }
  }
}

export function playlistDestinations(playlists: readonly Playlist[], query: string, recent?: readonly string[]): Playlist[] {
  const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const text = fold(query.trim());
  const rank = new Map((recent ?? []).map((id, index) => [id, index]));
  return playlists.filter((playlist) => !text || fold(playlist.name).includes(text))
    .sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
}

export function assignedPlaylistGroup(data: PlaylistOrganization, id: string): string | undefined {
  return Object.hasOwn(data.assignments, id) ? data.assignments[id] : undefined;
}

export function hiddenPlaylistIds(data: PlaylistOrganization): ReadonlySet<string> {
  const hiddenGroups = new Set(data.groups.filter((group) => group.hidden).map((group) => group.id));
  return new Set([...data.hidden, ...Object.entries(data.assignments).filter(([, group]) => hiddenGroups.has(group)).map(([id]) => id)]);
}

export function matchPlaylistSearch(
  list: readonly Playlist[],
  query: string,
  songs: readonly Song[],
  tracklists: ReadonlyMap<string, readonly string[]> | undefined,
  checked: ReadonlyMap<string, readonly string[]> | undefined,
) {
  const byId = new Map(songs.map((song, rank) => [song.id, { song, rank }]));
  const text = query.toLowerCase();
  return list.flatMap((playlist) => {
    let matched: { song: Song; rank: number } | undefined;
    if (byId.size) {
      for (const id of checked?.get(playlist.id) ?? tracklists?.get(playlist.id) ?? []) {
        const entry = byId.get(id);
        if (entry && (!matched || entry.rank < matched.rank)) {
          matched = entry;
          if (entry.rank === 0) break;
        }
      }
    }
    return matched || playlist.name.toLowerCase().includes(text)
      ? [{ playlist, song: matched?.song }]
      : [];
  });
}
