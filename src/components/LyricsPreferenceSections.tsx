import { Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Dialog } from '@/components/Dialog';
import { LyricsCardPreview } from '@/components/PlayerSettingsPreviews';
import { LyricColorSettings } from '@/components/LyricColorSettings';
import { SelectList, SettingRow, SettingsGroup, SliderRow, SwitchList } from '@/components/SettingsUI';
import { useLyricLanguageSettings } from '@/hooks/useLyricLanguageSettings';
import { useT } from '@/i18n';
import { type CardBackground, type LyricsAlign, type LyricsWeight, type LyricsSource, type ScreenBackground,
  type LyricsWordMotion, type LyricFilePriority, LYRICS_SIZE_MIN, LYRICS_SIZE_MAX, LYRICS_SIZE_DEFAULT,
  LYRICS_SPACING_MIN, LYRICS_SPACING_MAX, useSettings } from '@/store/settings';
import { useTheme } from '@/theme';

function LanguageSection() {
  const t = useT(), router = useRouter(), colors = useTheme();
  const info = useLyricLanguageSettings();
  const readingOnly = useSettings(s => s.lyricAppearance.readingOnly), update = useSettings(s => s.setLyricAppearance);
  const setAuto = useSettings(s => s.setAutoLyricTranslation);
  const setFrom = useSettings(s => s.setLyricTranslationFrom);
  const setTo = useSettings(s => s.setLyricTranslationTo);
  return <>
    <SettingsGroup title={t('Translation')} help={t('Show translations already in your lyrics. Offline translation fills untranslated songs using installed models and never overwrites a saved translation.')}>
      <SwitchList options={[
        { label: t('Show lyric translations'), value: info.translation, disabled: !info.ready, onChange: value => { void info.save(value, info.reading); } },
        ...(info.translation && info.supported ? [{
          label: t('Translate missing lyrics offline'), value: info.auto, onChange: setAuto,
          help: t('Uses the selected language pair while lyrics are open. Download the required models first. No lyrics are uploaded.'),
        }] : []),
      ]} />
      {info.translation && info.auto && info.supported && <>
        <SelectList<string> label={t('Source language')} options={info.languages} value={info.from} onChange={setFrom} />
        <SelectList<string> label={t('Target language')} options={info.languages} value={info.to} onChange={setTo} />
      </>}
      {info.supported && <SettingRow icon="language-outline" label={t('Offline lyric translation')}
        right={info.auto && info.translation ? info.from === info.to ? t('Same language') : info.available ? t('Ready') : t('Download models') : undefined}
        chevron onPress={() => router.push('/lyric-translate')} />}
      {info.count !== undefined && info.count > 0 && <SettingRow label={t('Clear translation cache')} destructive right={String(info.count)} onPress={() => info.setConfirm(true)} />}
    </SettingsGroup>
    <SettingsGroup title={t('Romanization')} help={t('Shows pronunciation supplied by the lyrics, including timed readings. It can be shown together with translations.')}>
      <SwitchList options={[{ label: t('Show romanization'), value: info.reading, disabled: !info.ready, onChange: value => { void info.save(info.translation, value); } }]} />
      {info.reading && <SwitchList options={[{ label: t('Use romanization in place of original'), value: readingOnly,
        help: t('Lines without pronunciation keep their original text.'), onChange: value => update({ readingOnly: value }) }]} />}
    </SettingsGroup>
    <Dialog visible={info.confirm} messageColor={colors.text} title={t('Clear translation cache')} destructive confirmLabel={t('Clear')}
      message={t('Only generated translations for this library will be removed. Saved lyric edits and language models are kept.')}
      onCancel={() => info.setConfirm(false)} onConfirm={() => { void info.clear(); }} />
  </>;
}

export function LyricsPreferenceSections({ tools = true }: { tools?: boolean }) {
  useTheme();
  const t = useT(), router = useRouter();
  const prefs = useSettings(s => s.lyricAppearance), update = useSettings(s => s.setLyricAppearance);
  const size = useSettings(s => s.lyricsSize), setSize = useSettings(s => s.setLyricsSize);
  const spacing = useSettings(s => s.lyricsSpacing), setSpacing = useSettings(s => s.setLyricsSpacing);
  const bounce = useSettings(s => s.lyricsWordMotion), setBounce = useSettings(s => s.setLyricsWordMotion);
  const weight = useSettings(s => s.lyricsWeight), setWeight = useSettings(s => s.setLyricsWeight);
  const align = useSettings(s => s.lyricsAlign), setAlign = useSettings(s => s.setLyricsAlign);
  const blur = useSettings(s => s.blurInactiveLyrics), setBlur = useSettings(s => s.setBlurInactiveLyrics);
  const background = useSettings(s => s.lyricsBackground), setBackground = useSettings(s => s.setLyricsBackground);
  const card = useSettings(s => s.lyricsCardBackground), setCard = useSettings(s => s.setLyricsCardBackground);
  const showCard = useSettings(s => s.showLyricsCard), setShowCard = useSettings(s => s.setShowLyricsCard);
  const source = useSettings(s => s.lyricsSource), setSource = useSettings(s => s.setLyricsSource);
  const filePriority = useSettings(s => s.lyricFilePriority), setFilePriority = useSettings(s => s.setLyricFilePriority);
  const check = useSettings(s => s.checkLyricTiming), setCheck = useSettings(s => s.setCheckLyricTiming);
  const explore = useSettings(s => s.exploreWordLyrics), setExplore = useSettings(s => s.setExploreWordLyrics);
  const scale = Math.round(size / LYRICS_SIZE_DEFAULT * 100);
  return <>
    {tools && <>
      <SettingsGroup title={t('Lyric lookup')} help={t('Where to get lyrics from. Online search uses LRCLIB (sends the artist and title).')}>
        <SelectList<LyricsSource> label={t('Lyrics source')} options={[
          { value: 'local', label: t('Prefer local lyrics') }, { value: 'online', label: t('Prefer online search') },
          { value: 'off', label: t('Disable online search') },
        ]} value={source} onChange={setSource} />
        <SelectList<LyricFilePriority> label={t('Local lyric priority')} value={filePriority} onChange={setFilePriority} options={[
          { value: 'auto', label: t('TTML first') }, { value: 'timing', label: t('Word timing first') },
          { value: 'lrc', label: t('LRC first') }, { value: 'embedded', label: t('Embedded first') },
        ]} />
        <SwitchList options={[
          {label:t('Look for word-synced lyrics'), value:explore && source !== 'off', disabled:source === 'off', onChange:setExplore,
            help:t('Search AMLL by title and artist while playing a song without word timing. Manual choices, edits and offline mode take priority.')},
          {label:t('Check lyrics against song duration'),value:check,onChange:setCheck,
            help:t('Warn if the original timestamps extend far beyond the end of the song. No changes are made automatically.')},
        ]} />
        <SettingRow icon="albums-outline" label={t('Lyric sources')} chevron onPress={() => router.push('/settings/lyric-sources')} />
      </SettingsGroup>
      <LanguageSection />
    </>}
    <LyricColorSettings />
    <SettingsGroup title={t('Lyric typography')}>
      <SelectList<LyricsAlign> label={t('Lyrics alignment')} value={align} onChange={setAlign}
        options={[{value:'left',label:t('Left')},{value:'center',label:t('Centered')},{value:'right',label:t('Right')}]} />
      <SettingRow icon="text-outline" label={t('Lyric fonts')} chevron onPress={() => router.push('/settings/lyric-fonts')} />
      <SelectList<LyricsWeight> label={t('Lyrics weight')} options={[
        {value:'300',label:t('Light font weight')},{value:'400',label:t('Regular font weight')},
        {value:'500',label:t('Medium font weight')},{value:'600',label:t('Semi-bold font weight')},{value:'700',label:t('Bold font weight')},
      ]} value={weight} onChange={setWeight} />
      <SliderRow label={t('Lyrics size')} value={size} min={LYRICS_SIZE_MIN} max={LYRICS_SIZE_MAX} step={1.4}
        formatValue={v => Math.round(v / LYRICS_SIZE_DEFAULT * 100) + '%'} onChange={setSize} />
      <SwitchList options={[{label:t('Match translation size to original'),value: !prefs.translationScale,
        onChange: v => update({translationScale: v ? 0 : scale})}]} />
      {!!prefs.translationScale && <SliderRow label={t('Translation size')} value={prefs.translationScale} min={70} max={180} step={5}
        formatValue={v => Math.round(v) + '%'} onChange={translationScale => update({translationScale})} />}
      <SliderRow label={t('Lyrics line spacing')} value={spacing} min={LYRICS_SPACING_MIN} max={LYRICS_SPACING_MAX}
        formatValue={v => v === 0 ? t('Default') : (v > 0 ? '+' : '') + v} onChange={setSpacing} />
    </SettingsGroup>
    <SettingsGroup title={t('Lyric motion')}>
      <SwitchList options={[
        ...(Platform.OS === 'android' ? [{label:t('Blur inactive lyrics'),value:blur,onChange:setBlur,
          help:t('Slightly blur synchronized lyrics other than the current line to emphasize what is playing.')}] : []),
        {label:t('Syllable glow'),value:prefs.glow,onChange:glow => update({glow})},
        {label:t('Syllable wave'),value:prefs.wave,onChange:wave => update({wave})},
      ]} />
      {prefs.wave && <SelectList label={t('Wave feel')} value={prefs.waveFeel} onChange={waveFeel => update({waveFeel})}
        options={[{value:'slow',label:t('Gentle')},{value:'normal',label:t('Lively')},{value:'fast',label:t('Fast')}]} />}
      <SelectList<LyricsWordMotion> label={t('Lyric word bounce')} options={[
        {value:'default',label:t('Default')},{value:'gentle',label:t('Gentle')},{value:'off',label:t('Off')},
      ]} value={bounce} onChange={setBounce} />
      <SelectList label={t('Line transition')} value={prefs.motion} onChange={motion => update({motion})} options={[
        {value:'standard',label:t('Standard')},{value:'cascade',label:t('Cascade')},{value:'pulse',label:t('Pulse')},
      ]} />
      <SwitchList options={[
        {label:t('Simulate word timing'),value:prefs.simulate,onChange:simulate => update({simulate}),
          help:t('Estimates word timing for line-synced songs. Original word timing and files are never changed.')},
        {label:t('Highlight spoken words'),value:prefs.spokenWords,onChange:spokenWords => update({spokenWords}),
          help:t('Highlight timed words in podcast and audiobook transcripts.')},
      ]} />
    </SettingsGroup>
    <SettingsGroup title={t('Lyrics controls')}>
      <SwitchList options={[
        {label:t('Tap lyrics to seek'),value:prefs.tapToSeek,onChange:tapToSeek => update({tapToSeek})},
        {label:t('Timeline while browsing'),value:prefs.timeline,onChange:timeline => update({timeline}),
          help:t('Drag the lyrics to show the time of the highlighted line. Tap its play button to jump there.')},
        {label:t('Show lyric source'),value:prefs.sourceBadge,onChange:sourceBadge => update({sourceBadge})},
        {label:t('Interlude dots'),value:prefs.interlude,onChange:interlude => update({interlude})},
        ...(prefs.interlude ? [{label:t('Include short interludes'),value:prefs.alwaysInterlude,onChange:(alwaysInterlude:boolean) => update({alwaysInterlude})}] : []),
      ]} />
    </SettingsGroup>
    <SettingsGroup title={t('Background')}>
      <SelectList<ScreenBackground> label={t('Lyrics background')} options={[
        {value:'none',label:t('Plain')},{value:'color',label:t('Cover color')},{value:'cover',label:t('Blurred cover')},
      ]} value={background} onChange={setBackground} />
      <SwitchList options={[{label:t('Show lyrics card'),value:showCard,onChange:setShowCard}]} />
      {showCard && <LyricsCardPreview />}
      <SelectList<CardBackground> label={t('Lyrics card background')} value={card} onChange={setCard}
        options={[{value:'none',label:t('Plain')},{value:'color',label:t('Cover color')}]} />
    </SettingsGroup>
    {tools && <SettingsGroup title={t('Audio tools')}>
      <SettingRow icon="create-outline" label={t('Lyrics tools')} description={t('Timing, translation and lyric editing for the selected song.')}
        chevron onPress={() => router.push('/settings/lyrics-tools')} />
      <SettingRow icon="pulse-outline" label={t('Align lyric words')} chevron onPress={() => router.push('/lyric-align')} />
    </SettingsGroup>}
  </>;
}
