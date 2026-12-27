import { hasScheme, isPrivateHost } from '@/lib/serverUrls';
import { withDeadline } from './deadline';
import { normalizeUrl } from './subsonic';

const PROBE_MS = 4000;

/** Check the scheme with an unauthenticated request before sending credentials. */
async function answers(url: string): Promise<boolean> {
  try {
    const status = await withDeadline(PROBE_MS, async (signal) => (await fetch(`${url}/`, { signal })).status);
    // HTTPS listeners sometimes send a 400 to plain HTTP.
    return status !== 400;
  } catch {
    return false;
  }
}

export async function resolveServerUrl(typed: string): Promise<string> {
  const https = normalizeUrl(typed);
  if (hasScheme(typed) || !isPrivateHost(https)) return https;
  const http = https.replace(/^https:/i, 'http:');
  const plain = answers(http);
  if (await answers(https)) return https;
  return (await plain) ? http : https;
}
