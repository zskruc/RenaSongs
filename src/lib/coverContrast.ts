function channels(hex: string): number[] | undefined {
  if (!/^#?[0-9a-f]{6}$/i.test(hex)) return;
  const value = Number.parseInt(hex.replace(/^#/, ''), 16);
  return [value >> 16 & 255, value >> 8 & 255, value & 255];
}

export function coverBrightness(hex: string): number | undefined {
  const rgb = channels(hex);
  if (rgb) return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

function extraWash(brightness: number | undefined, light: boolean): number {
  if (brightness === undefined || !Number.isFinite(brightness)) return 0;
  const mismatch = light ? 0.5 - brightness : brightness - 0.5;
  return Math.max(0, Math.min(1, mismatch * 2));
}

/** Preserve the default scrim unless the artwork crosses the theme midpoint. */
export function coverContrastWash(brightness: number | undefined, light: boolean, fallback: string): string {
  const extra = extraWash(brightness, light);
  if (extra === 0) return fallback;
  const channel = light ? 255 : 0;
  const alpha = (light ? 0.5 : 0.42) + 0.23 * extra;
  return `rgba(${channel},${channel},${channel},${alpha.toFixed(3)})`;
}

/** Tone down the matching solid tint without adding an image layer to the list. */
export function readableCoverGradient(tint: string, background: string, brightness: number | undefined, light: boolean): string {
  const factor = 0.32 * extraWash(brightness, light);
  const ink = channels(tint), base = channels(background);
  if (!factor || !ink || !base) return tint;
  return `#${ink.map((value, index) => Math.round(value + (base[index] - value) * factor).toString(16).padStart(2, '0')).join('')}`;
}
