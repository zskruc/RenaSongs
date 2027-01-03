/** Display-only artist names. Based on Primuse ArtistNameConfiguration
 * (chenqi92/primuse 2f4d2eea, AGPL-3.0-only). Never derives artist IDs. */
export interface ArtistNameDisplay {
  enabled: boolean;
  separators: string[];
  protectedNames: string[];
  joiner: string;
}

export const DEFAULT_ARTIST_NAME_DISPLAY: ArtistNameDisplay = {
  enabled: false, separators: [';', '/', '、'], protectedNames: ['AC/DC'], joiner: ' / ',
};

const fold = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const singleLine = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit && !!value.trim() && !/[\u0000-\u001f\u007f]/.test(value);

function ruleList(values: unknown, count: number, length: number): string[] | undefined {
  if (!Array.isArray(values) || values.length > count) return;
  const names = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== 'string') return;
    const name = value.trim();
    if (!name) continue;
    const key = singleLine(name, length) && fold(name);
    if (!key) return;
    if (!names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

export function normalizeArtistNameDisplay(input: unknown): ArtistNameDisplay {
  const value = input as Partial<ArtistNameDisplay> | null;
  if (typeof value?.enabled !== 'boolean' || !singleLine(value.joiner, 16)) return DEFAULT_ARTIST_NAME_DISPLAY;
  const separators = ruleList(value.separators, 32, 32);
  const protectedNames = ruleList(value.protectedNames, 256, 256);
  return separators && protectedNames
    ? { enabled: value.enabled, separators, protectedNames, joiner: value.joiner } : DEFAULT_ARTIST_NAME_DISPLAY;
}

const compiled = new WeakMap<ArtistNameDisplay, { protectedNames: string[]; separators: string[] }>();
function rulesFor(display: ArtistNameDisplay) {
  let rules = compiled.get(display);
  if (!rules) {
    const ordered = (list: string[]) => list.map(fold).filter(Boolean).sort((a, b) => b.length - a.length);
    rules = { protectedNames: ordered(display.protectedNames), separators: ordered(display.separators) };
    compiled.set(display, rules);
  }
  return rules;
}

type Source = { artist?: string; artists?: readonly { name: string }[] };

export function artistNameLabel(label: string | undefined, display: ArtistNameDisplay, source?: Source) {
  // A correction, alias or guest-only credit already chose the exact label.
  if (!display?.enabled || !label || (source && source.artist !== label)) return label;
  const names = new Map<string, string>();
  function append(value: string) {
    const name = value.trim(), key = fold(name);
    if (key && !names.has(key)) names.set(key, name);
  }
  if (source?.artists && source.artists.length > 1) {
    for (const artist of source.artists) if (typeof artist?.name === 'string') append(artist.name);
    if (names.size > 1) return [...names.values()].join(display.joiner);
    names.clear();
  }
  const { separators, protectedNames } = rulesFor(display);
  if (!separators.length) return label;
  const text = fold(label);
  if (!separators.some(token => text.includes(token))) return label;

  // Match normalized text but slice the original spelling. Combining marks
  // and compatibility forms can change the number of UTF-16 code units.
  const offsets = [0];
  let original = 0, folded = 0;
  for (const point of label) {
    original += point.length;
    folded += fold(point).length;
    offsets[folded] = original;
  }
  let start = 0, cursor = 0;
  const match = (token: string) => text.startsWith(token, cursor) && offsets[cursor + token.length] !== undefined;
  while (cursor < text.length) {
    if (offsets[cursor] === undefined) { cursor++; continue; }
    const protectedName = protectedNames.find(match);
    if (protectedName) { cursor += protectedName.length; continue; }
    const separator = separators.find(match);
    if (!separator) { cursor++; continue; }
    append(label.slice(start, offsets[cursor]));
    cursor += separator.length;
    start = offsets[cursor];
  }
  if (!start) return label;
  append(label.slice(start));
  return names.size ? [...names.values()].join(display.joiner) : label;
}
