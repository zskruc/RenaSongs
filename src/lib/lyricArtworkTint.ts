/**
 * Matches PrimuseKit's LyricsArtworkTintPolicy at 74ad58d9.
 * Copyright (c) 2026 Welape, MIT (licenses/PRIMUSE-MIT.txt).
 */
function luminance([r, g, b]: number[]): number {
  const linear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function channels(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/** A neutral cover falls back to the lyric view's own foreground. */
export function lyricArtworkTint(hex: string | null | undefined, dark: boolean): string | undefined {
  if (!hex || !/^#[a-f\d]{6}$/i.test(hex)) return;
  const rgb = channels(hex);
  const max = Math.max(...rgb), delta = max - Math.min(...rgb);
  if (!max || delta / max < 0.08) return;

  const saturation = dark ? Math.max(0.4, Math.min(0.62, delta / max)) : Math.max(0.6, delta / max);
  const brightness = dark ? 1 : Math.max(0.35, Math.min(0.55, max));
  // Keeping each channel's position in the min/max range preserves the hue.
  const seed = rgb.map((channel) => brightness * (1 - saturation * (max - channel) / delta));
  const mix = (amount: number) => seed.map((channel) =>
    Math.round((channel + ((dark ? 1 : 0) - channel) * amount) * 255) / 255);
  const sufficient = (color: number[]) => dark ? luminance(color) >= 0.4 : luminance(color) <= 0.12;
  let color = mix(0);
  if (!sufficient(color)) {
    // Check the quantized RGB so rounding to 8-bit channels cannot undo the correction.
    let low = 0, high = 1;
    for (let step = 0; step < 16; step++) {
      const mid = (low + high) / 2;
      if (sufficient(mix(mid))) high = mid;
      else low = mid;
    }
    color = mix(high);
  }
  return '#' + color.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Keep the chosen colors intact in the picker. Only correct low-contrast option labels. */
export function lyricPreviewTint(hex: string, dark: boolean): string {
  const value = luminance(channels(hex));
  if (dark ? value >= 0.18 : value <= 0.28) return hex;
  return lyricArtworkTint(hex, dark) ?? (dark ? '#FFFFFF' : '#171719');
}
