import type { Song } from '@/api/subsonic';
import { openLocalTagFile, type LocalTagFile } from '../../modules/listening-tools';
import { duplicateSongSuffix } from './duplicateSongs';

type AudioInfo = Pick<Song, 'suffix' | 'bitRate' | 'samplingRate' | 'bitDepth' | 'channelCount'> & { size?: number };

// Only read seekable local storage. SAF can also point at a cloud drive.
const device = /^(?:file:\/\/\/|content:\/\/(?:media|com\.android\.(?:externalstorage|providers\.(?:media|downloads))\.documents)\/)/;
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const code = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

function dimensions(samplingRate: number, channelCount: number, bitDepth?: number): AudioInfo {
  if (samplingRate < 8000 || samplingRate > 768000 || !channelCount || channelCount > 32) return {};
  return { samplingRate, channelCount, ...(bitDepth && bitDepth <= 64 ? { bitDepth } : {}) };
}

/** Bound MP4 probing to the start of moov. Skip mdat (the audio) by offset
 * even when it comes before moov. Only ALAC's config has a real bit depth:
 * an AAC sample entry typically says "16" regardless of the source. */
async function mp4(file: LocalTagFile, head: Uint8Array, current: () => boolean): Promise<AudioInfo> {
  let at = 0, bytes = head;
  for (let i = 0; i < 10 && current(); i++) {
    if (at + 8 > (file.size ?? Infinity)) break;
    if (at) bytes = await file.read(at, 16);
    if (bytes.length < 8) break;
    let length = view(bytes).getUint32(0), header = 8;
    if (length === 1 && bytes.length >= 16) {
      length = view(bytes).getUint32(8) * 2 ** 32 + view(bytes).getUint32(12);
      header = 16;
    }
    if (length < header || !Number.isSafeInteger(at + length)) break;
    if (code(bytes, 4) === 'moov' && current()) {
      const info = await file.read(at + header, Math.min(length - header, 4096));
      return sampleEntry(info);
    }
    at += length;
  }
  return {};
}

function sampleEntry(bytes: Uint8Array): AudioInfo {
  let start = 0;
  const data = view(bytes);
  for (const box of ['trak', 'mdia', 'minf', 'stbl', 'stsd']) {
    while (start + 8 <= bytes.length && code(bytes, start + 4) !== box) {
      const length = data.getUint32(start);
      if (length < 8) return {};
      start += length;
    }
    if (start + 8 > bytes.length) return {};
    start += 8;
  }
  const entry = start + 8; // stsd version, flags and sample count
  if (entry + 36 > bytes.length) return {};
  const codec = code(bytes, entry + 4);
  if (codec === 'mp4a') return dimensions(data.getUint16(entry + 32), data.getUint16(entry + 24));
  if (codec === 'alac' && entry + 72 <= bytes.length && code(bytes, entry + 40) === 'alac') {
    return dimensions(data.getUint32(entry + 68), bytes[entry + 57], bytes[entry + 53]);
  }
  return {};
}

async function inspect(file: LocalTagFile, song: Song, current: () => boolean): Promise<AudioInfo> {
  let bytes = await file.read(0, 256);
  if (!current() || bytes.length < 10) return {};
  if (code(bytes, 4) === 'ftyp') return mp4(file, bytes, current);
  let start = 0;
  if (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) {
    // Skip ID3v2 in one seek. In particular, never read embedded pictures.
    if (bytes.subarray(6, 10).some(b => b >= 128)) return {};
    start = 10 + (bytes[6] << 21) + (bytes[7] << 14) + (bytes[8] << 7) + bytes[9];
    if (bytes[3] === 4 && bytes[5] & 16) start += 10;
    if (start + 4 > (file.size ?? Infinity)) return {};
    bytes = start + 64 <= bytes.length ? bytes.subarray(start) : await file.read(start, 64);
  }
  const data = view(bytes);
  if (bytes.length >= 42 && code(bytes, 0) === 'fLaC' && (data.getUint32(4) & 0x7fffffff) === 34) {
    const fields = data.getUint32(18);
    return { ...dimensions(fields >>> 12, ((fields >>> 9) & 7) + 1, ((fields >>> 4) & 31) + 1), suffix: 'flac' };
  }
  if (bytes.length >= 36 && code(bytes, 0) === 'RIFF' && code(bytes, 8) === 'WAVE' && code(bytes, 12) === 'fmt ') {
    const format = data.getUint16(20, true);
    if (format === 1 || format === 3 || format === 65534) {
      return { ...dimensions(data.getUint32(24, true), data.getUint16(22, true), data.getUint16(34, true)), suffix: 'wav' };
    }
  }
  if (bytes.length >= 4 && bytes[0] === 255 && (bytes[1] & 0xe6) === 0xe2) {
    const version = (bytes[1] >> 3) & 3, index = (bytes[2] >> 2) & 3;
    if (version === 1 || index === 3) return {};
    const rate = [44100, 48000, 32000][index] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const mono = bytes[3] >> 6 === 3;
    const info = { suffix: 'mp3', ...dimensions(rate, mono ? 1 : 2) };
    // The first frame of a VBR file is often just a low-bitrate seek index.
    const xing = code(bytes, 4 + (version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17)));
    if (xing === 'Xing' || code(bytes, 36) === 'VBRI') return { ...info, ...average(file, song, start) };
    const table = version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
    const bitRate = table[bytes[2] >> 4];
    return bitRate ? { ...info, bitRate } : info;
  }
  return {};
}

function average(file: LocalTagFile, song: Song, skip = 0): AudioInfo {
  const seconds = song.duration ?? 0;
  const kbps = Math.round(((file.size ?? 0) - skip) * 8 / (1000 * seconds));
  return seconds > 0 && kbps > 0 && kbps <= 100000 ? { bitRate: kbps } : {};
}

async function enrich(song: Song, current: () => boolean): Promise<Song> {
  const uri = song.localUri;
  if (!uri || !device.test(uri) || !song.id.startsWith('local:') || song.url || song.cueSourceId ||
      song.cueStartSec != null || song.dlBytes || song.dlBitRate) return song;
  const suffix = duplicateSongSuffix(song);
  const props: AudioInfo = suffix ? { suffix } : {};
  const file = await openLocalTagFile(uri).catch(() => null);
  if (file) {
    try {
      if (current()) {
        if (file.size && file.size > 0 && Number.isSafeInteger(file.size)) props.size = file.size;
        const parsed = await inspect(file, song, current).catch(() => ({}));
        Object.assign(props, !song.bitRate && props.size ? average(file, song) : {}, parsed);
      }
    } finally {
      await file.close().catch(() => {});
    }
  }
  return { ...song, ...props };
}

/** Temporary detail rows only. Never write the library, start a scan, or
 * open more than four descriptors, including on an account/source switch. */
export async function enrichDuplicateCopies(songs: readonly Song[], current: () => boolean): Promise<Song[]> {
  const results = new Array<Song>(songs.length);
  let next = 0;
  async function worker() {
    while (current() && next < songs.length) {
      const i = next++;
      results[i] = await enrich(songs[i], current);
      if (i > 0 && i % 256 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, songs.length) }, worker));
  if (!current()) throw new Error('Analysis cancelled');
  return results;
}
