import { safeScraperProfile, scraperImportSummary, validateScraperProfile, type ScraperProfile } from '../../lib/metadata/config';
import { BUILTIN_PROVIDERS, metadataUrl, RULE_FIELDS, validMetadataSettings, type MetadataSettings } from '../../lib/metadata/models';

export const CONFIG_LIMIT = 131072;
export const CONFIG_ERRORS = [
  'Configuration is too large', 'Invalid scraper configuration', 'Use an HTTP or HTTPS endpoint',
  'Add a search or lyrics endpoint', 'Invalid parsing script', 'Invalid scraper secrets',
  'Put private query values in local secrets', 'Put private body values in local secrets',
  'Choose between 1 and 20 sources', 'Source ID is reserved or duplicated',
  'Keep the original source ID when editing', 'Too many saved sources', 'Sharing is unavailable',
  'Use an HTTPS configuration URL', 'Could not read the JSON configuration',
];

function checkSize(text: string) {
  if (text.length > CONFIG_LIMIT || new TextEncoder().encode(text).length > CONFIG_LIMIT) throw new Error('Configuration is too large');
}

/** Inspect all entries before the first write. Never log the input or pass it to the share sheet. */
export function inspectSourceConfig(text: string, editing?: string) {
  checkSize(text);
  let decoded: unknown;
  try { decoded = JSON.parse(text.trim()); }
  catch { throw new Error('Could not read the JSON configuration'); }
  const entries: unknown[] = Array.isArray(decoded) ? decoded : [decoded];
  if (!entries.length || entries.length > 20) throw new Error('Choose between 1 and 20 sources');
  const ids = new Set<string>(BUILTIN_PROVIDERS);
  return entries.map((raw) => {
    if (!raw || typeof raw !== 'object' || !('id' in raw) || typeof raw.id !== 'string') throw new Error('Invalid scraper configuration');
    const profile = validateScraperProfile(raw);
    if (editing && (entries.length !== 1 || profile.id !== editing)) throw new Error('Keep the original source ID when editing');
    if (ids.has(profile.id)) throw new Error('Source ID is reserved or duplicated');
    ids.add(profile.id);
    if ('secrets' in raw) {
      const secrets = raw.secrets;
      if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets) || Object.keys(secrets).length > 30
        || Object.entries(secrets).some(([key, value]) => !key || key.length > 100 || ['__proto__', 'constructor', 'prototype'].includes(key)
          || typeof value !== 'string' || value.length > 8192)
        || ('lyricsFetchUrl' in secrets && !metadataUrl(secrets.lyricsFetchUrl))) throw new Error('Invalid scraper secrets');
    }
    const summary = scraperImportSummary(profile, raw);
    const scripts = [profile.search, profile.detail, profile.cover, profile.lyrics].some((endpoint) => !!endpoint?.script);
    return { raw, profile, summary, scripts, privateValues: summary.sensitiveHeaders || 'secrets' in raw };
  });
}

export type SourceReview = ReturnType<typeof inspectSourceConfig>;

/** A replacement must not silently switch a disabled source back on or change its priority. */
export function sourceSettingsAfterImport(settings: MetadataSettings, profiles: ScraperProfile[], review: SourceReview) {
  const enabled = new Set(settings.enabled), order = new Set(settings.order);
  for (const { profile } of review) {
    const previous = profiles.find((item) => item.id === profile.id);
    order.add(profile.id);
    if (profile.enabled && (!previous || previous.enabled && enabled.has(profile.id))) enabled.add(profile.id);
    else enabled.delete(profile.id);
  }
  const result = { ...settings, enabled: [...enabled], order: [...order] };
  if (!validMetadataSettings(result) || new Set([...profiles.map((item) => item.id), ...order]).size > 100) throw new Error('Too many saved sources');
  return result;
}

export function sourceSettingsAfterRemoval(settings: MetadataSettings, id: string): MetadataSettings {
  const { enabled, order, rules, ...rest } = settings;
  const retained = { ...rules };
  for (const field of RULE_FIELDS) {
    const rule = retained[field];
    if (rule?.preferredSource === id) retained[field] = { mode: rule.mode };
  }
  return { ...rest, enabled: enabled.filter((entry) => entry !== id), order: order.filter((entry) => entry !== id),
    ...(rules && { rules: retained }) };
}

/** Serialize only the public protocol, never the original import or the editor buffer. */
export function publicSourceText(profile: ScraperProfile) {
  const safe = safeScraperProfile(profile);
  const pretty = JSON.stringify(safe, null, 2);
  if (pretty.length <= CONFIG_LIMIT && new TextEncoder().encode(pretty).length <= CONFIG_LIMIT) return pretty;
  const compact = JSON.stringify(safe);
  checkSize(compact);
  return compact;
}
