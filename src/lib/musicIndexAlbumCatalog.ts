import * as Navidrome from '@/api/navidrome';
import * as Subsonic from '@/api/subsonic';
import { enabledFolderIds } from '@/store/libraries';
import { useAuthStore } from '@/store/auth';

type AlbumSummary = Subsonic.Album & { duration?: number; updatedAt?: string; importedAt?: string; missing?: boolean };
export interface IndexedAlbum { id: string; signature: string; count: number }
export interface AlbumListing {
  kind: 'navidrome' | 'subsonic';
  albums: Map<string, IndexedAlbum>;
}

const PAGE_SIZE = 300;
const ALBUM_LIMIT = 250_000;

/** Keep the captured credentials and library selection for the entire refresh. */
export function musicIndexAlbumSource() {
  const { auth, offline } = useAuthStore.getState();
  if (!auth || offline || auth.serverType === 'jellyfin' || auth.serverType === 'openlist') return null;
  const owner = auth;
  const folders = enabledFolderIds(owner);
  const scopes = folders ?? [undefined];
  const scopeKey = JSON.stringify(folders);

  async function scanRevision() {
    const status = await Subsonic.getScanStatus(owner).catch(() => undefined);
    if (JSON.stringify(enabledFolderIds(owner)) !== scopeKey) throw new Error('Catalogue sources changed');
    if (status?.scanning) throw new Error('The server is scanning its music library');
    return status?.lastScan;
  }

  async function listing(ensureCurrent: () => void): Promise<AlbumListing | null> {
    if (owner.serverType === 'navidrome' && (owner.ndPassword || owner.password)) {
      const native = await walkAlbums([undefined], (_scope, offset) => Navidrome.listCatalogAlbums(owner, PAGE_SIZE, offset, folders), ensureCurrent)
        .catch(() => null);
      ensureCurrent();
      if (native) return { kind: 'navidrome', albums: native };
    }
    const standard = await walkAlbums(scopes, (scope, offset) => Subsonic.getCatalogAlbumPage(owner, PAGE_SIZE, offset, scope), ensureCurrent)
      .catch(() => null);
    ensureCurrent();
    return standard ? { kind: 'subsonic', albums: standard } : null;
  }

  return {
    scanRevision,
    listing,
    album: (id: string) => Subsonic.getCatalogAlbumDetail(owner, id),
    songPage: async (count: number, offset: number, source: number) => ({
      songs: source < scopes.length ? await Subsonic.getSongList(owner, 'server', count, offset, scopes[source], true) : [],
      sourceCount: scopes.length,
    }),
  };
}

async function walkAlbums(scopes: readonly (string | undefined)[], page: (scope: string | undefined, offset: number) => Promise<AlbumSummary[] | null>,
  ensureCurrent: () => void): Promise<Map<string, IndexedAlbum> | null> {
  const albums = new Map<string, IndexedAlbum>();
  const seen = new Set<string>();
  for (const scope of scopes) {
    let offset = 0;
    while (true) {
      ensureCurrent();
      const result = await page(scope, offset);
      ensureCurrent();
      if (!result) return null;
      if (!result.length) break;
      for (const album of result) {
        const count = album?.songCount;
        if (!album || typeof album.id !== 'string' || !album.id || seen.has(album.id)
          || count === undefined || !Number.isSafeInteger(count) || count < 0) return null;
        seen.add(album.id);
        if (album.missing === true) continue;
        // Ignore account activity when deciding which release needs another read.
        const signature = JSON.stringify([scope, album.name, album.version, album.artist, album.artistId, album.artists,
          album.coverArt, album.songCount, album.duration, album.year, album.created, album.updatedAt, album.importedAt,
          album.genre, album.genres, album.releaseTypes, album.originalReleaseDate, album.releaseDate, album.explicitStatus]);
        albums.set(album.id, { id: album.id, signature, count });
      }
      offset += result.length;
      if (seen.size > ALBUM_LIMIT) return null;
    }
  }
  return albums;
}
