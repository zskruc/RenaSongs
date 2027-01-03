import type { SubsonicAuth } from '@/api/backend';

/** Profile-scoped capability probe. Loading and seeking can race on the first
 * track, so they share the in-flight answer as well as the cached result. */
export function createTranscodeOffsetProbe(
  currentAuth: () => SubsonicAuth | null,
  check: (auth: SubsonicAuth) => Promise<boolean>,
) {
  let supported: boolean | null = null;
  let pending: Promise<boolean> | null = null;

  async function ensure(): Promise<boolean> {
    if (supported != null) return supported;
    if (pending) return pending;
    const auth = currentAuth();
    if (!auth) return false; // No session yet. Don't cache this answer.
    const asking = check(auth).then((answer) => {
      if (pending === asking) supported = answer;
      return answer;
    }).catch(() => false).finally(() => {
      // Retry transient failures and leave a newer profile's probe alone.
      if (pending === asking) pending = null;
    });
    pending = asking;
    return asking;
  }

  return {
    ensure,
    get supported() { return supported; },
    reset() {
      supported = null;
      pending = null;
    },
  };
}
