/** Font picker — list with radio on the active one, plus custom font. */
import { FontPreview } from '@/components/AppearancePreviews';
import { DockScrollView } from '@/components/DockScrollView';
import { Dialog } from '@/components/Dialog';
import * as DocumentPicker from 'expo-document-picker';
import * as Font from 'expo-font';
import { useState } from 'react';

import { SettingRow, SelectList, SettingsGroup, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { importCustomFont, removeCustomFontFiles } from '@/lib/customFont';
import { APP_FONT_LABELS, APP_TEXT_SCALES, type AppFont, useSettings } from '@/store/settings';
import { useTheme } from '@/theme';

export default function FontSettings() {
  useTheme();
  const t = useT();
  const appFont = useSettings((s) => s.appFont);
  const setAppFont = useSettings((s) => s.setAppFont);
  const appTextScale = useSettings((s) => s.appTextScale);
  const setAppTextScale = useSettings((s) => s.setAppTextScale);
  const customFontFamily = useSettings((s) => s.customFontFamily);
  const customFontUri = useSettings((s) => s.customFontUri);
  const setCustomFont = useSettings((s) => s.setCustomFont);
  const [picking, setPicking] = useState(false);
  const [fontError, setFontError] = useState(false);

  const options: { value: AppFont; label: string }[] = (
    (Object.keys(APP_FONT_LABELS) as AppFont[]).filter((v) => v !== 'custom')
  ).map((value) => ({
    value,
    label: value === 'system' ? `${t('System font')} (${t('default')})` : t(APP_FONT_LABELS[value]),
  }));

  async function pickFont() {
    if (picking) return;
    setPicking(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['font/ttf', 'font/otf', 'application/x-font-ttf', 'application/x-font-otf',
          'application/font-sfnt', 'application/x-openfont', 'font/opentype',
          'font/sfnt', 'application/octet-stream'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const { family, file } = await importCustomFont(asset.uri, asset.name);
      setCustomFont(family, file);
      setAppFont('custom');
    } catch {
      setFontError(true);
    } finally {
      setPicking(false);
    }
  }

  function removeCustomFont() {
    setCustomFont(null, null);
    setAppFont('system');
    void removeCustomFontFiles(customFontUri).catch(() => undefined);
  }

  // Only "Active" when it really is: a font that failed to load (a missing
  // file, say) leaves the app on the system font.
  const customActive = appFont === 'custom' && !!customFontFamily && Font.isLoaded(customFontFamily);

  return (
    <SettingsPage title={t('Font')}>
      <DockScrollView contentContainerStyle={settingsStyles.content}>
        <FontPreview label={t(APP_FONT_LABELS[appFont === 'custom' && !customActive ? 'system' : appFont])} scale={appTextScale} />
        <SelectList label={t('Text size')} value={appTextScale} onChange={setAppTextScale}
          description={t('Adjusts app text on top of your device text size.')}
          options={APP_TEXT_SCALES.map((value) => ({ value, label: value === 1 ? t('Default') : `${Math.round(value * 100)}%` }))} />
        <SelectList options={options} value={appFont} onChange={setAppFont} collapsible={false} />
        <SettingsGroup>
          <SettingRow
            label={t(APP_FONT_LABELS.custom)}
            description={
              customActive
                ? customFontUri?.split('/').pop() ?? t('Loaded')
                : t('Load a .ttf or .otf file')
            }
            icon="color-filter-outline"
            right={customActive ? t('Active') : undefined}
            onPress={pickFont}
          />
          {appFont === 'custom' && customFontFamily ? (
            <SettingRow
              label={t('Remove custom font')}
              destructive
              onPress={removeCustomFont}
            />
          ) : null}
        </SettingsGroup>
      </DockScrollView>
      <Dialog
        visible={fontError}
        title={t("Couldn't load the font")}
        message={t('Make sure the file is a valid .ttf or .otf font.')}
        confirmLabel={t('Close')}
        onCancel={() => setFontError(false)}
        onConfirm={() => setFontError(false)}
      />
    </SettingsPage>
  );
}
