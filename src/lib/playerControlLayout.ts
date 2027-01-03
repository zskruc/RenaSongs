/** Optional shortcuts only. Playback, skips and More always keep their own slots. */
export const PLAYER_ACTIONS = [
  'favorite', 'lyrics', 'output', 'queue', 'shuffle', 'repeat',
  'sleep', 'speed', 'equalizer', 'addToPlaylist', 'comments', 'abRepeat',
] as const;
export type PlayerAction = (typeof PLAYER_ACTIONS)[number];
export const MAX_BAR_ACTIONS = 6;

const FIXED_SLOTS = ['header', 'leading', 'trailing'] as const;
type FixedSlot = (typeof FIXED_SLOTS)[number];
export type PlayerSlot = FixedSlot | number;

export interface PlayerControlLayout {
  header: PlayerAction | null;
  leading: PlayerAction | null;
  trailing: PlayerAction | null;
  bar: PlayerAction[];
}

export type PlayerLayoutKind = 'music' | 'podcast' | 'audiobook' | 'radio';
type OtherKind = Exclude<PlayerLayoutKind, 'music'>;
type Overrides = Partial<Record<OtherKind, PlayerPageLayout>>;

export interface PlayerLayoutConfig extends PlayerPageLayout {
  /** Omission inherits all future music edits. Never nest per-media overrides. */
  overrides?: Overrides;
}

interface PlayerPageLayout {
  cover: PlayerControlLayout;
  /** Null follows the cover buttons, including future changes. */
  lyrics: PlayerControlLayout | null;
  showLyricBar: boolean;
  showAlbum: boolean;
  volumeBelow: boolean;
}

export const PLAYER_LAYOUT_PRESETS: Record<'default' | 'primuse' | 'minimal' | 'extended', PlayerControlLayout> = {
  default: { header: 'favorite', leading: null, trailing: null, bar: ['lyrics', 'output', 'queue'] },
  primuse: { header: 'favorite', leading: 'shuffle', trailing: 'repeat', bar: ['lyrics', 'output', 'queue'] },
  minimal: { header: null, leading: null, trailing: null, bar: ['lyrics', 'queue'] },
  extended: {
    header: 'favorite', leading: 'shuffle', trailing: 'repeat',
    bar: ['lyrics', 'output', 'comments', 'sleep', 'queue'],
  },
};

export const DEFAULT_PLAYER_LAYOUT: PlayerLayoutConfig = {
  cover: PLAYER_LAYOUT_PRESETS.default,
  lyrics: null,
  showLyricBar: false,
  showAlbum: false,
  volumeBelow: false,
};

function isAction(raw: unknown): raw is PlayerAction {
  return typeof raw === 'string' && (PLAYER_ACTIONS as readonly string[]).includes(raw);
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw);
}

function normalizeControls(raw: Record<string, unknown>): PlayerControlLayout {
  const defaults = PLAYER_LAYOUT_PRESETS.default;
  const seen = new Set<PlayerAction>();
  function single(slot: FixedSlot) {
    const value = raw[slot];
    const action = value === null || isAction(value) ? value : defaults[slot];
    if (!action || seen.has(action)) return null;
    seen.add(action);
    return action;
  }
  const header = single('header'), leading = single('leading'), trailing = single('trailing');
  const bar: PlayerAction[] = [];
  for (const value of Array.isArray(raw.bar) ? raw.bar : defaults.bar) {
    if (!isAction(value) || seen.has(value)) continue;
    bar.push(value);
    seen.add(value);
    if (bar.length === MAX_BAR_ACTIONS) break;
  }
  return { header, leading, trailing, bar };
}

/** Used by settings imports, profile hydration and runtime writes. */
function normalizePage(raw: unknown): PlayerPageLayout {
  const value = isRecord(raw) ? raw : {};
  return {
    cover: normalizeControls(isRecord(value.cover) ? value.cover : {}),
    lyrics: isRecord(value.lyrics) ? normalizeControls(value.lyrics) : null,
    showLyricBar: value.showLyricBar === true,
    showAlbum: value.showAlbum === true,
    volumeBelow: value.volumeBelow === true,
  };
}

export function normalizePlayerLayout(raw: unknown): PlayerLayoutConfig {
  const config: PlayerLayoutConfig = normalizePage(raw);
  if (isRecord(raw) && isRecord(raw.overrides)) {
    for (const kind of ['podcast', 'audiobook', 'radio'] as const) {
      const item = raw.overrides[kind];
      if (isRecord(item) && isRecord(item.cover)) (config.overrides ??= {})[kind] = normalizePage(item);
    }
  }
  return config;
}

export function playerLayoutFor(config: PlayerLayoutConfig, kind: PlayerLayoutKind): PlayerLayoutConfig {
  return kind === 'music' ? config : config.overrides?.[kind] ?? config;
}

export function withPlayerLayout(config: PlayerLayoutConfig, kind: PlayerLayoutKind,
  patch: Partial<PlayerPageLayout> | null): PlayerLayoutConfig {
  if (kind === 'music') {
    return normalizePlayerLayout({ ...(patch ? { ...config, ...patch } : DEFAULT_PLAYER_LAYOUT), overrides: config.overrides });
  }
  const overrides = { ...config.overrides };
  if (patch) overrides[kind] = normalizePage({ ...playerLayoutFor(config, kind), ...patch });
  else delete overrides[kind];
  return normalizePlayerLayout({ ...config, overrides });
}

/** Empty targets move an existing shortcut. Occupied targets swap with it. */
export function assignPlayerAction(
  layout: PlayerControlLayout, slot: PlayerSlot, action: PlayerAction | null,
): PlayerControlLayout {
  const { bar } = layout;
  if (typeof slot === 'number' && (!Number.isInteger(slot) || slot < 0 || slot > bar.length)) return layout;
  const previous = typeof slot === 'number' ? bar[slot] ?? null : layout[slot];
  if (action === previous) return layout;
  const inBar = action ? bar.indexOf(action) : -1;
  if (slot === bar.length && bar.length >= MAX_BAR_ACTIONS && inBar < 0) return layout;

  // Write the target before removing a bar entry, so an append stays at the end.
  const result = { ...layout, bar: [...bar] };
  if (typeof slot !== 'number') result[slot] = action;
  else if (action) result.bar[slot] = action;
  else result.bar.splice(slot, 1);
  if (action) {
    const original = FIXED_SLOTS.find((key) => layout[key] === action);
    if (original) result[original] = previous;
    if (inBar >= 0) {
      if (previous) result.bar[inBar] = previous;
      else result.bar.splice(inBar, 1);
    }
  }
  return result;
}

export function moveBarAction(layout: PlayerControlLayout, from: number, to: number): PlayerControlLayout {
  if (from === to || ![from, to].every((index) => Number.isInteger(index) && index >= 0 && index < layout.bar.length)) {
    return layout;
  }
  const bar = [...layout.bar];
  bar.splice(from, 1);
  bar.splice(to, 0, layout.bar[from]);
  return { ...layout, bar };
}
