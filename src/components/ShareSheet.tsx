/**
 * Bottom sheet that asks how long a shared link should live, and then makes it.
 *
 * Choosing IS sharing: there is no confirm button, so this costs one tap over
 * the old behaviour of creating the link straight away. The last choice comes
 * back marked the next time, because people who share tend to share the same
 * way twice.
 *
 * Mounted once in the root layout; opened from anywhere with
 * `useSharePicker.getState().open(...)`.
 */
import Icon from '@/components/Icon';
import { GlassSwitch as Switch } from '@/components/glass';
import { MenuGlassCardFrame, MenuGlassCardHeader } from '@/components/MenuGlassCard';
import DateTimePicker, {
  DateTimePickerAndroid,
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Clipboard,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { useAccent } from '@/hooks/useAccent';
import { useBottomSheetAnim } from '@/hooks/useBottomSheetAnim';
import { useT } from '@/i18n';
import { metadataOperation } from '@/lib/metadata/repository';
import { musicPlatformLinks, resolveAppleMusicLink, type PlatformTrack } from '@/lib/musicPlatformLinks';
import { canShareDownloads, shareItem } from '@/lib/share';
import { useSettings, BITRATE_OPTIONS, SHARE_EXPIRIES, SHARE_FORMATS, type ShareExpiry } from '@/store/settings';
import { useSharePicker, type ShareTarget } from '@/store/sharePicker';
import { useToast } from '@/store/toast';
import { colors, fontSize, spacing, themed } from '@/theme';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * "Never", as a date. There is no value that means no expiry: leaving it out,
 * a zero and a negative all read as "use your default" on the other side, so
 * the only honest way to say never is to say a date nobody will be around for.
 */
const NEVER = Date.UTC(2100, 0, 1);

/**
 * When a link made now should stop working. A month is 30 days: nobody sharing
 * an album means "the 31st at this exact time", and the exact date is there for
 * whoever does.
 */
function expiryAt(kind: ShareExpiry): number {
  const spans: Record<Exclude<ShareExpiry, 'never'>, number> = {
    hour: HOUR,
    day: DAY,
    week: 7 * DAY,
    month: 30 * DAY,
  };
  return kind === 'never' ? NEVER : Date.now() + spans[kind];
}

/** Global instance: mounted once, opens from the store. */
export function GlobalShareSheet() {
  const target = useSharePicker((s) => s.target);
  const session = useSharePicker((s) => s.session);
  return target ? <ShareContent key={session} target={target} session={session} /> : null;
}

function ShareContent({ target, session }: { target: ShareTarget; session: number }) {
  return target.platformTrack
    ? <PlatformShareContent track={target.platformTrack} session={session} />
    : <ServerShareContent target={target} session={session} />;
}

function PlatformShareContent({ track, session }: { track: PlatformTrack; session: number }) {
  const t = useT();
  const language = useSettings((s) => s.language);
  const accent = useAccent();
  const toast = useToast((s) => s.show);
  const request = useRef<AbortController | null>(null);
  const directAppleLink = useRef<string | null | undefined>(undefined);
  const closing = useRef(false);
  const [busy, setBusy] = useState(false);
  const links = musicPlatformLinks(track, language);
  const isCurrent = () => useSharePicker.getState().session === session;
  const closeNow = () => { if (isCurrent()) useSharePicker.getState().close(); };
  const { dismiss, backdropStyle, sheetStyle, onSheetLayout, motion, onModalShow } = useBottomSheetAnim(
    true, closeNow, 'card', session,
  );
  const close = () => {
    closing.current = true;
    request.current?.abort();
    request.current = null;
    dismiss(closeNow);
  };
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);

  async function act(link: (typeof links)[number], copy: boolean) {
    if (!isCurrent() || closing.current || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const owns = () => isCurrent() && request.current === controller;
    try {
      if (link.name === 'Apple Music' && directAppleLink.current === undefined) {
        setBusy(true);
        let deadline: ReturnType<typeof setTimeout> | undefined;
        const fallback = new Promise<undefined>((resolve) => {
          deadline = setTimeout(() => { controller.abort(); resolve(undefined); }, 2300);
        });
        try {
          const lookup = resolveAppleMusicLink(track, language, metadataOperation(undefined, controller.signal, owns));
          directAppleLink.current = await Promise.race([lookup, fallback]) ?? null;
        } catch { /* The same storefront's search is always available as a fallback. */ }
        finally { clearTimeout(deadline); }
      }
      if (!owns()) return;
      const url = link.name === 'Apple Music' ? directAppleLink.current ?? link.url : link.url;
      if (copy) {
        if (Platform.OS === 'web') await globalThis.navigator.clipboard.writeText(url);
        else Clipboard.setString(url);
        if (owns()) toast(t('Link copied'));
      } else {
        await Linking.openURL(url);
      }
    } catch {
      if (owns()) toast(copy ? t("Couldn't copy the link") : t("Couldn't open the link"));
    } finally {
      if (owns()) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <Modal onShow={onModalShow} transparent animationType="none" visible onRequestClose={close}>
    <MenuGlassCardFrame motion={motion} onClose={close} backdropStyle={backdropStyle} cardStyle={sheetStyle} onLayout={onSheetLayout}>
      <MenuGlassCardHeader title={t('Music platform links')} subtitle={track.title} onClose={close} />
      <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
        {links.map((link) => {
          const label = link.name === 'NetEase Cloud Music' ? t('NetEase Cloud Music') : link.name === 'QQ Music' ? t('QQ Music') : link.name;
          return <View key={link.name} style={styles.platformRow}>
            <Pressable disabled={busy} style={styles.platformMain} accessibilityRole="link"
              accessibilityLabel={t('Open on {platform}', { platform: label })} onPress={() => { void act(link, false); }}>
              <Text style={styles.rowText}>{label}</Text>
              <Icon name="open-outline" size={18} color={colors.textSecondary} />
            </Pressable>
            <Pressable disabled={busy} style={styles.copy} accessibilityRole="button"
              accessibilityLabel={t('Copy {platform} link', { platform: label })} onPress={() => { void act(link, true); }}>
              {busy && link.name === 'Apple Music' ? <ActivityIndicator size="small" color={accent} />
                : <Icon name="copy-outline" size={18} color={colors.textSecondary} />}
            </Pressable>
          </View>;
        })}
      </ScrollView>
    </MenuGlassCardFrame>
  </Modal>;
}

function ServerShareContent({ target, session }: { target: ShareTarget; session: number }) {
  const mounted = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const isOpenSession = () => {
    const current = useSharePicker.getState();
    return mounted.current && current.session === session && current.target !== null;
  };
  const closeNow = () => {
    if (!isOpenSession()) return;
    useSharePicker.getState().close();
  };
  const t = useT();
  // From the store, not `colors.accent`: the sheet has to re-render for the
  // switch and the tick to follow a change of accent.
  const accent = useAccent();
  const toast = useToast((s) => s.show);
  const lastUsed = useSettings((s) => s.shareExpiry);
  const setLastUsed = useSettings((s) => s.setShareExpiry);
  const downloads = useSettings((s) => s.shareDownloadable);
  const setDownloads = useSettings((s) => s.setShareDownloadable);
  const bitRate = useSettings((s) => s.shareBitRate);
  const setBitRate = useSettings((s) => s.setShareBitRate);
  const format = useSettings((s) => s.shareFormat);
  const setFormat = useSettings((s) => s.setShareFormat);
  const [pickingQuality, setPickingQuality] = useState(false);
  // Only Navidrome can be told this, and only through its own API. Elsewhere
  // the row isn't there rather than being there and doing nothing.
  const canDownloads = canShareDownloads();
  const { dismiss, backdropStyle, sheetStyle, onSheetLayout, motion, onModalShow } = useBottomSheetAnim(
    true,
    closeNow,
    'card',
    session,
  );
  const close = () => dismiss(closeNow);
  /** The calendar is open (Android shows it as its own dialog). */
  const [pickingDate, setPickingDate] = useState(false);
  /** Waiting for the server to mint the link. */
  const [sharing, setSharing] = useState(false);

  const labels: Record<ShareExpiry, string> = {
    hour: t('1 hour'),
    day: t('1 day'),
    week: t('1 week'),
    month: t('1 month'),
    // "Never" here is a link that does not expire, and elsewhere it is a plain
    // no ("play downloaded songs: never"). Some languages want a different word
    // for each, and with one key the two uses had to share whichever came last:
    // Russian went from «Бессрочно» to «Никогда» for that reason. The context
    // suffix is optional, so a language that is happy with one word still only
    // defines "Never".
    never: t('Never::expiry'),
  };

  /** The calendar's answer: a date, or nothing if it was dismissed. */
  function onDatePicked(event: DateTimePickerEvent, date?: Date) {
    if (!isOpenSession()) return;
    setPickingDate(false);
    if (event.type !== 'set' || !date) return;
    // End of the chosen day: picking "the 5th" means the link works through
    // the 5th, not until midnight opening it.
    date.setHours(23, 59, 59, 999);
    void share(date.getTime());
  }

  /**
   * Tomorrow as the starting point, and nothing before the next hour: a link
   * that expired before it was made is not something to let anyone pick.
   *
   * On Android the calendar is opened imperatively, as its own dialog: as a
   * component it would be rendered inside this sheet's Modal, which is the way
   * to have a native dialog come up behind it.
   */
  function pickDate() {
    if (!isOpenSession() || inFlight.current) return;
    if (Platform.OS !== 'android') {
      setPickingDate(true);
      return;
    }
    DateTimePickerAndroid.open({
      value: new Date(Date.now() + DAY),
      minimumDate: new Date(Date.now() + HOUR),
      mode: 'date',
      onChange: onDatePicked,
    });
  }

  /** Creates the link with this expiry and hands it to the system sheet. */
  async function share(expiresAt: number) {
    if (!isOpenSession() || inFlight.current) return;
    inFlight.current = true;
    setSharing(true);
    const quality = canDownloads && bitRate > 0 ? { format, maxBitRate: bitRate } : null;
    const res = await shareItem(target.id, target.name, expiresAt, canDownloads && downloads, quality);
    // The authorized share still completes; only its old card's UI work is
    // discarded if another selection opened while the server/system was busy.
    if (!isOpenSession()) return;
    inFlight.current = false;
    setSharing(false);
    close();
    if (!res.ok) toast(t("Couldn't create the link"));
    // The link is out and it plays; it is only the downloading part that didn't
    // take, and saying nothing would leave whoever gets it wondering.
    else if (res.downloadsFailed) toast(t("Server didn't allow downloads"));
  }

  return (
    <Modal onShow={onModalShow} transparent animationType="none" visible onRequestClose={close}>
      <MenuGlassCardFrame
        motion={motion}
        onClose={close}
        backdropStyle={backdropStyle}
        cardStyle={sheetStyle}
        onLayout={onSheetLayout}
      >
        <MenuGlassCardHeader
          title={target.name ? t('Share “{name}”', { name: target.name }) : t('Share')}
          subtitle={t('The link expires in')}
          onClose={close}
        />
        <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
          <View style={styles.divider} />
          {sharing ? (
            <ActivityIndicator style={{ marginVertical: spacing.xl }} color={accent} />
          ) : (
            <>
              {SHARE_EXPIRIES.map((kind) => (
                <Pressable
                  key={kind}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                  accessibilityRole="button"
                  onPress={() => {
                    setLastUsed(kind);
                    void share(expiryAt(kind));
                  }}
                >
                  <Text style={styles.rowText}>{labels[kind]}</Text>
                  {/* The last one used, so sharing the same way twice is a
                      matter of tapping where the tick already is. */}
                  {kind === lastUsed ? (
                    <Icon name="checkmark" size={20} color={accent} />
                  ) : null}
                </Pressable>
              ))}
              <Pressable
                style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
                onPress={pickDate}
              >
                <Text style={styles.rowText}>{t('Pick a date…')}</Text>
                <Icon name="calendar-outline" size={20} color={colors.textSecondary} />
              </Pressable>
              {/* Below the line because it is not one of the answers: it does
                  not share, it decides what the link will allow. */}
              {canDownloads ? (
                <>
                  <View style={styles.divider} />
                  <Pressable
                    style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: downloads }}
                    onPress={() => setDownloads(!downloads)}
                  >
                    <Text style={styles.rowText}>{t('Allow downloads')}</Text>
                    <Switch
                      value={downloads}
                      onValueChange={setDownloads}
                      trackColor={{ false: colors.control, true: accent }}
                      thumbColor={colors.knob}
                    />
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: pickingQuality }}
                    onPress={() => setPickingQuality((open) => !open)}
                  >
                    <Text style={styles.rowText}>{t('Quality')}</Text>
                    <Text style={styles.qualityValue}>{bitRate ? `${bitRate} kbps · ${FORMAT_LABELS[format]}` : t('Original')}</Text>
                    <Icon name={pickingQuality ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
                  </Pressable>
                  {pickingQuality ? (
                    <View style={styles.choices}>
                      <View style={styles.chips}>
                        {BITRATE_OPTIONS.map(({ value, label }) => (
                          <QualityChoice key={value} label={value ? label : t('Original')}
                            selected={value === bitRate} accent={accent} onPress={() => setBitRate(value)} />
                        ))}
                      </View>
                      {bitRate > 0 ? <View style={styles.chips}>
                        {SHARE_FORMATS.map((item) => (
                          <QualityChoice key={item} label={FORMAT_LABELS[item]} selected={item === format}
                            accent={accent} onPress={() => setFormat(item)} />
                        ))}
                      </View> : null}
                    </View>
                  ) : null}
                </>
              ) : null}
            </>
          )}
        </ScrollView>
      </MenuGlassCardFrame>

      {/* Everywhere that is not Android, where the calendar is a component. */}
      {pickingDate ? (
        <DateTimePicker
          value={new Date(Date.now() + DAY)}
          mode="date"
          minimumDate={new Date(Date.now() + HOUR)}
          onChange={onDatePicked}
        />
      ) : null}
    </Modal>
  );
}

const FORMAT_LABELS = { mp3: 'MP3', opus: 'Opus', aac: 'AAC' };

function QualityChoice({ label, selected, accent, onPress }: {
  label: string; selected: boolean; accent: string; onPress: () => void;
}) {
  return <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected }}
    style={({ pressed }) => [styles.chip, selected && { backgroundColor: accent, borderColor: accent },
      pressed && { opacity: 0.6 }]}>
    <Text style={[styles.qualityValue, selected && { color: colors.onAccent }]}>{label}</Text>
  </Pressable>;
}

const styles = themed((colors) => ({
  scroll: { flexShrink: 1, minHeight: 0 },
  divider: { height: 1, backgroundColor: colors.border, marginBottom: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  rowText: { color: colors.text, fontSize: fontSize.md, flex: 1 },
  platformRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 0.5, borderColor: colors.border },
  platformMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  copy: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  qualityValue: { color: colors.textSecondary, fontSize: fontSize.sm },
  choices: { gap: spacing.sm, paddingBottom: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
}));
