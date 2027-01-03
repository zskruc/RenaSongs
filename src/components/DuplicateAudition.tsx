import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import type { Song } from '@/api/subsonic';
import Icon from '@/components/Icon';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { useT } from '@/i18n';
import { createDuplicateAudition, type AuditionState } from '@/lib/duplicateAudition';
import { useToast } from '@/store/toast';
import { useTheme } from '@/theme';

export { stopDuplicateAudition } from '@/lib/duplicateAudition';

const Audition = createContext<{ state: AuditionState; disabled: boolean; toggle: (song: Song) => void } | null>(null);

export function DuplicateAuditionProvider({ children, disabled = false, sessionKey }: {
  children: ReactNode; disabled?: boolean; sessionKey?: unknown;
}) {
  const t = useT();
  const [state, setState] = useState<AuditionState>();
  const handle = useRef<{ sessionKey: unknown; session: ReturnType<typeof createDuplicateAudition> } | null>(null);
  useForegroundEffect(useCallback(() => {
    if (disabled) return;
    const session = createDuplicateAudition((next, error) => {
      setState(next);
      if (error) useToast.getState().show(t('Unable to preview this copy on this device.'));
    });
    handle.current = { sessionKey, session };
    return () => {
      handle.current = null;
      session.dispose();
    };
  }, [disabled, sessionKey, t]));
  const toggle = useCallback((song: Song) => {
    const view = handle.current;
    if (view && view.sessionKey === sessionKey && !disabled) view.session.toggle(song);
  }, [sessionKey, disabled]);
  return <Audition.Provider value={{ state, disabled, toggle }}>{children}</Audition.Provider>;
}

export function DuplicateAuditionButton({ song, disabled }: { song: Song; disabled?: boolean }) {
  const t = useT(), theme = useTheme();
  const context = useContext(Audition);
  const active = context?.state?.id === song.id;
  const unavailable = !context || context.disabled || (disabled && !active);
  const label = active ? t('Stop preview') : t('Preview for 15 seconds');
  return <Pressable disabled={unavailable} onPress={() => context?.toggle(song)} accessibilityRole="button"
    accessibilityLabel={[label, song.title, song.album, song.suffix, song.bitRate ? song.bitRate + ' kbps' : ''].filter(Boolean).join(', ')}
    accessibilityState={{ disabled: unavailable, selected: active }}
    style={({ pressed }) => [styles.touch, (pressed || unavailable) && styles.dim]}>
    {active && context?.state?.loading ? <ActivityIndicator size="small" color={theme.accent} /> :
      <Icon name={active ? 'pause-circle' : 'play-circle-outline'} color={active ? theme.accent : theme.textSecondary} size={26} />}
  </Pressable>;
}

const styles = StyleSheet.create({
  touch: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  dim: { opacity: 0.42 },
});
