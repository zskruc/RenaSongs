/** A caller must still check the recording against the current catalog. */
import type { Song } from '@/api/subsonic';
import { lyricRecordingKey, validLyricDocument, type LyricCandidate } from '../lyricDocuments';
export type SavedChoice = { recording: string; candidate: LyricCandidate };
export function lyricIdentity(recording: string): Song {
  if (typeof recording !== 'string' || recording.length > 20000) throw Error('Invalid recording');
  const [id, title, artist, album, duration] = JSON.parse(recording);
  const song = { id, title, artist, album, duration };
  if (!id || !title || ![id, title, artist, album].every(v => typeof v === 'string') ||
    /^(?:file|https?|content):/i.test(id) || !Number.isFinite(duration) || duration < 0 ||
    lyricRecordingKey(song) !== recording) throw Error('Invalid recording');
  return song;
}
export function validateChoices(raw: unknown): SavedChoice[] {
  if (!Array.isArray(raw) || raw.length > 100000) throw Error('Invalid lyric backup');
  return raw.map(item => {
    const { recording, candidate: c } = item as SavedChoice;
    lyricIdentity(recording);
    if (!c || !c.id || typeof c.id !== 'string' || c.id.length > 256 || /^(?:https?|file|content):/i.test(c.id)
      || (c.label != null && (typeof c.label !== 'string' || c.label.length > 2048))
      || !['automatic','server','sidecar-ttml','sidecar-lrc','embedded','lrclib','provider'].includes(c.kind)
      || !validLyricDocument(c.lyrics) || JSON.stringify(c.lyrics).length > 1000000) throw Error('Invalid lyric backup');
    return { recording, candidate: { id: c.id, label: c.label, kind: c.kind, lyrics: c.lyrics } };
  });
}
