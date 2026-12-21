import * as Sharing from 'expo-sharing';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, PixelRatio, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef, releaseCapture } from 'react-native-view-shot';

import { CACHED_COVER, COVER, songCoverUrl, type Song } from '@/api/data';
import { cachedCoverPath } from '@/components/Cover';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { ShareCardArt, STORY_HEIGHT, STORY_WIDTH, type StoryArt, type StoryBackground } from '@/components/ShareCardArt';
import { SettingsPage } from '@/components/SettingsUI';
import { useCoverTint } from '@/hooks/useDominantColor';
import { useLyrics } from '@/hooks/useLyrics';
import { useScreenSize } from '@/hooks/useScreenSize';
import { tg, useT } from '@/i18n';
import { MAX_POSTER_CHARS, posterLines, selectedPosterLines, shareCapturedPoster } from '@/lib/lyricPoster';
import { materializeLyricPoster } from '@/lib/lyricPosterExport';
import { useAuthStore } from '@/store/auth';
import { useShareCard } from '@/store/shareCard';
import { useToast } from '@/store/toast';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

const MAX_LINES = 4;
const ARTWORK_WAIT_MS = 6_000;
const lineKey = (_line: string, index: number) => String(index);

export default function ShareCardScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ session?: string }>();
  const navigation = useNavigation();
  const target = useShareCard((state) => state.target);
  const session = target && String(target.session) === params.session ? target : null;
  const mountedSession = useRef<typeof session>(null);
  useAuthStore((state) => state.auth);
  useAuthStore((state) => state.offline);
  useAuthStore((state) => state.offlineSource);
  useAuthStore((state) => state.autoOffline);

  useEffect(() => {
    if (!session) return;
    mountedSession.current = session;
    return () => {
      mountedSession.current = null;
      // Native exit can keep the screen mounted until its last frame. A
      // replayed effect for this same screen still owns the target.
      queueMicrotask(() => {
        if (mountedSession.current !== session) useShareCard.getState().clear(session.session);
      });
    };
  }, [session]);

  const current = useCallback(() => navigation.isFocused() && !!session?.owns()
    && useShareCard.getState().target === session, [navigation, session]);

  return <SettingsPage title={t('Share as image')}>
    {session?.owns() ? <StoryEditor key={session.session} song={session.song} current={current} />
      : <Text style={styles.hint}>{t("Couldn't make the image")}</Text>}
  </SettingsPage>;
}

function StoryEditor({ song, current }: { song: Song; current: () => boolean }) {
  const t = useT();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useScreenSize();
  const offline = useAuthStore((state) => state.offline);
  const rawCover = songCoverUrl(song, COVER.full);
  const cacheOnly = !!rawCover && (rawCover.startsWith(CACHED_COVER) || offline && /^https?:\/\//i.test(rawCover));
  const [cached, setCached] = useState<{ source: string; uri?: string }>();
  const cover = cacheOnly ? cached?.source === rawCover ? cached?.uri : undefined : rawCover;
  const resolvingCover = cacheOnly && cached?.source !== rawCover;
  useEffect(() => {
    if (!cacheOnly || !rawCover) return;
    let active = true;
    const resolved = (uri?: string) => { if (active) setCached({ source: rawCover, uri }); };
    void cachedCoverPath(rawCover).then(resolved, () => resolved());
    return () => { active = false; };
  }, [cacheOnly, rawCover]);

  const tint = useCoverTint(cover);
  const lyrics = useLyrics(song);
  const lines = useMemo(() => posterLines(lyrics.data).filter((line) => /[\p{L}\p{N}]/u.test(line)), [lyrics.data]);
  const [background, setBackground] = useState<StoryBackground>('color');
  const [selection, setSelection] = useState<{ source: string[]; indices: number[] }>();
  const selected = selection?.source === lines ? selection.indices : [];
  const [job, setJob] = useState<StoryArt | null>(null);
  const capturing = useRef(false);

  const art: StoryArt = {
    title: song.title,
    artist: song.artist,
    cover,
    color: tint.known ? tint.color : theme.accent,
    background,
    lines: selectedPosterLines(lines, selected),
  };
  const toggle = (index: number) => {
    if (capturing.current) return;
    const indices = selected.includes(index) ? selected.filter((value) => value !== index) : [...selected, index];
    if (indices.length > MAX_LINES || indices.length > 0 && !selectedPosterLines(lines, indices).length) {
      useToast.getState().show(t('Choose up to {lines} lines and {chars} characters.', { lines: MAX_LINES, chars: MAX_POSTER_CHARS }));
      return;
    }
    setSelection({ source: lines, indices });
  };
  const finish = useCallback(() => {
    capturing.current = false;
    setJob(null);
  }, []);
  const share = () => {
    if (!current() || capturing.current || resolvingCover) return;
    capturing.current = true;
    setJob(art);
  };

  const previewWidth = Math.min(width - 2 * spacing.lg, 350, Math.max(140, height * 0.3));
  const options: [StoryBackground, string][] = [
    ['color', t('Cover color')], ['blur', t('Blurred cover')], ['dark', t('Dark')],
  ];
  return <>
    {job ? <StoryCapture art={job} current={current} finish={finish} /> : null}
    <FlatList data={lines} keyExtractor={lineKey} extraData={[selected, job]}
      initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
      contentContainerStyle={styles.content}
      ListHeaderComponent={<>
        <View style={styles.preview}>
          <ShareCardArt key={(job ?? art).cover} art={job ?? art} width={previewWidth} />
        </View>
        <View style={styles.options} accessibilityRole="radiogroup">
          {options.map(([value, label]) => <GlassPressable key={value} buttonMaterial={false}
            accessibilityRole="radio" accessibilityState={{ selected: background === value, disabled: !!job }}
            disabled={!!job} onPress={() => { if (!capturing.current) setBackground(value); }}
            style={[styles.option, background === value && { backgroundColor: theme.accent }]}>
            <Text style={[styles.optionText, background === value && { color: colors.onAccent }]}>{label}</Text>
          </GlassPressable>)}
        </View>
        {lines.length ? <Text style={styles.hint}>{t('Tap up to four lines to put them on the image.')}</Text>
          : lyrics.isPending ? <ActivityIndicator accessibilityLabel={t('Loading…')} color={theme.accent} /> : null}
      </>}
      renderItem={({ item, index }) => <Pressable accessibilityRole="checkbox"
        accessibilityState={{ checked: selected.includes(index), disabled: !!job }} disabled={!!job}
        style={[styles.line, selected.includes(index) && { backgroundColor: theme.surfaceHighlight }]}
        onPress={() => toggle(index)}>
        <Icon name={selected.includes(index) ? 'checkbox' : 'square-outline'} size={22} color={theme.accent} />
        <Text style={styles.lineText}>{item}</Text>
      </Pressable>}
    />
    <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
      <GlassPressable buttonMaterial={false} accessibilityRole="button"
        accessibilityState={{ disabled: !!job || resolvingCover, busy: !!job }} disabled={!!job || resolvingCover}
        onPress={share} style={[styles.share, { backgroundColor: theme.accent }, (job || resolvingCover) && styles.working]}>
        {job ? <ActivityIndicator color={colors.onAccent} /> : <Icon name="share-outline" size={20} color={colors.onAccent} />}
        <Text style={styles.shareText}>{t('Create PNG and share')}</Text>
      </GlassPressable>
    </View>
  </>;
}

type ImageStatus = 'waiting' | 'drawn' | 'missing';

function StoryCapture({ art, current, finish }: { art: StoryArt; current: () => boolean; finish: () => void }) {
  const ref = useRef<View>(null);
  const [laidOut, setLaidOut] = useState(false);
  const [cover, setCover] = useState<ImageStatus>(art.cover ? 'waiting' : 'missing');
  const [backdrop, setBackdrop] = useState<ImageStatus>(art.cover && art.background === 'blur' ? 'waiting' : 'missing');
  const ready = laidOut && cover !== 'waiting' && backdrop !== 'waiting';
  const density = PixelRatio.get();
  const width = STORY_WIDTH / density;
  const height = STORY_HEIGHT / density;

  useEffect(() => {
    // A disconnected server must still let the card export with generated artwork.
    const timer = setTimeout(() => {
      setCover((status) => status === 'waiting' ? 'missing' : status);
      setBackdrop((status) => status === 'waiting' ? 'missing' : status);
    }, ARTWORK_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    const owns = () => active && current();
    async function exportCard() {
      try {
        // The readiness events are for these full-resolution views. Allow the
        // visible image or fallback to reach the native canvas before drawing it.
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const result = await shareCapturedPoster({
          current: owns, available: Sharing.isAvailableAsync,
          capture: () => captureRef(ref, { format: 'png', result: 'tmpfile', width: STORY_WIDTH, height: STORY_HEIGHT, quality: 1 }),
          materialize: (uri) => materializeLyricPoster(uri, 'story'),
          share: (uri) => Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: tg('Share as image') }),
          release: releaseCapture,
        });
        if (owns() && result === 'unavailable') useToast.getState().show(tg('Sharing is not available on this device.'));
      } catch {
        if (owns()) useToast.getState().show(tg("Couldn't make the image"));
      } finally {
        if (active) finish();
      }
    }
    void exportCard();
    return () => { active = false; };
  }, [current, finish, ready]);

  return <View ref={ref} collapsable={false} pointerEvents="none" accessible={false}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.offscreen, { width, height }]}
    onLayout={({ nativeEvent: { layout } }) => setLaidOut(layout.width > 0 && layout.height > 0)}>
    <ShareCardArt art={art} width={width}
      hasCover={cover !== 'missing'} hasBackdrop={backdrop !== 'missing'}
      onCover={(drawn) => setCover((status) => status === 'waiting' ? drawn ? 'drawn' : 'missing' : status)}
      onBackdrop={(drawn) => setBackdrop((status) => status === 'waiting' ? drawn ? 'drawn' : 'missing' : status)} />
  </View>;
}

const styles = themed((palette) => ({
  content: { paddingHorizontal: spacing.lg, paddingVertical: spacing.lg, gap: spacing.xs },
  offscreen: { position: 'absolute', top: 0, left: -10000 },
  preview: { alignSelf: 'center', borderRadius: radius.lg, overflow: 'hidden' },
  options: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm, marginVertical: spacing.md },
  option: { minHeight: 44, borderRadius: radius.pill, paddingHorizontal: spacing.md, justifyContent: 'center', backgroundColor: palette.surface },
  optionText: { color: palette.text, fontSize: fontSize.sm, fontWeight: '600' },
  hint: { color: palette.textSecondary, textAlign: 'center', fontSize: fontSize.sm, marginVertical: spacing.sm },
  line: { minHeight: 48, padding: spacing.md, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  lineText: { flex: 1, color: palette.text, fontSize: fontSize.md },
  footer: { paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  share: { minHeight: 48, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  shareText: { color: palette.onAccent, fontSize: fontSize.md, fontWeight: '700' },
  working: { opacity: 0.65 },
}));
