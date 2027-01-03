import { HomePartPreview } from '@/components/HomeFeed';
/** A local draft preserves deletion, whitespace and Chinese IME composition. */
import { useEffect, useRef, useState } from 'react';
import { DockScrollView } from '@/components/DockScrollView';
import { SettingsPage, settingsStyles, TextRow } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { HOME_TITLE_MAX, normalizeHomeTitle } from '@/lib/homeTitle';
import { useSettings } from '@/store/settings';
import { profileScopeId } from '@/store/auth';
import { useTheme } from '@/theme';

export default function HomeTitleSettings() {
  useTheme();
  const t = useT();
  const saved = useSettings((state) => state.customHomeTitle);
  const setTitle = useSettings((state) => state.setCustomHomeTitle);
  const [draft, setDraft] = useState(saved);
  const draftRef = useRef(saved);
  const editingScope = useRef(profileScopeId());
  useEffect(() => {
    draftRef.current = saved;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Imported/profile settings replace an external saved value; keystrokes stay in the local draft.
    setDraft(saved);
  }, [saved]);
  useEffect(() => () => {
    // Navigation can unmount a focused native input before its end-edit event
    // arrives. Save the last draft without writing it into another profile.
    if (profileScopeId() !== editingScope.current) return;
    const title = normalizeHomeTitle(draftRef.current);
    if (useSettings.getState().customHomeTitle !== title) useSettings.getState().setCustomHomeTitle(title);
  }, []);
  const commit = (text: string) => {
    if (profileScopeId() !== editingScope.current) return;
    const title = normalizeHomeTitle(text);
    draftRef.current = title;
    setTitle(title);
    setDraft(title);
  };

  return (
    <SettingsPage title={t('Home title')}>
      <DockScrollView contentContainerStyle={settingsStyles.content} keyboardShouldPersistTaps="handled">
        <TextRow label={t('Home title')}
          description={t('Changes only the large Home heading. A custom title replaces the greeting. Leave it empty to restore your greeting settings or the translated Home title. Saved when you finish editing.')}
          value={draft} placeholder={t('Home')} maxLength={HOME_TITLE_MAX}
          onChange={(text) => { draftRef.current = text; setDraft(text); }} onEndEditing={commit} />
        <HomePartPreview part="heading" draft={draft} />
      </DockScrollView>
    </SettingsPage>
  );
}
