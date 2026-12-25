/** Brief pill-shaped message at the bottom (Spotify style). */
import { useEffect } from 'react';
import { AppState, Text } from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';

import { FloatingGlassBackdrop, GlassPressable } from '@/components/glass';
import { useFloatingBottom } from '@/hooks/useScreenBottomPadding';
import { settleUndo, useToast } from '@/store/toast';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';
import { useBarBlur } from './BarBlur';

export function Toast() {
  useTheme();
  const blurred = useBarBlur('miniPlayer');
  const message = useToast((s) => s.message);
  const revision = useToast((s) => s.revision);
  const actionLabel = useToast((s) => s.actionLabel);
  const runAction = useToast((s) => s.runAction);
  const hide = useToast((s) => s.hide);
  // Clear of the mini player while there is one, and of the navigation bar
  // where there is one. The constant this replaces was 24 px short of the mini
  // player with that bar on, so the message sat partly behind it; the same
  // height the multi-select bar uses, so the two never disagree.
  const bottom = useFloatingBottom();

  useEffect(() => {
    if (!message) return;
    // With an action ("Undo") we give more time to react.
    const id = setTimeout(() => hide(revision), actionLabel ? 4000 : 2600);
    return () => clearTimeout(id);
  }, [message, actionLabel, hide, revision]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') void settleUndo();
    });
    return () => sub.remove();
  }, []);

  if (!message) return null;

  return (
    <Animated.View
      entering={FadeInDown.duration(200)}
      exiting={FadeOut.duration(150)}
      style={[styles.pill, actionLabel ? styles.pillRow : null, { bottom, backgroundColor: 'transparent' }]}
      // Without an action the toast is purely informational and shouldn't steal touches.
      pointerEvents={actionLabel ? 'box-none' : 'none'}
    >
      {/* Same material and user settings as the mini, without dock motion. */}
      <FloatingGlassBackdrop radius={radius.pill} target="miniPlayer" blurred={blurred} />
      <Text accessibilityLiveRegion="polite" style={[styles.ink, styles.text, actionLabel ? styles.textLeft : null]} numberOfLines={2}>
        {message}
      </Text>
      {actionLabel ? (
        <GlassPressable
          variant="subtle"
          hitSlop={12}
          accessibilityRole="button"
          onPress={() => {
            runAction?.();
            hide(revision);
          }}
          style={({ pressed }) => pressed && { opacity: 0.6 }}
        >
          <Text style={[styles.ink, styles.action]}>{actionLabel}</Text>
        </GlassPressable>
      ) : null}
    </Animated.View>
  );
}

const styles = themed((colors) => ({
  pill: {
    position: 'absolute',
    left: spacing.xl,
    right: spacing.xl,
    backgroundColor: 'transparent',
    borderRadius: radius.pill,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
  },
  pillRow: { flexDirection: 'row', gap: spacing.lg },
  ink: {
    color: colors.text,
    textShadowColor: `${colors.onInverse}80`,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 1,
  },
  text: { fontSize: fontSize.sm, fontWeight: '500' },
  textLeft: { flex: 1 },
  action: { fontSize: fontSize.sm, fontWeight: '600', textDecorationLine: 'underline' },
}));
