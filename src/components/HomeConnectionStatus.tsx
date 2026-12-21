import { router } from 'expo-router';
import { useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { SubsonicAuth } from '@/api/subsonic';
import { Dialog } from '@/components/Dialog';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import { colors } from '@/theme';

export function HomeConnectionStatus({ ready, unreachable, style }: {
  ready: boolean; unreachable: boolean; style?: StyleProp<ViewStyle>;
}) {
  const t = useT();
  const auth = useAuthStore((state) => state.auth);
  const offline = useAuthStore((state) => state.offline);
  const autoOffline = useAuthStore((state) => state.autoOffline);
  const [openedFor, setOpenedFor] = useState<SubsonicAuth | null>(null);
  const [changing, setChanging] = useState(false);
  if (!auth) return null;

  const status = offline ? (autoOffline ? t('Automatic offline mode') : t('Offline mode'))
    : unreachable ? t('Not responding')
      : ready ? t('Connected to server') : t('Checking…');
  const close = () => setOpenedFor(null);

  async function changeMode() {
    if (changing || !openedFor || useAuthStore.getState().auth !== openedFor) return;
    const owner = openedFor;
    close();
    setChanging(true);
    try {
      const state = useAuthStore.getState();
      if (state.offline) await state.goOnline();
      else await state.goOffline(false);
    } catch {
      if (useAuthStore.getState().auth === owner) useToast.getState().show(t("Couldn't complete the action"));
    } finally {
      setChanging(false);
    }
  }

  return <>
    <GlassPressable variant="subtle" style={style} hitSlop={8} accessibilityRole="button"
      accessibilityLabel={t('Server status: {status}', { status })} disabled={changing} onPress={() => setOpenedFor(auth)}>
      <Icon name={offline || unreachable ? 'cloud-offline-outline' : ready ? 'cloud-done-outline' : 'cloud-outline'}
        size={21} color={offline || unreachable ? colors.textSecondary : colors.textMuted} />
    </GlassPressable>
    <Dialog visible={openedFor === auth} title={t('Network')} message={status}
      confirmLabel={t('Downloaded songs')} onCancel={close}
      onConfirm={() => {
        close();
        if (openedFor && useAuthStore.getState().auth === openedFor) {
          router.push({ pathname: '/browse/songs', params: { downloaded: '1' } });
        }
      }}
      neutral={{ label: offline ? t('Go online') : t('Go offline'), onPress: () => void changeMode() }} />
  </>;
}
