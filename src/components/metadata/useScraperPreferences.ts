import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { BUILTIN_PROVIDERS, metadataCheck, type MetadataSettings } from '@/lib/metadata/models';
import { metadataOperation, saveScraperProfile } from '@/lib/metadata/repository';
import { useMetadataScraping } from '@/store/metadataScraping';
import { useToast } from '@/store/toast';

const titles = new Map<string, string>([
  ['itunes', 'iTunes'], ['musicbrainz', 'MusicBrainz'], ['lrclib', 'LRCLIB'], ['amll', 'AMLL TTML'],
]);

export function useScraperPreferences() {
  const t = useT();
  const settings = useMetadataScraping(s => s.settings);
  const profiles = useMetadataScraping(s => s.profiles);
  const ready = useMetadataScraping(s => s.ready);
  const error = useMetadataScraping(s => s.error);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const reload = () => { void useMetadataScraping.getState().hydrate(true); };
  useEffect(() => {
    if (!ready) void useMetadataScraping.getState().hydrate();
  }, [ready]);
  const known = new Set<string>([...BUILTIN_PROVIDERS, ...profiles.map(p => p.id)]);
  const order = [...new Set([...settings.order, ...known])].filter(id => known.has(id));
  const sources = order.map(id => {
    const profile = profiles.find(p => p.id === id);
    return { id, name: titles.get(id) ?? profile?.name ?? id, profile,
      enabled: settings.enabled.includes(id) && profile?.enabled !== false };
  });
  const save = async (patch: Partial<Omit<MetadataSettings, 'version'>>, enableId?: string) => {
    if (!ready || error || saving.current) return;
    const state = useMetadataScraping.getState();
    if (state.settings !== settings || !state.ready) return;
    const op = metadataOperation();
    saving.current = true;
    setBusy(true);
    try {
      const legacy = enableId && profiles.find(p => p.id === enableId && !p.enabled);
      if (legacy) {
        await saveScraperProfile({ ...legacy, enabled: true }, op);
        metadataCheck(op);
      }
      await state.saveSettings({ ...settings, ...patch });
      metadataCheck(op);
      if (legacy) await state.hydrate(true);
    } catch {
      if (op.current()) {
        useToast.getState().show(t('Could not save metadata settings'));
        reload();
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return { settings, sources, save, ready, busy, error, reload };
}
