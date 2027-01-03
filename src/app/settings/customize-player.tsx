import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { DockScrollView } from '@/components/DockScrollView';
import { LyricsPreferenceSections } from '@/components/LyricsPreferenceSections';
import { PlayerButtonsEditor } from '@/components/PlayerButtonsEditor';
import { PlayerPreferenceSections } from '@/components/PlayerPreferenceSections';
import Icon from '@/components/Icon';
import { PlayerPreviewStage } from '@/components/PlayerPreviewStage';
import type { PlayerPreviewPage } from '@/components/PlayerPreview';
import { SettingRow, SettingsGroup, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useAccent } from '@/hooks/useAccent';
import { useT } from '@/i18n';
import { profileScopeId } from '@/store/auth';
import { resetPlayerAppearance, useSettings } from '@/store/settings';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

const PAGES: { key: PlayerPreviewPage; title: string }[] = [
  { key: 'player', title: 'Player' },
  { key: 'lyrics', title: 'Lyrics' },
  { key: 'queue', title: 'Queue' },
];

export default function CustomizePlayer() {
  const t = useT();
  const router = useRouter();
  useTheme();
  const accent = useAccent();
  const [page, selectPage] = useState<PlayerPreviewPage>('player');
  const [reordering, setReordering] = useState(false);
  const classic = useSettings((s) => s.playerPresentation) === 'resonus';
  const editingButtons = page === 'player' && classic && reordering;

  const restore = () => {
    const profile = profileScopeId();
    Alert.alert(t('Reset player appearance?'), t('This also resets the bottom row order.'), [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Restore defaults'),
        onPress: () => {
          if (profileScopeId() === profile && useSettings.getState().hydrated) resetPlayerAppearance();
        },
      },
    ]);
  };

  return (
    <SettingsPage title={t('Customize player')} headerAction={
      <Pressable accessibilityRole="button" accessibilityLabel={t('Restore defaults')} hitSlop={8} onPress={restore}>
        <Icon name="refresh" size={22} color={accent} />
      </Pressable>
    }>
      <PlayerPreviewStage page={page}>
        <View style={styles.controls}>
          <ScrollView
            horizontal showsHorizontalScrollIndicator={false}
            style={styles.tabs}
            contentContainerStyle={styles.tabsContent}
            accessibilityRole="tablist"
          >
            {PAGES.map(({ key, title }) => (
              <Pressable key={key} onPress={() => {
                selectPage(key);
                setReordering(false);
              }} accessibilityRole="tab" accessibilityState={{ selected: page === key }}
                style={[styles.tab, page === key && styles.selectedTab]}>
                <Text style={[styles.tabLabel, page === key && { color: accent }]}>{t(title)}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {editingButtons ? (
            <>
              <Pressable accessibilityRole="button" onPress={() => setReordering(false)} style={styles.doneButton}>
                <Text style={[styles.tabLabel, { color: accent }]}>{t('Done')}</Text>
              </Pressable>
              <PlayerButtonsEditor />
            </>
          ) : (
            <DockScrollView key={page} contentContainerStyle={settingsStyles.content}>
              {!classic && page !== 'queue' && (
                <SettingsGroup>
                  <SettingRow icon="options-outline" label={t('Player style and controls')} chevron
                    onPress={() => router.push({ pathname: '/settings/player-layout', params: { page } })} />
                </SettingsGroup>
              )}
              {page === 'player' && classic && (
                <SettingsGroup>
                  <SettingRow icon="albums-outline" label={t('Bottom row')} chevron onPress={() => setReordering(true)} />
                </SettingsGroup>
              )}
              {page === 'lyrics'
                ? <LyricsPreferenceSections tools={false} />
                : <PlayerPreferenceSections section={page} />}
            </DockScrollView>
          )}
        </View>
      </PlayerPreviewStage>
    </SettingsPage>
  );
}

const styles = themed((colors) => ({
  controls: { flex: 1 },
  tabs: { flexGrow: 0, flexShrink: 0 },
  tabsContent: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  tab: { justifyContent: 'center', paddingHorizontal: spacing.md, minHeight: 44, borderRadius: radius.pill },
  selectedTab: { backgroundColor: colors.surface },
  tabLabel: { fontSize: fontSize.md, fontWeight: '600', color: colors.text },
  doneButton: { marginHorizontal: spacing.lg, marginBottom: spacing.sm, alignSelf: 'flex-end', padding: spacing.xs },
}));
