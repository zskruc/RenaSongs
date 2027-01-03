import { useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Icon from '@/components/Icon';
import { PlayerPreview, type PlayerPreviewPage } from '@/components/PlayerPreview';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import type { PlayerLayoutKind } from '@/lib/playerControlLayout';
import { playerPreviewSize, previewEdge } from '@/lib/playerPreview';
import { useTheme } from '@/theme';

const PAGES = [
  ['player', 'disc-outline', 'Player'],
  ['lyrics', 'mic-outline', 'Lyrics'],
  ['queue', 'layers-outline', 'Queue'],
] as const;

function Tool({ icon, title, selected, press }: {
  icon: keyof typeof Icon.glyphMap; title: string; selected?: boolean; press: () => void;
}) {
  const theme = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ selected }}
    onPress={press} style={({ pressed }) => [styles.tool, selected && { backgroundColor: theme.accent + '22' }, pressed && styles.pressed]}>
    <Icon name={icon} color={selected ? theme.accent : theme.text} size={19} allowFontScaling={false} />
  </Pressable>;
}

function PageTools({ page, select }: { page: PlayerPreviewPage; select: (page: PlayerPreviewPage) => void }) {
  const t = useT();
  return PAGES.map(([key, icon, label]) => (
    <Tool key={key} icon={icon} title={t(label)} selected={page === key} press={() => select(key)} />
  ));
}

export function ExpandPlayerPreview({ page, kind }: { page: PlayerPreviewPage; kind?: PlayerLayoutKind }) {
  const theme = useTheme(), t = useT();
  const { width, height } = useWindowDimensions();
  const safe = useSafeAreaInsets();
  const [show, setShow] = useState<PlayerPreviewPage>();
  const close = () => setShow(undefined);
  const h = Math.max(1, height - safe.top - safe.bottom - 56);
  const w = Math.max(1, Math.min(width - safe.left - safe.right - 12, Math.floor(h * 168 / 246)));
  return <>
    <Tool icon="expand-outline" title={t('Full-screen preview')} press={() => setShow(page)} />
    {show && <Modal animationType="fade" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.full, { backgroundColor: theme.background, paddingTop: safe.top, paddingBottom: safe.bottom }]}
        onAccessibilityEscape={close}>
        <PlayerPreview page={show} width={w} height={h} kind={kind} />
        <View style={[styles.tools, styles.row, { backgroundColor: theme.surfaceHighlight }]}>
          <PageTools page={show} select={setShow} />
          <Tool icon="close" title={t('Close')} press={close} />
        </View>
      </View>
    </Modal>}
  </>;
}

/** Drag or pinch only on the mock phone. The settings list keeps its own scroll and search anchors. */
export function PlayerPreviewStage({ initial = 'player', page: controlled, children }: {
  initial?: PlayerPreviewPage; page?: PlayerPreviewPage; children: ReactNode;
}) {
  const t = useT(), theme = useTheme();
  const screen = useWindowDimensions(), dock = useScreenBottomPadding();
  const [area, setArea] = useState({ width: screen.width, height: screen.height - 96 });
  const [active, setActive] = useState(initial);
  const [end, setEnd] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [preferred, setPreferred] = useState(142);
  const page = controlled ?? active;
  const room = Math.max(0, area.height - dock);
  const size = playerPreviewSize(area.width, room, preferred);
  const { width, height } = size;
  const hidden = collapsed || size.compact;
  const side = size.side && !hidden;
  const dx = useSharedValue(0), dy = useSharedValue(0), zoom = useSharedValue(1);
  const drag = Gesture.Pan().maxPointers(1).minDistance(5)
    .onUpdate(e => {
      const distance = Math.max(0, side ? area.width - width : room - height);
      const offset = side ? e.translationX : e.translationY;
      const travel = end ? Math.max(-distance, Math.min(0, offset)) : Math.min(distance, Math.max(0, offset));
      dx.set(side ? travel : 0);
      dy.set(side ? 0 : travel);
    }).onEnd(e => {
      const delta = side ? e.translationX : e.translationY;
      if (Math.abs(delta) > 6) scheduleOnRN(setEnd, previewEdge(end, delta, side ? area.width : room));
    }).onFinalize(() => { dx.set(0); dy.set(0); });
  const maxZoom = playerPreviewSize(area.width, room, 260).width / width;
  const pinch = Gesture.Pinch().onUpdate(e => {
    zoom.set(Math.max(105 / width, Math.min(maxZoom, e.scale)));
  }).onEnd(e => {
    scheduleOnRN(setPreferred, Math.max(105, Math.min(maxZoom * width, width * e.scale)));
  }).onFinalize(() => { zoom.set(1); });
  const motion = useAnimatedStyle(() => ({ transform: [{ translateX: dx.get() }, { translateY: dy.get() }, { scale: zoom.get() }] }));
  return <View style={[styles.body, side ? (end ? styles.right : styles.left) : end && !hidden && styles.bottom]}
    onLayout={({ nativeEvent: { layout } }) => setArea(old => old.width === layout.width && old.height === layout.height
      ? old : { width: layout.width, height: layout.height })}>
    <View style={[styles.stage, side && styles.column, (side || (end && !hidden)) && { paddingBottom: dock }]}>
      {!hidden && <GestureDetector gesture={Gesture.Simultaneous(drag, pinch)}>
        <Animated.View style={motion} accessible accessibilityRole="adjustable" accessibilityLabel={t('Preview')}
          accessibilityHint={t('Drag to move the preview. Pinch to resize.')}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate', label: t('Move preview') }]}
          onAccessibilityAction={event => {
            const action = event.nativeEvent.actionName;
            if (action === 'activate') setEnd(!end);
            else if (action === 'increment' || action === 'decrement') setPreferred(width + (action === 'increment' ? 20 : -20));
          }}>
          <PlayerPreview page={page} width={width} height={height} />
        </Animated.View>
      </GestureDetector>}
      <View style={[styles.tools, (hidden || side) && styles.row, { backgroundColor: theme.surfaceHighlight }]}>
        {!controlled && <PageTools page={page} select={setActive} />}
        <ExpandPlayerPreview page={page} />
        {!size.compact && <Tool icon={hidden ? 'eye-outline' : 'eye-off-outline'}
          title={hidden ? t('Show preview') : t('Hide preview')} press={() => setCollapsed(!collapsed)} />}
      </View>
    </View>
    <View style={styles.content}>{children}</View>
  </View>;
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  content: { flex: 1, minWidth: 0 },
  left: { flexDirection: 'row' },
  right: { flexDirection: 'row-reverse' },
  bottom: { flexDirection: 'column-reverse' },
  stage: { alignItems: 'center', justifyContent: 'center', padding: 8, gap: 10, flexDirection: 'row', zIndex: 1 },
  column: { flexDirection: 'column' },
  tools: { borderRadius: 24, padding: 3, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row' },
  tool: { width: 39, height: 39, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: .55 },
  full: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
});
