/** RenaSongs artwork carousel. Initial order and opt-in follow Primuse's
 * NowPlayingCarouselPolicy (chenqi92/primuse 2f4d2eea, AGPL-3.0-only). */
export const CAROUSEL_TOOLS = {
  explore: ['album', 'artist'],
  sound: ['equalizer', 'speed', 'output'],
  upNext: ['queue', 'shuffle', 'repeat'],
  stage: ['artwork', 'spectrum'],
  lyrics: ['lyrics'],
  comments: ['comments'],
} as const;
export type SidePage = keyof typeof CAROUSEL_TOOLS;
export type CarouselPage = SidePage | 'player';
export type CarouselTool = typeof CAROUSEL_TOOLS[SidePage][number];
export interface PlayerCarouselConfig {
  enabled: boolean;
  strip: boolean;
  pages: CarouselPage[];
  hidden: CarouselTool[];
}
export const DEFAULT_PLAYER_CAROUSEL: PlayerCarouselConfig = {
  enabled: false, strip: true, pages: ['explore', 'sound', 'player', 'upNext', 'stage'], hidden: [],
};

export function normalizePlayerCarousel(input: unknown): PlayerCarouselConfig {
  if (!input || typeof input !== 'object') return DEFAULT_PLAYER_CAROUSEL;
  const raw = input as Partial<PlayerCarouselConfig>;
  const pages = Array.isArray(raw.pages) ? Array.from(new Set(raw.pages.filter(key =>
    typeof key === 'string' && (key === 'player' || Object.hasOwn(CAROUSEL_TOOLS, key))))) : [];
  if (!pages.includes('player')) return DEFAULT_PLAYER_CAROUSEL;
  const hidden: CarouselTool[] = [];
  if (Array.isArray(raw.hidden)) {
    for (const group of Object.values(CAROUSEL_TOOLS) as readonly (readonly CarouselTool[])[]) {
      const off = group.filter(key => raw.hidden?.includes(key));
      // A visible face must always have at least one tool, even after importing stale preferences.
      if (off.length < group.length) hidden.push(...off);
    }
  }
  return { enabled: raw.enabled === true && pages.length > 1, strip: raw.strip !== false, pages, hidden };
}

/** Adjacent moves can cross the main player. Disabled faces rejoin at an outer edge. */
export function placeCarouselPage(pages: CarouselPage[], key: SidePage, delta: -1 | 0 | 1): CarouselPage[] {
  const from = pages.indexOf(key);
  const kept = pages.filter(page => page !== key);
  if (delta !== 0) {
    const pos = from === -1 ? (delta < 0 ? 0 : kept.length) : Math.max(0, from + delta);
    kept.splice(pos, 0, key);
  }
  return kept;
}

export function carouselDestination(index: number, pages: number, drag: number, velocity: number, size: number) {
  'worklet';
  const intent = drag + Math.max(-size, Math.min(size, velocity * .12));
  const step = Math.abs(intent) > Math.max(28, size * .22) ? -Math.sign(intent) : 0;
  return Math.max(0, Math.min(pages - 1, index + step));
}
