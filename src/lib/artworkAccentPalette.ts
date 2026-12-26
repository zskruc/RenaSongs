/**
 * Hue selection thresholds follow Primuse's ArtworkAccentPixelPolicy at
 * 1287334d22c00bbf864f35928ed67f1afd427de8. Copyright (c) 2026 Welape,
 * MIT license (see licenses/PRIMUSE-MIT.txt).
 */
const PIXEL_STRIDE = 4;
const MAX_SAMPLE_BYTES = 40 * 40 * PIXEL_STRIDE;
const MAX_ENCODED_LENGTH = Math.ceil(MAX_SAMPLE_BYTES / 3) * 4;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const HUE_BUCKETS = 24;
const FULL_TURN = 2 * Math.PI;

function decodeSample(encoded: string): string | null {
  if (typeof encoded !== 'string' || encoded.length < 8 || encoded.length > MAX_ENCODED_LENGTH ||
    encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;

  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const byteCount = encoded.length * 3 / 4 - padding;
  if (byteCount > MAX_SAMPLE_BYTES || byteCount % PIXEL_STRIDE !== 0) return null;

  // Reject nonzero pad bits as well as whitespace and misplaced padding.
  const lastSextet = BASE64_ALPHABET.indexOf(encoded[encoded.length - 1 - padding]);
  const unusedBits = padding === 2 ? 15 : padding === 1 ? 3 : 0;
  if ((lastSextet & unusedBits) !== 0) return null;
  try {
    const decoded = globalThis.atob(encoded);
    return decoded.length === byteCount ? decoded : null;
  } catch {
    return null;
  }
}

function hueBuckets() {
  return Array.from({ length: HUE_BUCKETS }, () => ({
    count: 0, saturationSum: 0, brightnessSum: 0,
    weight: 0, x: 0, y: 0, weightedSaturation: 0, weightedBrightness: 0,
  }));
}

type HueBucket = ReturnType<typeof hueBuckets>[number];

function strongest(buckets: HueBucket[], qualifies: (bucket: HueBucket) => boolean): HueBucket | undefined {
  let winner: HueBucket | undefined;
  for (const bucket of buckets) {
    if (bucket.weight > (winner?.weight ?? 0) && qualifies(bucket)) winner = bucket;
  }
  return winner;
}

function colorFromBucket(bucket: HueBucket): string {
  const hue = Math.atan2(bucket.y, bucket.x) / FULL_TURN;
  const sector = (hue + 1) % 1 * 6;
  const brightness = bucket.weightedBrightness / bucket.weight;
  const chroma = brightness * bucket.weightedSaturation / bucket.weight;
  const intermediate = chroma * (1 - Math.abs(sector % 2 - 1));
  const offset = brightness - chroma;
  const channels = [
    [chroma, intermediate, 0], [intermediate, chroma, 0], [0, chroma, intermediate],
    [0, intermediate, chroma], [intermediate, 0, chroma], [chroma, 0, intermediate],
  ][Math.floor(sector)];
  return `#${channels.map((channel) => Math.round((channel + offset) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Selects a raw sRGB accent from a native Base64 straight-alpha RGBA sample. */
export function artworkAccentFromSample(encoded: string): string | null {
  const rgba = decodeSample(encoded);
  if (!rgba) return null;

  const vivid = hueBuckets();
  const pastel = hueBuckets();
  let visiblePixels = 0;
  for (let pixel = 0; pixel < rgba.length; pixel += PIXEL_STRIDE) {
    if (rgba.charCodeAt(pixel + 3) < 192) continue;
    visiblePixels++;

    const red = rgba.charCodeAt(pixel);
    const green = rgba.charCodeAt(pixel + 1);
    const blue = rgba.charCodeAt(pixel + 2);
    const maximum = Math.max(red, green, blue);
    const brightness = maximum / 255;
    if (brightness <= 0.10) continue;
    const delta = maximum - Math.min(red, green, blue);
    const saturation = delta / maximum;
    if (saturation < 0.07) continue;
    const isVivid = saturation >= 0.24;
    if (!isVivid && brightness < 0.60) continue;

    let hueSector: number;
    if (maximum === red) hueSector = (green - blue) / delta;
    else if (maximum === green) hueSector = 2 + (blue - red) / delta;
    else hueSector = 4 + (red - green) / delta;
    const hue = (hueSector + 6) % 6 / 6;
    // Center buckets on the hue circle so reds on either side of zero meet.
    const index = Math.round(hue * HUE_BUCKETS) % HUE_BUCKETS;
    const bucket = (isVivid ? vivid : pastel)[index];
    const weight = saturation * saturation * (0.55 + 0.45 * brightness);
    const angle = hue * FULL_TURN;
    bucket.count++;
    bucket.saturationSum += saturation;
    bucket.brightnessSum += brightness;
    bucket.weight += weight;
    bucket.x += Math.cos(angle) * weight;
    bucket.y += Math.sin(angle) * weight;
    bucket.weightedSaturation += saturation * weight;
    bucket.weightedBrightness += brightness * weight;
  }

  // Use a real vivid area first, then a small bright mark, then a coherent
  // pastel area. Opaque neutral pixels count toward the visible area.
  const vividArea = Math.max(8, Math.floor(visiblePixels / 200));
  const winner = strongest(vivid, (bucket) => bucket.count >= vividArea)
    ?? strongest(vivid, (bucket) => bucket.count >= 4 && bucket.saturationSum >= bucket.count * 0.45 &&
      bucket.brightnessSum >= bucket.count * 0.40)
    ?? strongest(pastel, (bucket) => bucket.count >= visiblePixels * 0.20);
  return winner ? colorFromBucket(winner) : null;
}
