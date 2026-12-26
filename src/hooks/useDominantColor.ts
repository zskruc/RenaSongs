/**
 * Extracts a background color from the cover art (dominant color) and
 * normalizes it to a pleasant tone: saturation is clamped (to avoid neon) and
 * lightness is clamped to a narrow band, so that text and controls are always
 * legible regardless of the cover art. This is what Spotify/Apple Music do with
 * the cover color.
 *
 * Which band depends on the appearance: medium-dark under the dark theme, pale
 * under the light one. The tint has to be a shade of the page it sits on — a
 * dark tinted bar in the middle of a white app is not a tint, it is a hole —
 * and keeping it on the right side of the line is also what lets every screen
 * using it go on writing over it in the ordinary text colour.
 */
import { useEffect, useState } from 'react';

import { CACHED_COVER, COVER } from '@/api/data';
import { cachedCoverPath } from '@/components/Cover';
import { artworkAccentFromSample } from '@/lib/artworkAccentPalette';
import { artworkColorCache } from '@/lib/artworkColorCache';
import { BoundedCache } from '@/lib/boundedCache';
import { coverBrightness } from '@/lib/coverContrast';
import { colors as theme, useThemeMode, type ThemeMode } from '@/theme';

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue = (t: number) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    r = hue(h + 1 / 3);
    g = hue(h);
    b = hue(h - 1 / 3);
  }
  const to = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * The same hue at another lightness, saturation capped: a cover's colour made
 * into a fill or an ink that reads against the page (the player's controls).
 */
export function toneOf(hex: string, lightness: number, maxSaturation: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  return hslToHex(h, Math.min(s, maxSaturation), lightness);
}

/** Saturation of a hex color in HSL, or -1 if it cannot be read. */
function saturationOf(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return -1;
  return rgbToHsl(rgb[0], rgb[1], rgb[2])[1];
}

/**
 * Picks the accent from the four colors iOS returns.
 *
 * They come labeled by role, not by vibrancy: `background` is the dominant
 * area of the cover and `primary`, `secondary` and `detail` are the foreground
 * ones in order of how much of the cover they take. The dominant area is the
 * one that reads as "the color of this cover", so it wins whenever it carries
 * any color at all; the covers it fails on are the ones whose dominant area is
 * a white border or a black void, and there the foreground colors are all
 * there is. Among those, order beats saturation unless the gap is wide: a
 * small vivid detail should not push aside the color the cover is made of.
 */
function pickIosColor(
  background: string | undefined,
  primary: string | undefined,
  secondary: string | undefined,
  detail: string | undefined,
): string | undefined {
  const NEUTRAL = 0.15;
  const CLEARLY_MORE = 1.5;

  if (background && saturationOf(background) >= NEUTRAL) return background;

  let best: string | undefined;
  let bestSat = 0;
  for (const hex of [primary, secondary, detail]) {
    if (!hex) continue;
    const s = saturationOf(hex);
    if (s < NEUTRAL) continue;
    if (!best || s >= bestSat * CLEARLY_MORE) {
      best = hex;
      bestSat = s;
    }
  }

  return best || background;
}

/**
 * Clamps saturation and lightness into the readable band for the appearance.
 *
 * The light band is narrower and sits high (0.88–0.94): a pale wash keeps the
 * hue of the cover while leaving black text on it at well over the contrast the
 * dark band gives white text. Saturation is allowed a little further up there
 * because at that lightness a clamp of 0.55 comes out as grey.
 */
function normalize(hex: string, mode: ThemeMode, vivid: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  if (mode === 'light') {
    return vivid
      ? hslToHex(h, Math.min(s, 0.8), Math.min(Math.max(l, 0.82), 0.9))
      : hslToHex(h, Math.min(s, 0.7), Math.min(Math.max(l, 0.88), 0.94));
  }
  return vivid
    ? hslToHex(h, Math.min(s, 0.7), Math.min(Math.max(l, 0.28), 0.4))
    : hslToHex(h, Math.min(s, 0.55), Math.min(Math.max(l, 0.2), 0.32));
}

/**
 * Size asked for when the image is only going to be reduced to one colour.
 *
 * `getColors` downloads on its own — it doesn't share expo-image's cache — so
 * asking for the same 500 or 600 px the screen is already showing meant
 * fetching every cover twice at full size. A small copy quantizes to the same
 * colour for a fraction of the bytes.
 *
 * It's also one single size across the app: the player and the mini player had
 * to agree on one already, or the same song came out two different colours on
 * two screens. Now everything reads the same pixels.
 */
const PALETTE_SIZE = COVER.thumb;

/** The same cover, small, when it's a server cover URL — Subsonic asks for
 *  `size`, Jellyfin for `fillWidth`/`fillHeight`. Anything else (local files,
 *  radio art) is left exactly as it is. */
function paletteUri(uri: string): string {
  return uri.replace(/([?&](?:size|fillWidth|fillHeight)=)\d+/g, `$1${PALETTE_SIZE}`);
}

/** Both the background wash and app accent share the same small image decode. */
async function loadArtworkPalette(src: string, cacheOnly = false) {
  try {
    const readFallback = theme.surfaceHighlight;
    return await artworkColorCache.load(src, readFallback, async () => {
      const source = cacheOnly ? await cachedCoverPath(src) : src;
      if (!source || (cacheOnly && !/^(?:file|content):\/\//i.test(source))) return null;
      const { getColors, cache } = await import('react-native-image-colors');
      const options = { fallback: readFallback, cache: false, key: src, quality: 'high', accentSample: true } as const;
      const result = cache.getItem(src) ?? await getColors(source, options);
      if (!result) return null;
      const { accentPixels, ...colors } = result as typeof result & { accentPixels?: string };
      const swatches = Object.entries(colors).filter(([key]) => key !== 'platform' && key !== 'quality');
      if (!accentPixels && swatches.length > 0 && swatches.every(([, value]) => value === readFallback)) {
        cache.removeItem(src); return null;
      }
      // Keep only the selected seed. A null seed is a successfully read monochrome cover.
      if (accentPixels) return { ...colors, artworkAccent: artworkAccentFromSample(accentPixels) };
      // Web and older native runtimes supply only the approximate raw palette.
      const candidates = colors.platform === 'ios'
        ? [colors.background, colors.primary, colors.secondary, colors.detail]
        : [colors.dominant, colors.vibrant, colors.lightVibrant, colors.darkVibrant, colors.muted];
      const artworkAccent = candidates.find((hex) => {
        const rgb = hex && hexToRgb(hex);
        return !!rgb && hex !== readFallback && saturationOf(hex) >= 0.24 && Math.max(...rgb) > 32;
      }) ?? null;
      return { ...colors, artworkAccent };
    });
  } catch {
    return null;
  }
}

/** A failed read must stay retryable instead of caching a plain tint. */
async function readCoverColor(src: string, mode: ThemeMode, vivid: boolean): Promise<string | null> {
  const sample = await loadArtworkPalette(src);
  if (!sample) return null;
  const { colors: res, fallback } = sample;
  let color: string = fallback;
  if (res.platform === 'android') {
    // An absent vibrant swatch is the fallback, even when a monochrome cover has a dominant swatch.
    const found = [res.vibrant, res.darkVibrant, res.muted, res.dominant, res.average];
    color = found.find((value) => value && value !== fallback) || fallback;
  } else if (res.platform === 'ios') {
    color = pickIosColor(res.background, res.primary, res.secondary, res.detail) || fallback;
  } else if (res.platform === 'web') {
    color = res.vibrant || res.darkVibrant || res.dominant || fallback;
  }
  return normalize(color, mode, vivid);
}

function accentPaletteUri(uri: string): string {
  return paletteUri(uri.startsWith(CACHED_COVER) ? uri.slice(CACHED_COVER.length) : uri);
}

/** A theme change reuses the original hue, and a cache-only URL never starts a download. */
export function cachedArtworkAccent(uri: string): string | null | undefined {
  return artworkColorCache.peek(accentPaletteUri(uri))?.colors.artworkAccent;
}

export async function readArtworkAccent(uri: string): Promise<string | null> {
  const sample = await loadArtworkPalette(accentPaletteUri(uri), uri.startsWith(CACHED_COVER));
  return sample?.colors.artworkAccent ?? null;
}

/**
 * Colours already worked out, by palette URL, appearance and band. Filled as
 * covers are read, so a screen opened again draws its tint on the first frame
 * instead of starting from the plain one and jumping (which `getColors`'s own
 * cache cannot prevent: it answers asynchronously even when it has the answer).
 */
// Four normalized variants per recent source: light/dark × ordinary/vivid.
const resolved = new BoundedCache<string, string>(1024);
const pending = new Map<string, Promise<string | null>>();

function resolvedKey(src: string, mode: ThemeMode, vivid: boolean): string {
  return `${mode}|${vivid ? 'v' : 'c'}|${src}`;
}

function cachedTint(src: string, key: string): string | undefined {
  const color = resolved.get(key);
  // Current covers should keep their raw palette warm for a theme change.
  if (color) artworkColorCache.peek(src);
  return color;
}

/** A shared request fills the synchronous cache for UI reads and bounded warmup. */
function requestCoverTint(src: string, key: string, mode: ThemeMode, vivid: boolean): Promise<string | null> {
  const cached = cachedTint(src, key);
  if (cached) return Promise.resolve(cached);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = readCoverColor(src, mode, vivid).then((color) => {
    if (color) resolved.set(key, color);
    return color;
  });
  pending.set(key, request);
  void request.finally(() => { if (pending.get(key) === request) pending.delete(key); });
  return request;
}

/** Prepares the exact small-image cache used by useCoverTint, without a UI update. */
export async function prefetchCoverTint(uri: string | undefined, mode: ThemeMode, vivid = false): Promise<void> {
  await readSharedCoverTint(uri, mode, vivid);
}

/** Synchronous read for global controls: uses the same cache as the full player. */
export function cachedCoverTint(uri: string, mode: ThemeMode, vivid = false): string | undefined {
  if (uri.startsWith(CACHED_COVER)) return undefined;
  const src = paletteUri(uri);
  return cachedTint(src, resolvedKey(src, mode, vivid));
}

/** Read the same raw palette used by the tint. No extra artwork requests. */
export function cachedCoverBrightness(uri: string | undefined): number | undefined {
  if (!uri || uri.startsWith(CACHED_COVER)) return;
  const sample = artworkColorCache.peek(paletteUri(uri));
  if (!sample) return;
  const { colors, fallback } = sample;
  const value = colors.platform === 'android' ? [colors.average, colors.dominant]
    : colors.platform === 'ios' ? [colors.background] : [colors.dominant];
  const readable = value.find((color) => !!color && color !== fallback);
  return readable ? coverBrightness(readable) : undefined;
}

/** Joins the existing pending decode; no additional image sampling or download. */
export async function readSharedCoverTint(uri: string | undefined, mode: ThemeMode, vivid = false): Promise<string | null> {
  if (!uri || uri.startsWith(CACHED_COVER)) return null;
  const src = paletteUri(uri);
  return requestCoverTint(src, resolvedKey(src, mode, vivid), mode, vivid);
}

/**
 * The cover's colour, and whether it is known yet. `known` is false only
 * while a cover nobody has read before is being read: a screen can keep its
 * tint out of sight until then and fade it in, rather than paint the plain
 * one first and jump.
 *
 * `vivid` is a brighter, more saturated band for a header that fades into the
 * page, where the colour is behind the title rather than under body text.
 */
export function useCoverTint(uri?: string, vivid = false): { color: string; known: boolean } {
  // Switching appearance re-runs the whole thing: the palette `getColors`
  // returns is cached, so this is a second pass through `normalize` and not a
  // second download.
  const mode = useThemeMode();
  // A cover marked as cache-only (offline, see `CACHED_COVER`) is not a URL
  // and is not ours to fetch: `getColors` downloads on its own, so it would
  // be exactly the request offline mode is there to avoid. The tint stays the
  // plain one, which is what a cover nobody can see should look like.
  const readable = !!uri && !uri.startsWith(CACHED_COVER);
  const src = readable ? paletteUri(uri) : undefined;
  const key = src ? resolvedKey(src, mode, vivid) : undefined;
  const [read, setRead] = useState<{ key: string; color: string } | undefined>(undefined);
  const cachedAtRender = src && key ? cachedTint(src, key) : undefined;

  useEffect(() => {
    // A warmup may resolve between render and effect. Only skip a cache value
    // this render already consumed; otherwise join even an already-ready read.
    if (!src || !key || cachedAtRender) return;
    let active = true;
    // Keyed by the small URL: two screens showing the same cover at different
    // sizes now share one cached palette. `quality` is read on iOS only, where
    // it decides how much of the image is looked at before averaging, and the
    // URL above already brought the cover down to `PALETTE_SIZE`, so there is
    // nothing to save by looking at less than all of it.
    requestCoverTint(src, key, mode, vivid).then((color) => {
      // Failure only answers this screen; the shared cache remains retryable.
      if (active) setRead({ key, color: color ?? theme.surfaceHighlight });
    });
    return () => {
      active = false;
    };
  }, [src, key, mode, vivid, cachedAtRender]);

  if (!key) return { color: theme.surfaceHighlight, known: true };
  const color = cachedAtRender ?? (read?.key === key ? read.color : undefined);
  return color ? { color, known: true } : { color: theme.surfaceHighlight, known: false };
}

/**
 * The cover's colour (see `useCoverTint`). While a new cover is being read the
 * last colour stays, so the player moving on to the next song eases from one
 * tint to the other instead of passing through the plain one.
 */
export function useDominantColor(uri?: string, vivid = false): string {
  const { color, known } = useCoverTint(uri, vivid);
  const [last, setLast] = useState(color);
  if (known && color !== last) setLast(color);
  return known ? color : last;
}
