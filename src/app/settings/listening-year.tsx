import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import { useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type LayoutRectangle } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { DockScrollView } from '@/components/DockScrollView';
import { SelectList, SettingRow, SettingsGroup, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { toneOf } from '@/hooks/useDominantColor';
import { useListeningReport } from '@/hooks/useListeningReport';
import { useT } from '@/i18n';
import { listeningBars } from '@/lib/listeningMath';
import { listeningDurationParts, listeningRankItems, type ListeningRankTab } from '@/lib/listeningPresentation';
import { shareCapturedPoster } from '@/lib/lyricPoster';
import { materializeLyricPoster } from '@/lib/lyricPosterExport';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { themed, useTheme } from '@/theme';

const GROUPS = [
  { type: 'artists', title: 'Top artists' },
  { type: 'songs', title: 'Top songs' },
  { type: 'albums', title: 'Top albums' },
] as const;

export default function ListeningYearPage() {
  const t = useT(), theme = useTheme(), model = useListeningReport('year');
  const language = useSettings((state) => state.language);
  const poster = useRef<View>(null);
  const layout = useRef<LayoutRectangle | null>(null);
  const exportRunning = useRef(false);
  const [busy, setBusy] = useState(false);
  const [measured, setMeasured] = useState(false);
  const report = model.report;
  const hasReport = !!report && (report.plays > 0 || report.seconds > 0);
  const captureIdentity = useRef({ profile: model.profile, year: model.year, report });
  useLayoutEffect(() => {
    captureIdentity.current = { profile: model.profile, year: model.year, report };
  }, [model.profile, model.year, report]);
  const displayNumber = new Intl.NumberFormat(language);
  const duration = listeningDurationParts(report?.seconds ?? 0, language);
  const months = listeningBars(report?.days ?? [], 'year', model.year, model.at);
  const peak = Math.max(1, ...months.map((month) => month.seconds));
  const monthFormat = new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' });

  const share = async () => {
    if (!hasReport || !measured || exportRunning.current || !model.canAct()) return;
    const snapshot = captureIdentity.current;
    const current = () => model.canAct() && captureIdentity.current.profile === snapshot.profile
      && captureIdentity.current.year === snapshot.year && captureIdentity.current.report === snapshot.report;
    exportRunning.current = true;
    setBusy(true);
    try {
      const result = await shareCapturedPoster({
        current, available: Sharing.isAvailableAsync,
        capture: () => {
          const size = layout.current;
          if (!current() || !size?.width || !size.height) throw new Error('Poster layout unavailable');
          return captureRef(poster, {
            format: 'png', result: 'tmpfile', quality: 1, width: 1080,
            height: Math.round(size.height * 1080 / size.width),
          });
        },
        materialize: (uri) => materializeLyricPoster(uri, 'listening'),
        share: (uri) => Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: t('Listening year in review') }),
        release: releaseCapture,
      });
      if (result === 'unavailable' && current()) useToast.getState().show(t('Sharing is not available on this device.'));
    } catch {
      if (current()) useToast.getState().show(t('Could not create the listening poster.'));
    } finally {
      exportRunning.current = false;
      setBusy(false);
    }
  };

  return <SettingsPage title={t('Listening year in review')}>
    <DockScrollView contentContainerStyle={[settingsStyles.content, styles.content]}>
      <SelectList disabled={busy} label={t('Year')} value={model.year} onChange={model.setYear} options={model.years} />
      {hasReport && report ? <>
        <View ref={poster} collapsable={false} style={styles.poster} onLayout={(event) => {
          layout.current = event.nativeEvent.layout;
          setMeasured(event.nativeEvent.layout.width > 0 && event.nativeEvent.layout.height > 0);
        }}>
          <LinearGradient colors={[toneOf(theme.accent, 0.25, 0.64), '#151923', '#10121A']}
            locations={[0, 0.47, 1]} style={StyleSheet.absoluteFill} />
          {/* The preview is captured as-is, so poster text uses fixed sizes. */}
          <Text allowFontScaling={false} style={styles.brand}>RenaSongs</Text>
          <Text allowFontScaling={false} style={styles.year}>{model.year}</Text>
          <Text allowFontScaling={false} style={styles.title}>{t('Listening year in review')}</Text>
          <View style={styles.metrics}>
            {[
              { value: duration.value, label: t(duration.unit) },
              { value: displayNumber.format(report.songs), label: t('Songs') },
              { value: displayNumber.format(report.activeDays), label: t('Active days') },
            ].map((metric) => <View key={metric.label} style={styles.metric}>
              <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={styles.metricValue}>{metric.value}</Text>
              <Text allowFontScaling={false} style={styles.meta}>{metric.label}</Text>
            </View>)}
          </View>
          <Text allowFontScaling={false} style={styles.groupTitle}>{t('Listening by month')}</Text>
          <View style={styles.months}>
            {months.map((month, index) => {
              const monthName = monthFormat.format(new Date(Date.UTC(model.year, index, 1)));
              const time = listeningDurationParts(month.seconds, language);
              return <View key={month.key} style={styles.month} accessible accessibilityLabel={`${monthName}, ${time.value} ${t(time.unit)}`}>
                <View style={[styles.bar, { height: 3 + 49 * month.seconds / peak, opacity: month.seconds > 0 ? 0.9 : 0.23 }]} />
                <Text allowFontScaling={false} style={styles.monthNumber}>{index + 1}</Text>
              </View>;
            })}
          </View>
          {GROUPS.map(({ type, title }: { type: ListeningRankTab; title: string }) => {
            const entries = listeningRankItems(report, type, 'music').slice(0, 5);
            if (!entries.length) return null;
            return <View key={type} style={styles.group}>
              <Text allowFontScaling={false} style={styles.groupTitle}>{t(title)}</Text>
              {entries.map((entry, index) => <View key={entry.key} style={styles.rank}>
                <Text allowFontScaling={false} style={styles.rankNumber}>{String(index + 1).padStart(2, '0')}</Text>
                <Text allowFontScaling={false} numberOfLines={1} style={styles.rankTitle}>{entry.title}</Text>
              </View>)}
            </View>;
          })}
        </View>
        <SettingsGroup>
          <SettingRow icon="share-outline" label={t('Share listening poster')}
            disabled={busy || !measured} onPress={() => { void share(); }} />
        </SettingsGroup>
        <Text style={styles.note}>{t('Created on this device from your recorded listening.')}</Text>
      </> : model.initialLoading ? <ActivityIndicator color={theme.accent} /> : model.error
        ? <SettingsGroup><SettingRow label={t('Retry')} onPress={model.refresh} /></SettingsGroup>
        : <Text style={styles.note}>{t('No music listening recorded for this year.')}</Text>}
    </DockScrollView>
  </SettingsPage>;
}

const styles = themed((c) => ({
  content: { gap: 16 },
  poster: { width: '100%', maxWidth: 430, alignSelf: 'center', borderRadius: 22, overflow: 'hidden', padding: 23, gap: 7, backgroundColor: '#10121A' },
  brand: { color: '#E0E5F4', fontSize: 14, fontWeight: '600' },
  year: { color: '#FFFFFF', fontSize: 58, lineHeight: 65, fontWeight: '800', letterSpacing: -2 },
  title: { color: '#F7F8FF', fontSize: 21, fontWeight: '700' },
  metrics: { flexDirection: 'row', paddingVertical: 15, gap: 6 },
  metric: { flex: 1, minWidth: 0, gap: 3 },
  metricValue: { color: '#FFFFFF', fontSize: 23, fontWeight: '700' },
  meta: { color: '#D1D8EB', fontSize: 12 },
  months: { flexDirection: 'row', alignItems: 'flex-end', height: 67, gap: 4 },
  month: { flex: 1, alignItems: 'center', gap: 4 },
  bar: { width: '100%', maxWidth: 22, backgroundColor: '#C7D7FA', borderRadius: 4 },
  monthNumber: { color: '#D1D8EB', fontSize: 9 },
  group: { gap: 5, paddingTop: 9 },
  groupTitle: { color: '#E7ECFA', fontSize: 15, fontWeight: '700' },
  rank: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rankNumber: { color: '#B5C5EC', fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rankTitle: { flex: 1, color: '#FFFFFF', fontSize: 13, fontWeight: '500' },
  note: { color: c.textSecondary, paddingHorizontal: 4, fontSize: 13 },
}));
