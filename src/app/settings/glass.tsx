import { SettingAnchor } from '@/components/SettingAnchor';
import { DockScrollView } from '@/components/DockScrollView';
import { ColorPickerDialog } from '@/components/ColorPickerDialog';
import { GlassTuningPreview } from '@/components/GlassTuningPreview';
import { GlassPressable as Pressable, GlassSlider as Slider, GlassSwitch as Switch } from '@/components/glass';
import Icon from '@/components/Icon';
import { SettingsGroup, SettingsIntro, SettingsPage, SettingsPanel, settingsStyles } from '@/components/SettingsUI';
import { useT, type TFunction } from '@/i18n';
import {
  exportGlassTuning, getGlassDefaults, resolveGlassProfile, useGlassTuning,
  type GlassAppearanceMode, type GlassProfile, type GlassTarget,
} from '@/store/glassTuning';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { radius, spacing, themed, useTheme, useThemeMode } from '@/theme';
import { useState } from 'react';
import { Share, Text, View } from 'react-native';
import { isLiquidGlassAvailable } from '../../../modules/liquid-glass';

const TARGETS: { value: GlassTarget; label: string }[] = [
  { value: 'miniPlayer', label: 'Mini player' },
  { value: 'navigation', label: 'Navigation bar' },
  { value: 'controls', label: 'Other surfaces' },
];
const MODES: { value: GlassAppearanceMode; label: string }[] = [
  { value: 'amPlus', label: 'AM++ reference' },
  { value: 'kyantDefault', label: 'Open-source defaults' },
  { value: 'iphoneReference', label: 'iOS reference' },
];

type NumericParameter = 'blur' | 'refraction' | 'refractionHeight' | 'highlightWidth' | 'highlightOpacity' | 'tintOpacity';
const PARAMETERS: { key: NumericParameter; label: string; description: string; max: number; step: number; percent?: boolean }[] = [
  { key: 'blur', label: 'Background blur', description: 'Lower values keep the background clear.', max: 24, step: 0.5 },
  { key: 'refraction', label: 'Refraction strength', description: 'Higher values bend the background more.', max: 48, step: 1 },
  { key: 'refractionHeight', label: 'Lens edge depth', description: 'Controls how far the lens effect extends from the edge.', max: 48, step: 1 },
  { key: 'highlightWidth', label: 'Highlight width', description: 'Thickness of the light along the glass edge.', max: 3, step: 0.1 },
  { key: 'highlightOpacity', label: 'Highlight intensity', description: 'Brightness of the reflected edge light.', max: 1, step: 0.01, percent: true },
  { key: 'tintOpacity', label: 'Tint opacity', description: 'Lower values show more of the background.', max: 1, step: 0.01, percent: true },
];

const TINTS = [
  { color: null, label: 'Automatic tint' },
  { color: '#FFFFFF', label: 'White' },
  { color: '#000000', label: 'Black' },
  { color: '#77B6FF', label: 'Blue' },
  { color: '#DFA7FF', label: 'Purple' },
  { color: '#F7B6C9', label: 'Pink' },
];

function contrastingInk(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  const brightness = 0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return brightness > 140 ? '#121620' : '#FFFFFF';
}

function ParameterSlider({ parameter, value, onChange, disabled, t }: {
  parameter: (typeof PARAMETERS)[number]; value: number; onChange: (value: number) => void; disabled: boolean; t: TFunction;
}) {
  const colors = useTheme();
  const display = parameter.percent ? `${Math.round(value * 100)}%` : `${Number(value.toFixed(2))} dp`;
  return (
    <SettingAnchor label={t(parameter.label)}>
    <View style={styles.parameter}>
      <View style={styles.parameterHeader}>
        <Text style={styles.parameterLabel}>{t(parameter.label)}</Text>
        <Text style={styles.parameterValue}>{display}</Text>
      </View>
      <Text style={styles.description}>{t(parameter.description)}</Text>
      <Slider
        style={styles.slider}
        value={value}
        minimumValue={0}
        maximumValue={parameter.max}
        step={parameter.step}
        disabled={disabled}
        minimumTrackTintColor={colors.accent}
        maximumTrackTintColor={colors.textMuted}
        thumbTintColor={colors.accent}
        accessibilityLabel={`${t(parameter.label)}, ${display}`}
        onValueChange={(next) => onChange(Number(next.toFixed(2)))}
      />
      <View style={styles.rangeRow}>
        <Text style={styles.rangeLabel}>0</Text>
        <Text style={styles.rangeLabel}>{parameter.percent ? '100%' : parameter.max}</Text>
      </View>
    </View>
    </SettingAnchor>
  );
}

export default function GlassTuningSettings() {
  const t = useT();
  const colors = useTheme();
  const dark = useThemeMode() === 'dark';
  const [target, setTarget] = useState<GlassTarget>('miniPlayer');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const overrides = useGlassTuning((state) => state.mode === 'amPlus' ? state.amPlusOverrides : state.overrides);
  const mode = useGlassTuning((state) => state.mode);
  const setMode = useGlassTuning((state) => state.setMode);
  const hydrated = useGlassTuning((state) => state.hydrated);
  const update = useGlassTuning((state) => state.update);
  const applyToAll = useGlassTuning((state) => state.applyToAll);
  const save = useGlassTuning((state) => state.save);
  const reset = useGlassTuning((state) => state.reset);
  const resetAmPlusDefaults = useGlassTuning((state) => state.resetAmPlusDefaults);
  const blurMiniPlayer = useSettings((state) => state.blurMiniPlayer);
  const blurBars = useSettings((state) => state.blurBars);
  const setBlurMiniPlayer = useSettings((state) => state.setBlurMiniPlayer);
  const setBlurBars = useSettings((state) => state.setBlurBars);
  const showToast = useToast((state) => state.show);
  const profile = resolveGlassProfile(target, dark, overrides[target], mode);
  const allowsTint = target !== 'miniPlayer' || mode === 'amPlus';
  const parameters = allowsTint ? PARAMETERS : PARAMETERS.filter((parameter) => parameter.key !== 'tintOpacity');
  const editingDisabled = !hydrated || saving || (mode !== 'custom' && mode !== 'amPlus');
  const automaticTint = mode === 'amPlus' ? overrides[target].tintColor == null : !profile.tintColor;
  const enabled = target === 'miniPlayer' ? blurMiniPlayer : target === 'navigation' ? blurBars : true;

  async function saveParameters() {
    setSaving(true);
    try {
      await save();
      showToast(t('Glass parameters saved'));
    } catch {
      showToast(t('Could not save glass parameters.'));
    } finally {
      setSaving(false);
    }
  }

  async function exportParameters() {
    try {
      await Share.share({ title: t('Glass parameters'), message: exportGlassTuning() });
    } catch {
      showToast(t('Could not export glass parameters.'));
    }
  }

  async function restoreAmPlusDefaults() {
    setSaving(true);
    setPickerOpen(false);
    try {
      resetAmPlusDefaults();
      await save();
      showToast(t('AM++ defaults restored and saved'));
    } catch {
      showToast(t('Defaults restored, but could not save them.'));
    } finally {
      setSaving(false);
    }
  }

  function resetParameters() {
    reset(target);
    showToast(t('Defaults restored. Save to keep them.'));
  }

  function preset(kind: 'clear' | 'strong' | 'soft') {
    const defaults = getGlassDefaults(target, dark, mode);
    const profiles: Record<typeof kind, GlassProfile> = {
      clear: { ...defaults, blur: 1.5, refraction: 14, refractionHeight: 14, highlightWidth: 0.8, highlightOpacity: 0.7, tintOpacity: 0.1, tintColor: null, depthEffect: true, chromaticAberration: false },
      strong: { ...defaults, blur: 2, refraction: 32, refractionHeight: 28, highlightWidth: 1.2, highlightOpacity: 0.8, tintOpacity: 0.12, tintColor: null, depthEffect: true, chromaticAberration: true },
      soft: { ...defaults, blur: 12, refraction: 12, refractionHeight: 12, highlightWidth: 0.5, highlightOpacity: 0.45, tintOpacity: 0.3, tintColor: null, depthEffect: true, chromaticAberration: false },
    };
    update(target, profiles[kind]);
  }

  return (
    <SettingsPage title={t('Glass tuning')}>
      <SettingsPanel style={[styles.targets, styles.modes]}>
        {MODES.map((item) => (
          <Pressable key={item.value} disabled={!hydrated || saving}
            onPress={() => { setMode(item.value); setPickerOpen(false); }}
            accessibilityRole="button" accessibilityState={{ selected: mode === item.value }}
            style={[styles.targetButton, mode === item.value && styles.targetActive, !hydrated && styles.disabled]}>
            <Text style={[styles.targetLabel, mode === item.value && styles.targetLabelActive]}>{t(item.label)}</Text>
          </Pressable>
        ))}
      </SettingsPanel>
      <SettingsPanel style={styles.targets}>
        {TARGETS.map((item) => (
          <Pressable
            key={item.value}
            onPress={() => setTarget(item.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: target === item.value }}
            style={[styles.targetButton, target === item.value && styles.targetActive]}
          >
            <Text style={[styles.targetLabel, target === item.value && styles.targetLabelActive]}>{t(item.label)}</Text>
          </Pressable>
        ))}
      </SettingsPanel>
      <GlassTuningPreview target={target} />
      <View style={styles.actions}>
        <Pressable
          onPress={saveParameters}
          disabled={!hydrated || saving}
          accessibilityRole="button"
          style={[styles.actionButton, styles.primaryAction, (!hydrated || saving) && styles.disabled]}
        >
          <Icon name="checkmark" size={18} color={dark ? '#080B12' : '#FFFFFF'} />
          <Text style={[styles.primaryActionLabel, { color: dark ? '#080B12' : '#FFFFFF' }]}>{t(saving ? 'Saving…' : 'Save parameters')}</Text>
        </Pressable>
        <Pressable onPress={exportParameters} disabled={!hydrated} accessibilityRole="button" style={[styles.actionButton, styles.secondaryAction]}>
          <Icon name="share-outline" size={18} color={colors.text} />
          <Text style={styles.actionLabel}>{t('Export parameters')}</Text>
        </Pressable>
      </View>
      {mode === 'amPlus' ? <View style={[styles.actions, { paddingTop: 0 }]}>
        <Pressable onPress={() => void restoreAmPlusDefaults()} disabled={!hydrated || saving}
          accessibilityRole="button" accessibilityLabel={t('Restore AM++ defaults')}
          style={[styles.actionButton, styles.secondaryAction, (!hydrated || saving) && styles.disabled]}>
          <Icon name="refresh-outline" size={18} color={colors.text} />
          <Text style={styles.actionLabel}>{t('Restore AM++ defaults')}</Text>
        </Pressable>
      </View> : null}
      <DockScrollView style={styles.scroll} contentContainerStyle={settingsStyles.content}>
        <SettingsIntro description={t('Changes apply live. Save to keep them after restarting. Export your finished settings and send them to me.')} />
        {mode === 'kyantDefault' ? <Text style={styles.notice}>{t('Uses AndroidLiquidGlass’s original button, bottom tabs, and dialog materials. Your saved custom parameters are kept.')}</Text> : null}
        {mode === 'amPlus' ? <Text style={styles.notice}>{t('AM++ keeps its dock layout and motion while you tune its glass. Save changes separately, or restore and save all AM++ defaults with one tap. Your Custom parameters stay unchanged.')}</Text> : null}
        {mode === 'iphoneReference' ? <Text style={styles.notice}>{t('iOS reference approximates the observed appearance. Your saved parameters are kept.')}</Text> : null}
        {!isLiquidGlassAvailable ? <Text style={styles.notice}>{t('Native liquid glass is unavailable on this device. This preview uses a solid fallback.')}</Text> : null}
        {!enabled ? (
          <SettingsPanel style={styles.noticeBox}>
            <Text style={styles.notice}>{t('Enable glass for this control to see your changes.')}</Text>
            <Pressable
              onPress={() => target === 'miniPlayer' ? setBlurMiniPlayer(true) : setBlurBars(true)}
              accessibilityRole="button"
              style={styles.smallButton}
            ><Text style={styles.linkLabel}>{t('Enable glass')}</Text></Pressable>
          </SettingsPanel>
        ) : null}
        {target === 'controls' && mode !== 'kyantDefault' ? <Text style={styles.description}>{t('These parameters apply to panels, dialogs, and fields. Buttons use their original styles.')}</Text> : null}
        <SettingsGroup title={t('Starting styles')}>
          <View style={styles.presets}>
            {([{ kind: 'clear', label: 'Clear glass' }, { kind: 'strong', label: 'Strong lens' }, { kind: 'soft', label: 'Soft glass' }] as const).map((item) => (
              <Pressable key={item.kind} onPress={() => preset(item.kind)} disabled={editingDisabled} accessibilityRole="button"
                style={[styles.presetButton, editingDisabled && styles.disabled]}>
                <Text style={[styles.actionLabel, styles.optionLabel]}>{t(item.label)}</Text>
              </Pressable>
            ))}
          </View>
        </SettingsGroup>
        <SettingsGroup title={t('Lens and light')}>
          {parameters.map((parameter) => (
            <ParameterSlider key={parameter.key} parameter={parameter} value={profile[parameter.key]} disabled={editingDisabled} t={t} onChange={(value) => update(target, { [parameter.key]: value })} />
          ))}
        </SettingsGroup>
        {allowsTint ? (
          <SettingsGroup title={t('Glass tint')} description={t('Choose a color; tint opacity controls how much it covers the background.')}>
            <View style={styles.tintOptions}>
              <View style={styles.swatches}>
                {TINTS.map((swatch) => {
                  const selected = swatch.color === null ? automaticTint : !automaticTint && profile.tintColor?.toUpperCase() === swatch.color;
                  return (
                    <Pressable
                      buttonMaterial={false}
                      key={swatch.label}
                      onPress={() => update(target, { tintColor: swatch.color })}
                      disabled={editingDisabled}
                      accessibilityRole="button"
                      accessibilityLabel={t(swatch.label)}
                      accessibilityState={{ selected }}
                      style={[styles.swatch, { backgroundColor: swatch.color ?? colors.surfaceHighlight }, selected && styles.swatchSelected, editingDisabled && styles.disabled]}
                    >
                      {swatch.color === null ? <Text style={[styles.autoLabel, { color: colors.text }]}>{t('Auto::glass')}</Text> : null}
                      {selected ? <Icon name="checkmark" size={22} color={swatch.color === '#000000' ? '#FFFFFF' : swatch.color ? '#121620' : colors.text} /> : null}
                    </Pressable>
                  );
                })}
                <Pressable buttonMaterial={false} disabled={editingDisabled} onPress={() => setPickerOpen(true)} accessibilityRole="button" accessibilityLabel={t('Custom color')} style={[styles.swatch, styles.customSwatch, profile.tintColor && !TINTS.some((tint) => tint.color === profile.tintColor?.toUpperCase()) ? { backgroundColor: profile.tintColor } : null, editingDisabled && styles.disabled]}>
                  <Icon name="color-palette-outline" size={22} color={profile.tintColor && !TINTS.some((tint) => tint.color === profile.tintColor?.toUpperCase()) ? contrastingInk(profile.tintColor) : colors.text} />
                </Pressable>
              </View>
              <Text style={styles.tintValue}>{automaticTint ? t('Automatic tint follows each control’s original color.') : profile.tintColor}</Text>
            </View>
          </SettingsGroup>
        ) : null}
        <SettingsGroup>
          <View style={[settingsStyles.row, settingsStyles.groupedRow]}>
            <View style={settingsStyles.rowLabelBox}>
              <Text style={settingsStyles.rowLabel}>{t('Depth effect')}</Text>
              <Text style={settingsStyles.rowDescription}>{t('Adds a rounded three-dimensional lens shape.')}</Text>
            </View>
            <Switch value={profile.depthEffect} disabled={editingDisabled} onValueChange={(value) => update(target, { depthEffect: value })} trackColor={{ true: colors.accent }} accessibilityLabel={t('Depth effect')} />
          </View>
          <View style={[settingsStyles.row, settingsStyles.groupedRow]}>
            <View style={settingsStyles.rowLabelBox}>
              <Text style={settingsStyles.rowLabel}>{t('Color dispersion')}</Text>
              <Text style={settingsStyles.rowDescription}>{t('Adds subtle colored edges to refracted details.')}</Text>
            </View>
            <Switch value={profile.chromaticAberration} disabled={editingDisabled} onValueChange={(value) => update(target, { chromaticAberration: value })} trackColor={{ true: colors.accent }} accessibilityLabel={t('Color dispersion')} />
          </View>
        </SettingsGroup>
        <View style={styles.management}>
          <Pressable
            onPress={() => {
              applyToAll(target, dark);
              showToast(t('Applied to all glass controls'));
            }}
            disabled={editingDisabled}
            accessibilityRole="button"
            style={[styles.smallButton, editingDisabled && styles.disabled]}
          ><Text style={styles.linkLabel}>{t('Apply to all controls')}</Text></Pressable>
          <Pressable onPress={resetParameters} disabled={editingDisabled || saving} accessibilityRole="button" style={[styles.smallButton, (editingDisabled || saving) && styles.disabled]}><Text style={styles.linkLabel}>{t('Reset this control')}</Text></Pressable>
        </View>
        <Text style={settingsStyles.sectionTitle}>{t('Current parameters')}</Text>
        <Text style={styles.description}>{t('You can copy or screenshot these values. Export includes all three control styles.')}</Text>
        {mode === 'iphoneReference' ? <Text style={styles.description}>{t('Export keeps your three custom styles; the reference style does not overwrite them.')}</Text> : null}
        {mode === 'kyantDefault' ? <Text style={styles.description}>{t('Export keeps your three custom styles; the default materials do not overwrite them.')}</Text> : null}
        {mode === 'amPlus' ? <Text style={styles.description}>{t('Export includes the active AM++ parameters for all three surfaces, separately from Custom parameters.')}</Text> : null}
        <SettingsPanel style={styles.summaryPanel}>
          <Text selectable style={styles.summary}>{[
            `${t(MODES.find((item) => item.value === mode)?.label ?? 'Custom parameters')} · ${t(TARGETS.find((item) => item.value === target)!.label)}`,
            ...parameters.map((parameter) => `${t(parameter.label)}: ${parameter.percent
              ? `${Math.round(profile[parameter.key] * 100)}%`
              : `${Number(profile[parameter.key].toFixed(2))} dp`}`),
            `${t('Glass tint')}: ${profile.tintOpacity === 0 ? t('Off') : automaticTint ? t('Automatic tint') : profile.tintColor}`,
            `${t('Depth effect')}: ${t(profile.depthEffect ? 'On' : 'Off')}`,
            `${t('Color dispersion')}: ${t(profile.chromaticAberration ? 'On' : 'Off')}`,
          ].join('\n')}</Text>
        </SettingsPanel>
      </DockScrollView>
      {allowsTint && pickerOpen && !editingDisabled ? <ColorPickerDialog initialColor={profile.tintColor ?? (dark ? '#FFFFFF' : '#000000')} onCancel={() => setPickerOpen(false)} onSave={(color) => { update(target, { tintColor: color }); setPickerOpen(false); }} /> : null}
    </SettingsPage>
  );
}

const styles = themed((colors) => ({
  targets: { flexDirection: 'row', marginHorizontal: spacing.lg, padding: spacing.xs, gap: spacing.xs },
  modes: { marginBottom: 8 },
  targetButton: { flex: 1, minHeight: 36, borderRadius: radius.md, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.xs },
  targetActive: { backgroundColor: colors.surfaceHighlight },
  targetLabel: { fontSize: 12, fontWeight: '600', color: colors.textSecondary, textAlign: 'center' },
  targetLabelActive: { color: colors.text, fontWeight: '700' },
  actions: { flexDirection: 'row', marginHorizontal: spacing.lg, gap: spacing.sm, paddingVertical: spacing.xs },
  actionButton: { flex: 1, minHeight: 44, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.sm },
  primaryAction: { backgroundColor: colors.accent },
  primaryActionLabel: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  secondaryAction: { backgroundColor: colors.surfaceHighlight },
  actionLabel: { fontSize: 13, fontWeight: '500', color: colors.text, flexShrink: 1 },
  optionLabel: { textAlign: 'center' },
  disabled: { opacity: 0.5 },
  scroll: { flex: 1 },
  noticeBox: { padding: spacing.lg },
  notice: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: 4 },
  presets: { flexDirection: 'row', gap: spacing.xs, padding: spacing.xs },
  presetButton: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, paddingHorizontal: spacing.xs },
  parameter: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  parameterHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 3 },
  parameterLabel: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  parameterValue: { color: colors.textSecondary, fontSize: 13, fontVariant: ['tabular-nums'] },
  description: { color: colors.textSecondary, fontSize: 12, lineHeight: 18 },
  slider: { height: 38, marginHorizontal: -4 },
  rangeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4 },
  rangeLabel: { fontSize: 11, color: colors.textSecondary },
  tintOptions: { gap: spacing.sm, padding: spacing.lg },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatch: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.textMuted },
  swatchSelected: { borderWidth: 3, borderColor: colors.accent },
  autoLabel: { fontSize: 10 },
  customSwatch: { backgroundColor: colors.surfaceHighlight },
  tintValue: { color: colors.textSecondary, fontSize: 12 },
  management: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginTop: 12 },
  smallButton: { paddingVertical: 10, paddingHorizontal: 3 },
  linkLabel: { color: colors.accent, fontSize: 13, fontWeight: '500' },
  summaryPanel: { padding: spacing.lg },
  summary: { color: colors.text, fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
}));
