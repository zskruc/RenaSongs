/** Geometry and presentation choices follow chenqi92/primuse 2f4d2eea (AGPL-3.0-only). */
export type HomeHeroStyle = 'classic' | 'carousel' | 'medium' | 'large' | 'wall';
export type HomeHeroBackdrop = 'automatic' | 'gradient' | 'glow' | 'flow';

/** Keys are the stable grid routes, never positions, artwork URLs or titles.
 * Omitted backdrop follows the layout. Explicit automatic follows the media. */
export type HomeHeroCardAppearance = { backdrop?: HomeHeroBackdrop; hideTitle?: boolean };
export type HomeHeroCards = Record<string, HomeHeroCardAppearance>;
export type HomeHeroCardChange = (key: string, patch: HomeHeroCardAppearance) => void;

export function heroCardKey(key: string) {
  return key === '/favorites' || (key.length <= 512 && /^\/(album|playlist)\/[^?#\x00-\x1f]+$/.test(key));
}

export function parseHeroCards(value: unknown): HomeHeroCards | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const result: HomeHeroCards = {};
  for (const [key, entry] of Object.entries(value).slice(-256)) {
    if (!heroCardKey(key) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const row: HomeHeroCardAppearance = {};
    if (entry.backdrop === homeHeroBackdrop(entry.backdrop)) row.backdrop = entry.backdrop;
    if (entry.hideTitle === true) row.hideTitle = true;
    if (row.hideTitle || row.backdrop) result[key] = row;
  }
  return Object.keys(result).length ? result : undefined;
}

export function updateHeroCards(cards: HomeHeroCards | undefined, key: string, patch: HomeHeroCardAppearance) {
  if (!heroCardKey(key)) return cards;
  const next = { ...cards };
  delete next[key];
  next[key] = { ...cards?.[key], ...patch };
  return parseHeroCards(next);
}

export type HomeHeroItem = {
  key: string;
  href: string;
  name: string;
  cover?: string;
  subtitle?: string;
  favorites?: boolean;
};

export function homeHeroStyle(value: unknown): HomeHeroStyle {
  return value === 'carousel' || value === 'medium' || value === 'large' || value === 'wall' ? value : 'classic';
}

export function homeHeroBackdrop(value: unknown): HomeHeroBackdrop {
  return value === 'gradient' || value === 'glow' || value === 'flow' ? value : 'automatic';
}

export function cardBackdrop(backdrop: HomeHeroBackdrop, medium: boolean, item: HomeHeroItem, cards?: HomeHeroCards) {
  backdrop = cards?.[item.href]?.backdrop ?? backdrop;
  if (backdrop !== 'automatic') return backdrop;
  return medium || item.href.startsWith('/album/') ? 'gradient' : 'flow';
}

/** Primuse HomeHeroFeaturedMetrics, with the available width already inset by the host. */
export function heroCardSize(width: number, medium: boolean, shortHeight?: number) {
  const compact = !!shortHeight && width >= 240;
  const card = compact ? Math.min(width, medium ? 280 : 340)
    : Math.min(width, medium ? 240 : 360, Math.max(medium ? 150 : 200, Math.round(width * (medium ? 0.48 : 0.76))));
  const art = compact ? Math.min(medium ? 120 : 150, Math.max(100, Math.round(shortHeight * (medium ? 0.32 : 0.4)))) : card;
  return { compact, card, art };
}

/** Nearest copy on a continuous ring, including negative drags across the first cover. */
export function heroDistance(slot: number, position: number, count: number) {
  'worklet';
  if (count <= 1) return 0;
  const distance = slot - position;
  return distance - count * Math.round(distance / count);
}

export function heroInView(top: number, height: number, scroll: number, viewport: number) {
  'worklet';
  return height > 0 && top + height > scroll && top < scroll + viewport;
}

/** Cover the rotated bounds, plus one repeat per row for seamless drift.
 * The home grid supplies at most eight items. Cap unusually wide windows
 * and imported lists so the number of mounted image views stays bounded. */
export function heroWall(width: number, count: number, shortHeight?: number) {
  const card = Number.isFinite(width) ? Math.max(1, Math.min(1180, width)) : 361;
  const height = shortHeight ? Math.min(190, Math.max(130, Math.round(shortHeight * 0.42)))
    : Math.min(260, Math.max(180, Math.round(card * 0.56)));
  const tilt = 8;
  const angle = tilt * Math.PI / 180;
  const gap = 8;
  const side = Math.max(44, Math.ceil((card * Math.sin(angle) + height * Math.cos(angle) - 3 * gap) / 4));
  const span = Math.ceil(card * Math.cos(angle) + height * Math.sin(angle)) + 2 * gap;
  const step = side + gap;
  const perRow = Math.min(count, Math.max(3, Math.ceil(Math.min(count, 24) / 4)));
  const columns = Math.ceil(span / step) + perRow + 1;
  return { card, height, tilt, gap, side, span, step, perRow, columns };
}
