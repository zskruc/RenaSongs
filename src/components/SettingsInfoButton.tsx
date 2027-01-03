import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';

import Icon from '@/components/Icon';
import { MENU_GLASS_RADIUS, MenuGlassCardFrame, MenuGlassCardHeader } from '@/components/MenuGlassCard';
import { MenuTriggerPressable } from '@/components/MenuTriggerPressable';
import { DynamicGlassBackdrop } from '@/components/glass/StaticGlassBackdropContext';
import { useBottomSheetAnim } from '@/hooks/useBottomSheetAnim';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';

type Props = { title: string; message: string };
const WIDTH = 320;

/** Keep the help target separate from the adjacent switch or navigation action. */
export function SettingsInfoButton({ title, message }: Props) {
  const [open, setOpen] = useState(false);
  const colors = useTheme();
  const t = useT();
  if (!message.trim()) return null;
  return <>
    <MenuTriggerPressable accessibilityRole="button" accessibilityLabel={`${title}, ${t('Description')}`}
      accessibilityState={{ expanded: open }} hitSlop={9}
      style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}
      onPressIn={(event) => event.stopPropagation()}
      onPress={(event) => { event.stopPropagation(); setOpen(true); }}>
      <Icon accessible={false} name="help-circle-outline" size={18} color={colors.accent} />
    </MenuTriggerPressable>
    {open && <InfoPanel title={title} message={message} onClose={() => setOpen(false)} />}
  </>;
}

/** Only the currently opened explanation needs a modal, safe-area observers
 * and an animation controller. The native close completes before unmount. */
function InfoPanel({ title, message, onClose }: Props & { onClose: () => void }) {
  const colors = useTheme();
  const frame = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  const animation = useBottomSheetAnim(true, onClose, 'card');
  const close = () => animation.dismiss();
  const rect = animation.motion.sourceRect;
  let anchor: ViewStyle | undefined;
  if (rect) {
    const [x, y, w, h] = rect;
    const above = y - insets.top - 12;
    const below = frame.height - insets.bottom - y - h - 12;
    // Stick to the nearer edge of the button without waiting for text measurement.
    // In very short windows use the frame's own safe, scrollable layout.
    if (Math.max(above, below) >= 180 && y >= insets.top && y + h <= frame.height - insets.bottom) {
      const right = Math.max(insets.right + 16,
        Math.min(frame.width - insets.left - 16 - WIDTH, frame.width - x - w / 2 - WIDTH / 2));
      anchor = {
        right, maxHeight: Math.min(480, Math.max(above, below)),
        ...(above > below ? { top: 'auto', bottom: frame.height - y } : { top: y + h }),
      };
    }
  }
  return <Modal visible transparent statusBarTranslucent navigationBarTranslucent animationType="none"
    onRequestClose={close} onShow={animation.onModalShow}>
    <DynamicGlassBackdrop>
      <MenuGlassCardFrame maxWidth={WIDTH} onClose={close} motion={animation.motion} menuDragEnabled={false}
        backdropStyle={animation.backdropStyle} cardStyle={[anchor, animation.sheetStyle]} onLayout={animation.onSheetLayout}>
        <View pointerEvents="none" style={[styles.readability, { backgroundColor: colors.surface }]} />
        <MenuGlassCardHeader title={title} onClose={close} />
        <ScrollView style={styles.body} onAccessibilityEscape={close}>
          <Text style={[styles.message, { color: colors.text }]}>{message}</Text>
        </ScrollView>
      </MenuGlassCardFrame>
    </DynamicGlassBackdrop>
  </Modal>;
}

const styles = StyleSheet.create({
  readability: { position: 'absolute', top: -15, left: -15, bottom: -15, right: -15, borderRadius: MENU_GLASS_RADIUS - 1, opacity: 0.54 },
  trigger: { width: 26, height: 26, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.54 },
  body: { flexShrink: 1, minHeight: 0 },
  message: { fontSize: 15, lineHeight: 22 },
});
