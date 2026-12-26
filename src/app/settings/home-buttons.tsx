/**
 * Settings › Home buttons: the icons at the top right of Home, and in what
 * order.
 *
 * The same draggable list as the navigation bar, with the same kind of
 * exemption: there, Home has no switch; here, the gear has none. Settings is
 * only reachable from that icon, so turning it off would leave no way back to
 * this very screen.
 */
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { GlassSwitch } from '@/components/glass';
import type Icon from '@/components/Icon';
import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { Text } from 'react-native';
import ReorderableList, { type ReorderableListReorderEvent } from 'react-native-reorderable-list';

import { ScreenHeader, SettingsSafeArea } from '@/components/SettingsUI';
import { useAccent } from '@/hooks/useAccent';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { useSettings, type HomeButton, type HomeButtonKey } from '@/store/settings';
import {
  colors,
  fontSize,
  spacing,
  SCREEN_BOTTOM_PADDING,
  themed,
  useTheme,
} from '@/theme';

/** What each row says and wears, so the list reads like the header does. */
const BUTTONS: Record<HomeButtonKey, { label: string; icon: keyof typeof Icon.glyphMap }> = {
  queue: { label: 'Queue', icon: 'layers-outline' },
  search: { label: 'Search', icon: 'search-outline' },
  history: { label: 'History', icon: 'time-outline' },
  settings: { label: 'Settings', icon: 'settings-outline' },
};

function ButtonRow({ button }: { button: HomeButton }) {
  const t = useT();
  const setHomeButton = useSettings((s) => s.setHomeButton);
  const accent = useAccent();
  const { label, icon } = BUTTONS[button.key];
  // The gear stays. Where it sits is a preference like any other; whether it
  // is there at all is not.
  const fixed = button.key === 'settings';
  return (
    <SettingsReorderRow label={t(label)} icon={icon}>
      {fixed ? (
        <Text style={styles.fixed}>{t('Always shown')}</Text>
      ) : (
        <GlassSwitch
          accessibilityLabel={t(label)}
          value={button.enabled}
          onValueChange={(v) => setHomeButton(button.key, v)}
          trackColor={{ false: colors.control, true: accent }}
          thumbColor={colors.knob}
        />
      )}
    </SettingsReorderRow>
  );
}

export default function HomeButtonsSettings() {
  const dockScroll = useLiquidDockScrollHandler();
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const bottomPad = useScreenBottomPadding();
  const { width } = useScreenSize();
  const t = useT();
  const homeButtons = useSettings((s) => s.homeButtons);
  const setHomeButtons = useSettings((s) => s.setHomeButtons);
  return (
    <SettingsSafeArea>
      <ScreenHeader title={t('Home buttons')} />
      <Text style={[styles.hint, { paddingHorizontal: centredPadding(width, spacing.lg) }]}>{t('Drag to reorder, toggle to show or hide.')}</Text>
      <ReorderableList
        onScroll={dockScroll}
        data={homeButtons}
        shouldUpdateActiveItem
        keyExtractor={(item) => item.key}
        renderItem={({ item, index }) => (
          <SettingsReorderItem index={index} count={homeButtons.length}>
            <ButtonRow button={item} />
          </SettingsReorderItem>
        )}
        onReorder={({ from, to }: ReorderableListReorderEvent) => {
          const next = homeButtons.slice();
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          setHomeButtons(next);
        }}
        contentContainerStyle={[
          styles.list,
          // Centred once the screen is wider than a list wants to be, like
          // every other settings screen (#131).
          { paddingBottom: bottomPad, paddingHorizontal: centredPadding(width, spacing.lg) },
        ]}
      />
    </SettingsSafeArea>
  );
}

const styles = themed((colors) => ({
  hint: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    lineHeight: 20,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  list: { paddingHorizontal: spacing.lg, paddingBottom: SCREEN_BOTTOM_PADDING },
  // Where the switch would be, in the voice of something that is not a
  // control: it is an answer to "why can I not turn this one off".
  fixed: { color: colors.textSecondary, fontSize: fontSize.sm, lineHeight: 20, flexShrink: 1, textAlign: 'right' },
}));
