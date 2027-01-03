import { updateHeroCards } from '@/lib/homeHero';
import { HomeHeroOptions } from '@/components/HomeHeroOptions';
import { useHomeLayouts } from '@/hooks/useHomeLayouts';
import { updateHomeLayout, type HomeLayout } from '@/lib/discoveryPreferences';
import { useToast } from '@/store/toast';
import { HomePartPreview } from '@/components/HomeFeed';
/**
 * Settings › Appearance › Quick grid: what feeds the shortcut card grid on
 * Home and how many tiles to show. The grid is dynamic (sorts by last play),
 * so here you don't reorder: you just pick sources and size.
 */
import { DockScrollView } from '@/components/DockScrollView';
import { Text } from 'react-native';

import { SelectList, SettingsPage, settingsStyles, SwitchList } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme';

const SIZES = [4, 6, 8] as const;

export default function QuickGridSettings() {
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const t = useT();
  const legacyGrid = useSettings((s) => s.showQuickGrid);
  const withFavorites = useSettings((s) => s.quickGridFavorites);
  const setWithFavorites = useSettings((s) => s.setQuickGridFavorites);
  const withAlbums = useSettings((s) => s.quickGridAlbums);
  const setWithAlbums = useSettings((s) => s.setQuickGridAlbums);
  const withPlaylists = useSettings((s) => s.quickGridPlaylists);
  const setWithPlaylists = useSettings((s) => s.setQuickGridPlaylists);
  const size = useSettings((s) => s.quickGridSize);
  const setSize = useSettings((s) => s.setQuickGridSize);

  const { layout, loaded, change } = useHomeLayouts();
  const toast = useToast(s => s.show);
  const showQuickGrid = layout.heroVisible ?? legacyGrid;
  async function configure(patch: Pick<HomeLayout, 'heroVisible' | 'heroStyle' | 'heroBackdrop'>) {
    if (!await change(current => current.activeId === layout.id
      ? updateHomeLayout(current, row => ({ ...row, ...patch })) : current)) toast(t("Couldn't save changes"));
  }
  const sources = [
    {
      label: t('Pin favorites'),
      value: withFavorites,
      onChange: setWithFavorites,
    },
    {
      label: t('Recent albums'),
      value: withAlbums,
      onChange: setWithAlbums,
    },
    // Not greyed out anywhere: this was written as "there are no playlists
    // without a server", and there are. A local profile keeps its own on the
    // phone and an account without a connection reads them off its mirror, so
    // the grid puts up playlist tiles in both — with the switch that says so
    // greyed out and no way to turn it off.
    {
      label: t('Playlists'),
      value: withPlaylists,
      onChange: setWithPlaylists,
    },
  ];

  return (
    <SettingsPage title={t('Quick grid')}>
      <DockScrollView contentContainerStyle={settingsStyles.content}>
        <SwitchList
          options={[
            {
              label: t('Show quick grid'),
              value: showQuickGrid,
              disabled: !loaded,
              onChange: heroVisible => void configure({ heroVisible }),
            },
          ]}
        />

        {/* Sources and size only make sense with the grid active. */}
        {showQuickGrid ? (
          <>
            {loaded ? <>
              <HomeHeroOptions layout={layout} enabled onStyle={heroStyle => void configure({ heroStyle })}
                onBackdrop={heroBackdrop => void configure({ heroBackdrop })} />
              <HomePartPreview part="hero" layout={layout} onCardChange={(key, patch) => {
                void change(current => current.activeId === layout.id ? updateHomeLayout(current, row => ({
                  ...row, heroCards: updateHeroCards(row.heroCards, key, patch),
                })) : current).then(ok => { if (!ok) toast(t("Couldn't save changes")); });
              }} />
            </> : null}
            <Text style={settingsStyles.sectionTitle}>{t('Sources')}</Text>
            <Text style={settingsStyles.sectionDescription}>{t('Sources and item count apply to all layouts.')}</Text>
            <SwitchList options={sources} />

            <Text style={settingsStyles.sectionTitle}>{t('Size')}</Text>
            <SelectList
              value={size}
              onChange={setSize}
              options={SIZES.map((n) => ({ value: n, label: t('{n} cards', { n }) }))}
            />
          </>
        ) : null}
      </DockScrollView>
    </SettingsPage>
  );
}
