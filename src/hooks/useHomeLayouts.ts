import { useMemo } from 'react';
import { activeHomeLayout, currentHomeLayouts, homeLayoutSections, type HomeLayouts } from '@/lib/discoveryPreferences';
import { useDiscoveryPreferences } from '@/store/discoveryPreferences';
import { useSettings } from '@/store/settings';

export function useHomeLayouts() {
  const { change, data, error, loaded, profile } = useDiscoveryPreferences();
  const legacy = useSettings((state) => state.homeSections);
  const layouts = useMemo(() => currentHomeLayouts(data, legacy), [data, legacy]);
  const layout = activeHomeLayout(layouts);
  const sections = useMemo(() => homeLayoutSections(layout, legacy), [layout, legacy]);
  return {
    profile, loaded, error, layouts, layout, sections,
    change: (update: (value: HomeLayouts) => HomeLayouts) => change((current) => {
      const before = currentHomeLayouts(current, legacy);
      const after = update(before);
      return after === before ? current : { ...current, homeLayouts: after };
    }),
  };
}
