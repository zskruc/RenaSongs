import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { GlassSwitch } from '@/components/glass';
import type Icon from '@/components/Icon';
import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { Text, View } from 'react-native';
import ReorderableList, { type ReorderableListReorderEvent } from 'react-native-reorderable-list';

import { SelectList } from '@/components/SettingsUI';
import { useAccent } from '@/hooks/useAccent';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { useSettings, type PlayerButton, type PlayerButtonKey } from '@/store/settings';
import {
  colors,
  fontSize,
  spacing,
  SCREEN_BOTTOM_PADDING,
  themed,
  useTheme,
} from '@/theme';

/** The icon each one wears in the player, so the list reads like the row. */
const BUTTONS: Record<PlayerButtonKey, { label: string; icon: keyof typeof Icon.glyphMap }> = {
  devices: { label: 'Devices', icon: 'laptop-outline' },
  lyrics: { label: 'Lyrics', icon: 'mic-outline' },
  speed: { label: 'Playback speed', icon: 'speedometer-outline' },
  sleep: { label: 'Sleep timer', icon: 'moon-outline' },
  queue: { label: 'Queue', icon: 'layers-outline' },
};

function ButtonRow({ button }: { button: PlayerButton }) {
  const t = useT();
  const setPlayerButton = useSettings((s) => s.setPlayerButton);
  const accent = useAccent();
  const { label, icon } = BUTTONS[button.key];
  return (
    <SettingsReorderRow label={t(label)} icon={icon}>
      <GlassSwitch
        accessibilityLabel={t(label)}
        value={button.enabled}
        onValueChange={(v) => setPlayerButton(button.key, v)}
        trackColor={{ false: colors.control, true: accent }}
        thumbColor={colors.knob}
      />
    </SettingsReorderRow>
  );
}

export function PlayerButtonsEditor() {
  const dockScroll = useLiquidDockScrollHandler();
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const bottomPad = useScreenBottomPadding();
  const { width } = useScreenSize();
  const t = useT();
  const playerButtons = useSettings((s) => s.playerButtons);
  const setPlayerButtons = useSettings((s) => s.setPlayerButtons);
  const layout = useSettings((s) => s.playerButtonsLayout);
  const setLayout = useSettings((s) => s.setPlayerButtonsLayout);
  return (
    <>
      <View style={[styles.layout, { paddingHorizontal: centredPadding(width, spacing.lg) }]}>
        <SelectList
          label={t('Arrangement')}
          value={layout}
          onChange={setLayout}
          options={[
            { value: 'centered', label: t('Grouped in the middle') },
            { value: 'spread', label: t('Spread across the width') },
          ]}
        />
      </View>
      <Text style={[styles.hint, { paddingHorizontal: centredPadding(width, spacing.lg) }]}>{t('Drag to reorder, toggle to show or hide.')}</Text>
      <ReorderableList
        onScroll={dockScroll}
        data={playerButtons}
        shouldUpdateActiveItem
        keyExtractor={(item) => item.key}
        renderItem={({ item, index }) => (
          <SettingsReorderItem index={index} count={playerButtons.length}>
            <ButtonRow button={item} />
          </SettingsReorderItem>
        )}
        onReorder={({ from, to }: ReorderableListReorderEvent) => {
          const next = playerButtons.slice();
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          setPlayerButtons(next);
        }}
        contentContainerStyle={[
          styles.list,
          { paddingBottom: bottomPad, paddingHorizontal: centredPadding(width, spacing.lg) },
        ]}
      />
    </>
  );
}

const styles = themed((colors) => ({
  layout: { marginBottom: spacing.md },
  hint: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    lineHeight: 20,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  list: { paddingHorizontal: spacing.lg, paddingBottom: SCREEN_BOTTOM_PADDING },
}));
