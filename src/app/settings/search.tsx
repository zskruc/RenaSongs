import SettingsDirectorySearch from '@/components/SettingsDirectorySearch';
import { SettingsPage } from '@/components/SettingsUI';
import { EmptyState } from '@/components/EmptyState';
import { useT } from '@/i18n';

/** Existing links into Search use the same search surface as the directory. */
export default function SettingsSearchScreen() {
  const t = useT();
  return <SettingsPage title={t('Search')}>
    <SettingsDirectorySearch autoFocus renderDirectory={(recent) => (
      recent ?? <EmptyState icon="search" title={t('Find a setting')}
        subtitle={t('Search Chinese, English, or common pinyin such as boli, geci and yinzhi.')} />
    )} />
  </SettingsPage>;
}
