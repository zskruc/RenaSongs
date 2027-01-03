/**
 * Settings › Android Auto: the tabs the car shows and what its Home holds,
 * each a list to switch and drag (#438).
 */
import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { NestedReorderableList, ScrollViewContainer } from 'react-native-reorderable-list';

import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { GlassSwitch } from '@/components/glass';
import { CarSettingsPreview, CAR_HOME_LOOK, CAR_TAB_LOOK, type CarLook } from '@/components/CarSettingsPreview';
import { SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import { CAR_TABS_MAX, type CarItem, carTabs, type CarTabKey } from '@/lib/carLayout';
import { useSettings } from '@/store/settings';
import { spacing, useTheme } from '@/theme';

function CarList<K extends string>({ items, setItems, labels, full = false }: {
  items: CarItem<K>[];
  setItems: (next: CarItem<K>[]) => void;
  labels: Record<K, CarLook>;
  full?: boolean;
}) {
  const t = useT();
  const colors = useTheme();
  return <NestedReorderableList
    data={items} scrollEnabled={false} shouldUpdateActiveItem
    keyExtractor={(item) => item.key}
    onReorder={({ from, to }) => {
      const next = items.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      setItems(next);
    }}
    renderItem={({ item, index }) => {
      const label = t(labels[item.key].label);
      const muted = full && !item.enabled;
      return <SettingsReorderItem index={index} count={items.length}>
        <SettingsReorderRow label={label} icon={labels[item.key].icon} muted={muted}>
          {item.key === 'home' ? <Text style={settingsStyles.rowDescription}>{t('Always shown')}</Text> :
            <GlassSwitch accessibilityLabel={label} value={item.enabled} disabled={muted}
              onValueChange={(enabled) => setItems(items.map((entry) => entry.key === item.key ? { ...entry, enabled } : entry))}
              trackColor={{ false: colors.control, true: colors.accent }} thumbColor={colors.knob} />}
        </SettingsReorderRow>
      </SettingsReorderItem>;
    }}
  />;
}

export default function CarSettings() {
  useTheme();
  const t = useT();
  const bottomPad = useScreenBottomPadding();
  const tabs = useSettings((s) => s.carTabs);
  const setTabs = useSettings((s) => s.setCarTabs);
  const home = useSettings((s) => s.carHome);
  const setHome = useSettings((s) => s.setCarHome);
  const visible = carTabs(tabs);
  const full = visible.length >= CAR_TABS_MAX;
  const [selected, select] = useState<CarTabKey>('home');
  const { width, height } = useWindowDimensions();
  const split = width >= 920 || (width >= 600 && width > height);

  const changeTabs = (next: CarItem<CarTabKey>[]) => {
    const enabled = carTabs(next);
    select(enabled.find(key => !visible.includes(key)) ?? (enabled.includes(selected) ? selected : 'home'));
    setTabs(next);
  };

  return (
    <SettingsPage title={t('Android Auto')}>
      <View style={{ flex: 1, flexDirection: split ? 'row' : 'column' }}>
        <View style={{ padding: spacing.lg, paddingVertical: spacing.sm, width: split ? '46%' : '100%',
          alignSelf: split ? 'center' : 'stretch' }}>
          <CarSettingsPreview tabs={visible} home={home} selected={selected} select={select} />
        </View>
        <ScrollViewContainer style={{ flex: 1 }} contentContainerStyle={[settingsStyles.content, { paddingBottom: bottomPad }]}>
          <Text style={settingsStyles.sectionTitle}>{t('Tabs in the car')}</Text>
          <Text style={[settingsStyles.rowDescription, { marginBottom: spacing.sm }]}>
            {t('Android Auto shows up to {n}. If the car is connected, changes may need it to connect again.', {
              n: CAR_TABS_MAX,
            })}
          </Text>
          <CarList items={tabs} labels={CAR_TAB_LOOK} setItems={changeTabs} full={full} />
          <Text style={[settingsStyles.sectionTitle, { marginTop: spacing.lg }]}>{t('Home in the car')}</Text>
          <CarList items={home} labels={CAR_HOME_LOOK} setItems={(next) => { select('home'); setHome(next); }} />
        </ScrollViewContainer>
      </View>
    </SettingsPage>
  );
}
