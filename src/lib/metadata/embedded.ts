import type { Song } from '@/api/subsonic';
import { getSong } from '@/api/data';
import { readTags } from '@/lib/localLibrary';
import { ownedAudioUri } from '@/lib/ownedAudio';
import { metadataFields, sourceSong } from '@/lib/localMetadata';
import { readLocalCustomization, writeLocalCustomization } from '@/lib/localCustomizations';
import { validMetadataPatch, type LocalSongMetadata, type SongMetadataPatch } from '@/lib/localCustomizationModels';
import { saveEmbeddedMetadataArtwork } from './artwork';
import { metadataCheck, type ScrapeField, type ScrapeOperation } from './models';

export async function readEmbeddedSelection(ids: readonly string[], operation: ScrapeOperation) {
  const songs: Song[] = [];
  const unavailable: { id: string; issue: string }[] = [];
  for (let index = 0; index < ids.length; index += 8) {
    metadataCheck(operation);
    const batch = ids.slice(index, index + 8);
    const found = await Promise.all(batch.map(getSong));
    metadataCheck(operation);
    found.forEach((song, at) => {
      if (song?.id === batch[at]) songs.push(sourceSong(song));
      else unavailable.push({ id: batch[at], issue: 'Download the audio or choose a local file first' });
    });
  }
  return { songs, unavailable, scanned: ids.length, done: true };
}

/** Reading a tag updates an independent display layer. User edits always win. */
export async function refreshEmbeddedMetadata(
  song: Song,
  fields: readonly ScrapeField[],
  operation: ScrapeOperation,
  artworkSeen: Set<string>,
  artworkChanged: () => void,
): Promise<{ status: 'done' | 'skipped'; issue?: string }> {
  metadataCheck(operation);
  const raw = sourceSong(song), uri = ownedAudioUri(raw);
  if (!uri) return { status: 'skipped', issue: 'Download the audio or choose a local file first' };
  const wantsCover = fields.includes('cover');
  const tags = await readTags(uri, wantsCover ? undefined : 16_384);
  metadataCheck(operation);
  if (ownedAudioUri(raw) !== uri) throw new Error('Local metadata changed. Review again.');
  if (!tags) throw new Error('Could not read the file tags');

  const changes: SongMetadataPatch = {};
  for (const field of ['title', 'artist', 'albumArtist', 'album', 'year', 'track', 'discNumber'] as const) {
    // The title, track artist and number in the disc-image file describe the
    // physical file. Use the CUE sheet's chapter-specific values instead.
    if (raw.cueSourceId && (field === 'title' || field === 'artist' || field === 'track')) continue;
    const value = tags[field];
    if (fields.includes(field) && value && validMetadataPatch({ [field]: value })) Object.assign(changes, { [field]: value });
  }
  const genre = tags.genre?.trim();
  if (fields.includes('genres') && genre && validMetadataPatch({ genres: [{ name: genre }] })) {
    changes.genres = [{ name: genre }];
    changes.genre = genre;
  }

  let saved = false;
  if (Object.keys(changes).length) {
    const before = await readLocalCustomization<LocalSongMetadata>(operation.scope, 'song-metadata', raw.id, operation.current);
    metadataCheck(operation);
    const embedded = { ...before?.embedded, ...changes };
    if (JSON.stringify(embedded) !== JSON.stringify(before?.embedded)) {
      const next: LocalSongMetadata = {
        version: 1, patch: before?.patch ?? {}, original: before?.original ?? metadataFields(raw), embedded,
        ...(raw.albumId ? { albumId: raw.albumId } : {}), ...(raw.artistId ? { artistId: raw.artistId } : {}),
      };
      await writeLocalCustomization(operation.scope, 'song-metadata', raw.id, next, operation.current, { notify: false, expected: before });
      saved = true;
    }
  }
  if (wantsCover && tags.coverBase64) {
    const kind = raw.albumId ? 'album' : 'song', id = raw.albumId ?? raw.id;
    const key = `${kind}:${id}`;
    if (!artworkSeen.has(key)) {
      if (await saveEmbeddedMetadataArtwork(tags.coverBase64, kind, id, operation)) {
        artworkChanged();
        saved = true;
      }
      artworkSeen.add(key);
    }
  }
  return saved ? { status: 'done' } : { status: 'skipped', issue: 'No new embedded metadata' };
}
