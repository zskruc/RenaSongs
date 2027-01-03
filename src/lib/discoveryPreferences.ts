/** Local presentation, directory favourites and organisation inspired by Primuse 1.13.
 * Data is account-scoped; network/server identities are never rewritten. */
import { homeHeroStyle, homeHeroBackdrop, parseHeroCards, type HomeHeroCards, type HomeHeroStyle, type HomeHeroBackdrop } from './homeHero';
import { homeShelfItemLimit } from './homeShelfLimits';
import type { HomeSection, HomeSectionKey } from '@/store/settings';

export type SearchSectionKey = 'songs' | 'lyrics' | 'artists' | 'albums' | 'playlists' | 'radio';
export type ShelfLayout = 'default' | 'cards' | 'rows' | 'compact' | 'grid';
export interface ShelfPreference { layout: ShelfLayout; size: 'default' | 'small' | 'large'; limit: number; rows?: 1 | 2 | 3; allItems?: boolean }
export type HomeLayoutSectionKey = HomeSectionKey | 'mostPlayedArtists' | 'listeningStats' | 'listeningNow';
export type HomeLayoutSection = { key: HomeLayoutSectionKey; enabled: boolean };
export interface HomePlaylistGroup { id: string; name: string; playlistIds: string[] }
export interface HomeLayout {
  id: string;
  name: string;
  sections: HomeLayoutSection[];
  shelves: Record<string, ShelfPreference>;
  playlistGroups: HomePlaylistGroup[];
  showAllPlaylists: boolean;
  artistCards: 'circles' | 'portraits';
  heroVisible?: boolean;
  heroStyle?: HomeHeroStyle;
  heroBackdrop?: HomeHeroBackdrop;
  heroCards?: HomeHeroCards;
}
export interface HomeLayouts { activeId: string; items: HomeLayout[] }
export const DEFAULT_HOME_LAYOUT_ID = 'original';
export const HOME_LAYOUT_LIMIT = 12;
export const HOME_PLAYLIST_GROUP_LIMIT = 8;
export const HOME_PLAYLIST_SELECTION_LIMIT = 50;
export interface LocalRadioStation { id: string; name: string; streamUrl: string; homePageUrl?: string; imageUrl?: string }
export interface MediaFolder { id: string; name: string }
export interface MediaAssignment { folder?: string; tags: string[] }
export interface DiscoveryPreferences {
  version: 1;
  shelves: Record<string, ShelfPreference>;
  homeLayouts?: HomeLayouts;
  search: { sections: { key: SearchSectionKey; enabled: boolean }[]; density: 'comfortable' | 'compact' };
  intent: { pinned: string[]; hidden: string[] };
  stations: LocalRadioStation[];
  folders: MediaFolder[];
  tags: string[];
  assignments: Record<string, MediaAssignment>;
}
export const SEARCH_SECTION_KEYS: SearchSectionKey[] = ['lyrics', 'artists', 'albums', 'songs', 'playlists', 'radio'];
export function defaultDiscoveryPreferences(): DiscoveryPreferences {
  return { version: 1, shelves: {}, search: { sections: SEARCH_SECTION_KEYS.map((key) => ({ key, enabled: true })), density: 'comfortable' },
    intent: { pinned: [], hidden: [] }, stations: [], folders: [], tags: [], assignments: {} };
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const label = (v: unknown, max = 160) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const strings = (v: unknown, max = 100) => [...new Set((Array.isArray(v) ? v : []).map((x) => label(x)).filter(Boolean))].slice(0, max);
const validKey = (key: string) => /^[a-zA-Z0-9_-]{1,80}$/.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key);

function parseShelves(value: unknown): HomeLayout['shelves'] {
  const shelves: HomeLayout['shelves'] = {};
  if (!object(value)) return shelves;
  for (const [key, row] of Object.entries(value).slice(0, 100)) {
    if (!validKey(key) || !object(row) || !['default', 'cards', 'rows', 'compact', 'grid'].includes(String(row.layout))) continue;
    shelves[key] = { layout: row.layout as ShelfLayout, size: ['small', 'large'].includes(String(row.size)) ? row.size as 'small' | 'large' : 'default',
      limit: homeShelfItemLimit(key, row.limit),
      ...(key === 'playlists' && row.allItems === true ? { allItems: true } : {}),
      ...([1, 2, 3].includes(Number(row.rows)) && typeof row.rows === 'number' ? { rows: row.rows as 1 | 2 | 3 } : {}) };
  }
  return shelves;
}

function parseHomeLayouts(value: unknown): HomeLayouts | undefined {
  if (!object(value) || !Array.isArray(value.items)) return;
  const ids = new Set<string>();
  const items = value.items.flatMap((row): HomeLayout[] => {
    if (!object(row)) return [];
    const id = label(row.id, 80), name = label(row.name, 64);
    if (!validKey(id) || ids.has(id) || (!name && id !== DEFAULT_HOME_LAYOUT_ID) || !Array.isArray(row.sections)) return [];
    const sections = new Set<string>();
    const groups = new Set<string>();
    ids.add(id);
    const heroCards = parseHeroCards(row.heroCards);
    return [{
      id, name, shelves: parseShelves(row.shelves), artistCards: row.artistCards === 'portraits' ? 'portraits' : 'circles',
      ...(typeof row.heroVisible === 'boolean' ? { heroVisible: row.heroVisible } : {}),
      ...(row.heroStyle !== undefined ? { heroStyle: homeHeroStyle(row.heroStyle) } : {}),
      ...(row.heroBackdrop !== undefined ? { heroBackdrop: homeHeroBackdrop(row.heroBackdrop) } : {}),
      ...(heroCards ? { heroCards } : {}),
      showAllPlaylists: row.showAllPlaylists !== false,
      sections: row.sections.flatMap((item): HomeLayoutSection[] => {
        if (!object(item) || typeof item.key !== 'string' || !validKey(item.key) || sections.has(item.key) || typeof item.enabled !== 'boolean') return [];
        sections.add(item.key);
        return [{ key: item.key as HomeLayoutSectionKey, enabled: item.enabled }];
      }).slice(0, 60),
      playlistGroups: (Array.isArray(row.playlistGroups) ? row.playlistGroups : []).flatMap((group): HomePlaylistGroup[] => {
        if (!object(group)) return [];
        const groupId = label(group.id, 80), groupName = label(group.name, 64);
        if (!validKey(groupId) || !groupName || groups.has(groupId)) return [];
        groups.add(groupId);
        return [{ id: groupId, name: groupName, playlistIds: strings(group.playlistIds, HOME_PLAYLIST_SELECTION_LIMIT) }];
      }).slice(0, HOME_PLAYLIST_GROUP_LIMIT),
    }];
  }).slice(0, HOME_LAYOUT_LIMIT);
  if (items.length) return { activeId: items.find((item) => item.id === value.activeId)?.id ?? items[0]!.id, items };
}

export function currentHomeLayouts(data: DiscoveryPreferences, legacy: readonly HomeSection[]): HomeLayouts {
  return data.homeLayouts ?? {
    activeId: DEFAULT_HOME_LAYOUT_ID,
    items: [{ id: DEFAULT_HOME_LAYOUT_ID, name: '', sections: [...legacy], shelves: data.shelves, artistCards: 'circles', playlistGroups: [], showAllPlaylists: true }],
  };
}

export function activeHomeLayout(layouts: HomeLayouts): HomeLayout {
  return layouts.items.find((item) => item.id === layouts.activeId) ?? layouts.items[0]!;
}

export function homeLayoutSections(layout: HomeLayout, legacy: readonly HomeLayoutSection[]): HomeLayoutSection[] {
  const defaults = [...legacy];
  for (const key of ['mostPlayedArtists', 'listeningStats', 'listeningNow'] as const) {
    if (!defaults.some((section) => section.key === key)) defaults.push({ key, enabled: key === 'mostPlayedArtists' });
  }
  const allowed = new Set(defaults.map((section) => section.key));
  const sections = layout.sections.filter((section) => allowed.has(section.key));
  const configured = new Set(sections.map((section) => section.key));
  return [...sections, ...defaults.filter((section) => !configured.has(section.key))];
}

export function updateHomeLayout(layouts: HomeLayouts, update: (layout: HomeLayout) => HomeLayout): HomeLayouts {
  return { ...layouts, items: layouts.items.map((item) => item.id === layouts.activeId ? update(item) : item) };
}

export function createHomeLayout(layouts: HomeLayouts, id: string, name: string): HomeLayouts {
  name = label(name, 64);
  if (!name || !validKey(id) || layouts.items.length >= HOME_LAYOUT_LIMIT || layouts.items.some((item) => item.id === id)) return layouts;
  return { activeId: id, items: [...layouts.items, { ...activeHomeLayout(layouts), id, name }] };
}

export function selectHomeLayout(layouts: HomeLayouts, id: string): HomeLayouts {
  return id === layouts.activeId || !layouts.items.some((item) => item.id === id) ? layouts : { ...layouts, activeId: id };
}

/** Source is the app's already-filtered playlist catalogue; unknown IDs stay
 * in settings so a temporarily missing/offline playlist can reappear. */
export function homeGroupPlaylists<T extends { id: string }>(source: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(source.map((item) => [item.id, item]));
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
}
export function publicStreamUrl(value: unknown): string | undefined {
  try { const url = new URL(label(value, 4096)); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    return url.toString(); } catch { return; }
}
export function parseDiscoveryPreferences(value: unknown): DiscoveryPreferences {
  if (!object(value) || value.version !== 1) throw new Error('Invalid discovery preferences');
  const data = defaultDiscoveryPreferences();
  data.shelves = parseShelves(value.shelves);
  const homeLayouts = parseHomeLayouts(value.homeLayouts);
  if (homeLayouts) data.homeLayouts = homeLayouts;
  if (object(value.search)) {
    const seen = new Set<string>();
    const rows = Array.isArray(value.search.sections) ? value.search.sections : [];
    data.search.sections = rows.flatMap((row) => {
      if (!object(row) || !SEARCH_SECTION_KEYS.includes(row.key as SearchSectionKey) || seen.has(String(row.key))) return [];
      seen.add(String(row.key)); return [{ key: row.key as SearchSectionKey, enabled: row.enabled !== false }];
    });
    for (const key of SEARCH_SECTION_KEYS) if (!seen.has(key)) data.search.sections.push({ key, enabled: true });
    if (!data.search.sections.some((row) => row.enabled)) data.search.sections[0].enabled = true;
    data.search.density = value.search.density === 'compact' ? 'compact' : 'comfortable';
  }
  if (object(value.intent)) data.intent = { pinned: strings(value.intent.pinned, 30), hidden: strings(value.intent.hidden, 30) };
  data.stations = (Array.isArray(value.stations) ? value.stations : []).flatMap((row) => {
    if (!object(row)) return [];
    const id = label(row.id, 200), name = label(row.name), streamUrl = publicStreamUrl(row.streamUrl);
    if (!id.startsWith('localradio:') || !name || !streamUrl) return [];
    return [{ id, name, streamUrl, homePageUrl: publicStreamUrl(row.homePageUrl), imageUrl: publicStreamUrl(row.imageUrl) }];
  }).filter((row, i, all) => all.findIndex((s) => s.id === row.id) === i).slice(0, 500);
  data.folders = (Array.isArray(value.folders) ? value.folders : []).flatMap((row) => object(row) && label(row.id) && label(row.name) ? [{ id: label(row.id), name: label(row.name) }] : [])
    .filter((row, i, all) => all.findIndex((f) => f.id === row.id) === i).slice(0, 100);
  data.tags = strings(value.tags);
  if (object(value.assignments)) for (const [id, assignment] of Object.entries(value.assignments).slice(0, 10000)) {
    if (!/^(radio|podcast):/.test(id) || !object(assignment)) continue;
    data.assignments[id] = { folder: data.folders.some((f) => f.id === assignment.folder) ? String(assignment.folder) : undefined,
      tags: strings(assignment.tags).filter((tag) => data.tags.includes(tag)) };
  }
  return data;
}
export interface DiscoverySnapshot { profile: string | null; data: DiscoveryPreferences; loaded: boolean; error: boolean }
interface Access { read(profile: string): Promise<string | null>; write(profile: string, value: string): Promise<void>; remove(profile: string): Promise<void>; current(): string; owner(): () => boolean }
/** Reserve writes before publishing; deletion fences both pending reads and writes. */
export class DiscoveryRepository {
  private state: DiscoverySnapshot = { profile: null, data: defaultDiscoveryPreferences(), loaded: false, error: false };
  private generation = 0;
  private pending?: { profile: string; promise: Promise<void> };
  private writes = new Map<string, Promise<unknown>>();
  private deleted = new Map<string, number>();
  private listeners = new Set<() => void>();
  private access: Access;
  constructor(access: Access) { this.access = access; }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(state: DiscoverySnapshot) { this.state = state; this.listeners.forEach((fn) => fn()); }
  invalidate = () => { this.generation++; this.pending = undefined; this.publish({ profile: null, data: defaultDiscoveryPreferences(), loaded: false, error: false }); };
  load(profile = this.access.current()): Promise<void> {
    if (profile !== this.access.current() || this.state.profile === profile && this.state.loaded) return Promise.resolve();
    if (this.pending?.profile === profile) return this.pending.promise;
    const generation = ++this.generation, owner = this.access.owner();
    this.publish({ profile, data: defaultDiscoveryPreferences(), loaded: false, error: false });
    const promise = (async () => { await this.writes.get(profile)?.catch(() => {});
      try { const raw = await this.access.read(profile); const data = raw ? parseDiscoveryPreferences(JSON.parse(raw)) : defaultDiscoveryPreferences();
        if (owner() && generation === this.generation && profile === this.access.current()) this.publish({ profile, data, loaded: true, error: false });
      } catch { if (owner() && generation === this.generation) this.publish({ ...this.state, error: true }); }
    })();
    this.pending = { profile, promise };
    void promise.finally(() => { if (this.pending?.promise === promise) this.pending = undefined; });
    return promise;
  }
  async change(profile: string, update: (data: DiscoveryPreferences) => DiscoveryPreferences): Promise<boolean> {
    if (profile !== this.access.current() || this.state.profile !== profile || !this.state.loaded) return false;
    const before = this.state, data = parseDiscoveryPreferences(update(before.data));
    const saved = this.save(profile, data);
    this.publish({ profile, data, loaded: true, error: false });
    return saved;
  }
  private save(profile: string, data: DiscoveryPreferences) {
    const payload = JSON.stringify(data), deleted = this.deleted.get(profile) ?? 0;
    const promise = (this.writes.get(profile) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if ((this.deleted.get(profile) ?? 0) !== deleted) return false;
      try { await this.access.write(profile, payload); return true; }
      catch { if (this.state.profile === profile) this.publish({ ...this.state, error: true }); return false; }
    });
    this.writes.set(profile, promise);
    void promise.finally(() => { if (this.writes.get(profile) === promise) this.writes.delete(profile); });
    return promise;
  }
  async exportProfile(profile: string) { await this.writes.get(profile)?.catch(() => {});
    const raw = await this.access.read(profile); return raw ? parseDiscoveryPreferences(JSON.parse(raw)) : defaultDiscoveryPreferences(); }
  async importProfile(profile: string, value: unknown) {
    const data = parseDiscoveryPreferences(value); const saved = await this.save(profile, data);
    if (!saved) throw new Error('Could not save discovery preferences');
    if (profile === this.access.current()) { this.generation++; this.pending = undefined; this.publish({ profile, data, loaded: true, error: false }); }
  }
  async clearProfile(profile: string) {
    this.deleted.set(profile, (this.deleted.get(profile) ?? 0) + 1);
    if (this.state.profile === profile) { this.generation++; this.pending = undefined; this.publish({ profile: null, data: defaultDiscoveryPreferences(), loaded: false, error: false }); }
    await this.writes.get(profile)?.catch(() => {}); await this.access.remove(profile);
  }
}

/** Hiding the currently selected category returns to All without a render/effect loop. */
export function resolvedSearchFilter(search: DiscoveryPreferences['search'], requested: SearchSectionKey | 'all'): SearchSectionKey | 'all' {
  return requested === 'all' || search.sections.some((row) => row.key === requested && row.enabled) ? requested : 'all';
}

export type HomeShelfPreset = 'default' | 'compact' | 'covers';
export function homeLayoutShelfPreset(saved: HomeLayout['shelves'], keys: readonly string[], preset: HomeShelfPreset): HomeLayout['shelves'] {
  if (preset === 'default') return {};
  const shelves = { ...saved };
  for (const key of keys) {
    if (key === 'dailyRecommendations') continue;
    const songs = key === 'mostPlayedSongs' || key === 'randomSongs' || key === 'recentSongs';
    shelves[key] = { layout: songs ? 'default' : preset === 'compact' ? 'grid' : 'cards',
      size: preset === 'compact' ? 'small' : 'large', limit: homeShelfItemLimit(key, preset === 'compact' ? 12 : 10), rows: preset === 'compact' ? 3 : songs ? 2 : 1 };
  }
  return shelves;
}

export function homeShelfPreset(data: DiscoveryPreferences, keys: readonly string[], preset: HomeShelfPreset): DiscoveryPreferences {
  return { ...data, shelves: homeLayoutShelfPreset(data.shelves, keys, preset) };
}
