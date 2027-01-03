import type { Playlist } from '@/api/subsonic';

// Catalogue metadata can include unavailable entries. Count the rows that the
// account actually received, preserving duplicates. Leave the raw songCount
// untouched for download, edit, recovery and backup completeness checks.
type Observed = { count: number; changed?: string; reported?: number; beforeSummary?: boolean;
  signature: string; checkedAt?: number; review?: boolean; cached?: boolean };
export type PlaylistCounts = ReadonlyMap<string, Observed>;
export type StoredCount = { id: string; changed: string | null; count: number; signature?: string | null;
  checkedAt?: number | null; header?: string | null };

const REVIEW_AFTER = 10 * 60_000;
const MAX_DRIFT_AGE = 6 * 60 * 60_000;

// Navidrome advances changed when re-evaluating smart playlists. Compare the
// other summary fields, including aggregate duration if the server provides it.
function signature(p: Playlist) {
  return JSON.stringify([p.name, p.owner, p.created, p.songCount, (p as Playlist & {duration?: number}).duration,
    p.readonly]);
}

export function displayedCount(playlist: Playlist, counts?: PlaylistCounts) {
  const match = counts?.get(playlist.id);
  return match && match.changed === playlist.changed && match.reported === playlist.songCount
    && match.signature === signature(playlist) ? match.count : playlist.songCount;
}

/** Older mirrors only recorded the detail timestamp. The compact header is
 * available for long lists, so a matching, previously inconsistent smart
 * playlist can be rechecked once after upgrading without reading its songs. */
function legacyMatch(p: Playlist, row: StoredCount) {
  if (!row.header) return false;
  try {
    const detail: Playlist = JSON.parse(row.header);
    return detail.id === p.id && detail.changed === row.changed && (signature(detail) === signature(p)
      || (p.changed === row.changed && detail.songCount === row.count && signature({ ...detail, songCount: p.songCount }) === signature(p)));
  } catch { return false; }
}

export function restoredCounts(list: ReadonlyMap<string, Playlist>, stored: readonly StoredCount[], live: PlaylistCounts,
  navidrome = false, now = Date.now()) {
  const result = new Map<string, Observed>();
  for (const row of stored) {
    const p = list.get(row.id);
    if (!p || !Number.isSafeInteger(row.count) || row.count <= 0 || row.count === p.songCount) continue;
    const stable = signature(p);
    if (row.signature != null && row.signature !== stable) continue;
    if (row.header != null && !legacyMatch(p, row)) continue;
    const sameVersion = !!p.changed && p.changed === row.changed;
    const smart = p.readonly === true || (navidrome && p.readonly !== false);
    const age = row.checkedAt && Number.isSafeInteger(row.checkedAt) ? now - row.checkedAt : Infinity;
    // A genuinely older summary, non-date revision, lost version, or ordinary
    // edit must never pick up a correction meant for another revision.
    const forward = smart && p.changed && row.changed && Date.parse(p.changed) > Date.parse(row.changed);
    const unversioned = !p.changed && !row.changed;
    const confirmed = row.signature != null && age >= 0 && age < (smart ? MAX_DRIFT_AGE : REVIEW_AFTER);
    // A pre-upgrade row contains a *detail* timestamp. Like a live detail,
    // it may postdate the list endpoint. New checks store the actual summary
    // timestamp, so they can never override a rollback to an older version.
    const legacy = !row.signature && smart && row.header != null && p.changed && row.changed
      && Number.isFinite(Date.parse(p.changed)) && Number.isFinite(Date.parse(row.changed));
    if (!sameVersion && !legacy && !((forward || unversioned) && confirmed)) {
      // Only a previously confirmed mismatch can request a low-priority check.
      if (row.signature && (forward || unversioned) && p.songCount != null)
        result.set(p.id, { count: p.songCount, changed: p.changed, reported: p.songCount, signature: stable, cached: true, review: true });
      continue;
    }
    result.set(row.id, { count: row.count, changed: p.changed, reported: p.songCount, signature: stable,
      checkedAt: row.checkedAt ?? undefined, cached: true, review: !sameVersion && age >= REVIEW_AFTER });
  }
  // A detail fetched while SQLite was working has priority, including when
  // it confirms the summary and corrects an old mismatch.
  for (const [id, observation] of live) {
    const p = list.get(id);
    if (!p || observation.cached) continue;
    if (observation.changed !== p.changed && !(observation.beforeSummary && observation.changed && p.changed
      && Date.parse(observation.changed) > Date.parse(p.changed))) continue;
    if (observation.beforeSummary) result.set(id, { ...observation, beforeSummary: false, changed: p.changed, signature: signature(p), reported: p.songCount });
    else if (observation.reported === p.songCount && observation.signature === signature(p)
      && (p.changed || now - (observation.checkedAt ?? 0) < REVIEW_AFTER)) result.set(id, observation);
  }
  return result;
}

export function observeCount(counts: PlaylistCounts, summary: Playlist | undefined, detail: Playlist, count: number): PlaylistCounts {
  const row = summary ?? detail;
  if (row.id !== detail.id || (!count && detail.songCount)) return counts;
  if (row.changed && detail.changed && row.changed !== detail.changed
    && !(Date.parse(detail.changed) > Date.parse(row.changed))) return counts;
  const previous = counts.get(row.id);
  const stable = signature(row);
  if (previous?.count === count && previous.changed === row.changed && previous.signature === stable && !previous.cached
    && previous.checkedAt && Date.now() - previous.checkedAt < REVIEW_AFTER) return counts;
  const next = new Map(counts);
  next.set(row.id, { count, changed: row.changed, reported: row.songCount, beforeSummary: !summary, signature: stable, checkedAt: Date.now() });
  return next;
}
