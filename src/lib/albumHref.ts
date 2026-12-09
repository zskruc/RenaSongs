/** Carry the originating song so offline album lookup can recover a changed album id. */
export function songAlbumHref(albumId: string, songId: string): string {
  return `/album/${encodeURIComponent(albumId)}?song=${encodeURIComponent(songId)}`;
}
