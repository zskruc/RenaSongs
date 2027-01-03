import { requireOptionalNativeModule } from 'expo-modules-core';
import { useRef, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { SettingsGroup } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { installShortcuts } from '@/lib/homeWidget';
import palette from '@/lib/launcherPalette.json';
import { useToast } from '@/store/toast';
import { themed, useTheme } from '@/theme';

const launcher = requireOptionalNativeModule<{ current(): string | null; select(id: string): Promise<boolean> }>('LauncherIcon');

export function LauncherIconPicker() {
  const t = useT(), colors = useTheme();
  const toast = useToast(s => s.show);
  const [current, setCurrent] = useState(() => launcher?.current());
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  if (!current || !launcher) return null;
  const names: Record<string, string> = {
    Classic: t('Classic'), Ink: t('Ink'), Sea: t('Lagoon'), Rose: t('Petal'), Cobalt: t('Cobalt'), Paper: t('Porcelain'),
  };
  const choose = async (id: string) => {
    if (busy.current || id === current) return;
    busy.current = true;
    setPending(true);
    try {
      if (!await launcher.select(id)) throw new Error('icon unavailable');
      setCurrent(id);
      installShortcuts();
    } catch {
      setCurrent(launcher.current());
      toast(t("Couldn't change the app icon"));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return <SettingsGroup title={t('App icon')} description={t('The launcher may refresh shortcuts when you change icons. System themed icons can override these colors.')}>
    <View style={styles.row}>
      {palette.map(({ id, background, foreground }) => <Pressable key={id} accessibilityRole="button"
        accessibilityLabel={names[id]} accessibilityState={{ selected: current === id, disabled: pending }}
        disabled={pending} onPress={() => void choose(id)}
        style={({ pressed }) => [styles.choice, { opacity: pressed ? 0.64 : 1 }]}>
        <View style={[styles.icon, { backgroundColor: background }]}>
          {id === 'Classic' ? <Image source={require('../../assets/images/favicon.png')} style={styles.default} /> :
            <Image source={require('../../assets/images/android-icon-monochrome.png')} style={[styles.glyph, { tintColor: foreground }]} />}
        </View>
        <View style={styles.caption}>
          {current === id ? <Icon name="checkmark-circle" size={16} color={colors.accent} /> : null}
          <Text style={styles.label}>{names[id]}</Text>
        </View>
      </Pressable>)}
    </View>
  </SettingsGroup>;
}

const styles = themed(c => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', padding: 6 },
  choice: { width: '33.33%', minWidth: 76, alignItems: 'center', paddingVertical: 12, gap: 7 },
  icon: { width: 62, height: 62, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  default: { width: 62, height: 62 },
  glyph: { width: 93, height: 93 },
  caption: { flexDirection: 'row', gap: 3, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
  label: { color: c.text, fontSize: 13, textAlign: 'center', flexShrink: 1 },
}));
