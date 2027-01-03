/** Finishing startup is allowed after a failed read. A destructive decision is
 * allowed only on a successful, still-current catalog for the same account. */
export interface DownloadsView {
  files: Record<string, string>;
  hydrated: boolean;
  catalogReady: boolean;
}

export function canPrune(snapshot: DownloadsView, live: DownloadsView): boolean {
  return snapshot.hydrated && snapshot.catalogReady && live.hydrated && live.catalogReady
    && snapshot.files === live.files;
}
