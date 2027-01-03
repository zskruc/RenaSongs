import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const native = new URL('modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/', root);
const host = readFileSync(new URL('MenuMorphView.kt', native), 'utf8');
const material = readFileSync(new URL('LiquidGlassView.kt', native), 'utf8');
const windowBackdrop = readFileSync(new URL('WindowBackdrop.kt', native), 'utf8');
// Separate foreground/light passes legitimately translate their own local
// coordinates. The backdrop child itself must never inherit those matrices.
const draw = host.slice(host.indexOf('internal fun drawWindowFrame('), host.indexOf('drawSourceFill(canvas, liveFrame.contentProgress, rasterClip)'));
assert.ok(draw.includes('drawChild(canvas, material, drawingTime)'), 'Draw the existing material at its native physical origin');
assert.doesNotMatch(draw, /canvas\.(?:scale|concat|setMatrix|translate)\s*\(/,
  'A Canvas matrix on the material would move/scale its already captured page texture');
for (const renderer of ['drawCapturedBackdrop', 'drawRecordedBackdrop']) {
  const call = new RegExp(`${renderer}\\((?:composeCanvas\\.nativeCanvas|canvas),[\\s\\S]{0,180}?opticalMaterialOffsetX,[\\s\\S]{0,80}?opticalMaterialOffsetY`);
  assert.match(material, call, `${renderer} must include the native viewport and child placement offsets`);
}
assert.ok(host.includes('reserveMaterialEnvelope()') && host.includes('updateMenuMorph('),
  'Reserve once and move only the native material child inside that capacity');
const menuProgram = windowBackdrop.slice(windowBackdrop.indexOf('private fun captureNativeMenu('),
  windowBackdrop.indexOf('internal fun drawMenuScrim('));
assert.ok(menuProgram.includes('underlay.draw(recording)') && !menuProgram.includes('recording.drawRect(captureRect, menuScrimPaint)'),
  'Native menu producer must record only Activity pixels; its current scrim belongs at consumption, not in the cached underlay');
assert.ok(material.includes('captured.menuUnderlay?.let {') &&
  material.includes('snapshot?.drawMenuScrim(canvas, it.geometry, originX, originY)') &&
  material.includes('snapshot?.drawMenuScrim(canvas, recorded.geometry, originX, originY)'),
  'Both immutable-image and direct-node source paths must apply the same live literal scrim before material optics');
assert.doesNotMatch(menuProgram, /(?:root|scrim)\.draw\s*\(|withoutGlass\s*\(|syncAndDraw\s*\(/,
  'A menu must not replay its own Modal tree or wait for an offscreen GPU capture');
assert.match(windowBackdrop, /surfaces\.any\s*\{\s*nativeMenuOwner\(it\) == null \|\| it\.progressiveBlur\s*\}/,
  'The direct program must remain gated to native menu hosts');
assert.match(material, /shadow = if \(officialMaterial && menuMaterialCapacity == IntSize\.Zero\)/,
  'Only the already-clipped native menu may skip its invisible shadow; normal materials must retain their shadow');
assert.ok(material.includes('val restingGlassShape = if (amPlusMaterial)') &&
  material.includes('val glassShape: () -> Shape = { menuFieldShape ?: menuMorphShape ?: restingGlassShape }') &&
  material.includes('shape = glassShape,') &&
  material.includes('menuMorphShape = RoundedCornerShape((radius / resources.displayMetrics.density).dp)'),
  'The physical spring radius must be read by the actual drawing provider, without eager root-composition state reads');
const backdropModifier = readFileSync(new URL('modules/liquid-glass/android/vendor/backdrop-1.0.0/src/main/java/com/kyant/backdrop/DrawBackdropModifier.kt', root), 'utf8');
const shapeProvider = readFileSync(new URL('modules/liquid-glass/android/vendor/backdrop-1.0.0/src/main/java/com/kyant/backdrop/ShapeProvider.kt', root), 'utf8');
const highlightModifier = readFileSync(new URL('modules/liquid-glass/android/vendor/backdrop-1.0.0/src/main/java/com/kyant/backdrop/highlight/HighlightModifier.kt', root), 'utf8');
const layerBlock = backdropModifier.slice(backdropModifier.indexOf('private val layoutLayerBlock:'), backdropModifier.indexOf('private var layoutCoordinates:'));
assert.ok(layerBlock.includes('shape = shapeProvider.innerShape') && !layerBlock.includes('shape = shapeProvider.shape'),
  'The actual graphics-layer observer must read the current immutable Shape; a stable wrapper could cache a stale clip');
assert.ok(backdropModifier.includes('override val shape: Shape get() = shapeProvider.innerShape') &&
  shapeProvider.includes('val innerShape\n        get() = shapeBlock()'),
  'Lens effects and placement clipping must dereference the same current shape provider');
assert.ok(material.includes('val decorationShape = ShapeProvider(glassShape)') &&
  material.includes('decorationShape.shape) else Modifier)') &&
  material.includes('HighlightElement(decorationShape, materialHighlight)'),
  'The existing border and decoration highlight must retain the same deferred radius instead of freezing or removing their outline');
const shapedBackdrop = backdropModifier.slice(backdropModifier.indexOf('fun Modifier.drawBackdrop('), backdropModifier.indexOf('private data class DrawBackdropElement'));
assert.match(shapedBackdrop, /HighlightElement\(\s*shapeProvider = shapeProvider,/,
  'The regular material highlight must consume the exact provider used by clipping and lens effects');
assert.ok(highlightModifier.includes('shapeProvider.shape.createOutline(size, layoutDirection, density)') &&
  shapeProvider.includes('val shape = shapeBlock()') && shapeProvider.includes('if (_shape != shape)') &&
  shapeProvider.includes('_outline = null'),
  'Radius-only changes at a stationary size must invalidate the real cached outline for border/highlight too');
const materialComposition = material.slice(material.indexOf('private fun GlassMaterial(epoch:'));
assert.equal((materialComposition.match(/\bmenuMorphShape\b/g) ?? []).length, 1,
  'GlassMaterial may reference animated shape only in its deferred provider, not add another eager composition read');
assert.ok(/if \(!geometryChanged && !radiusChanged && !rasterChanged && !opacityChanged(?: && !menuPressDirty)?(?: && !menuFieldDirty)?\) return/.test(material),
  'A stationary integer box must still update its changing optical radius');
console.log('Stationary material source contract passed (no texture transform; image and RenderNode share physical origin).');

assert.ok(material.includes('val epoch = remember(menuRasterScale) { MenuMaterialRasterEpoch(menuRasterScale) }') &&
  material.includes('Density(physicalDensity.density * epoch.scale, physicalDensity.fontScale)') &&
  material.includes('CompositionLocalProvider(LocalDensity provides density) { GlassMaterial(epoch) }'),
  'One immutable composition epoch must own the material density and its source callback');
const nativeLayout = material.slice(material.indexOf('override fun onLayout('), material.indexOf('override open fun dispatchTouchEvent('));
assert.ok(nativeLayout.includes('composeView.scaleX = 1f') && nativeLayout.includes('composeView.scaleY = 1f') &&
  nativeLayout.includes('composeView.alpha = 1f') &&
  nativeLayout.includes('menuMaterial.captureRight, menuMaterial.captureBottom'),
  'The native Compose viewport must retain physical bounds and identity scale/alpha during a pending composition');
assert.doesNotMatch(nativeLayout, /menuRaster\.|menuRasterScale|epoch\./,
  'Native layout must not apply a new requested raster scale before composition commits');
const reserve = material.slice(material.indexOf('internal fun reserveMenuMorph('), material.indexOf('private fun commitDrawingViewport('));
const directViewport = material.slice(material.indexOf('private fun commitDrawingViewport('), material.indexOf('internal fun menuRasterDiagnostics('));
const update = material.slice(material.indexOf('internal fun updateMenuMorph('), material.indexOf('internal fun clearMenuMorph('));
const clear = material.slice(material.indexOf('internal fun clearMenuMorph('), material.indexOf('internal fun getSelectionBoundsOnScreen('));
assert.ok(reserve.includes('if (geometryChanged) commitDrawingViewport(menuMaterial.captureLeft, menuMaterial.captureTop,') &&
  reserve.includes('menuMaterial.captureWidth, menuMaterial.captureHeight)'),
  'Initial/changed capture geometry must bypass cached parent Yoga layout and directly place its physical viewport');
assert.ok(directViewport.includes('composeView.measure(') && directViewport.includes('composeView.layout(left, top,') &&
  directViewport.includes('composeView.scaleX = 1f') && directViewport.includes('composeView.scaleY = 1f') &&
  directViewport.includes('composeView.alpha = 1f'),
  'A capture viewport commit must update the actual child dimensions and nonzero/negative origin at identity transform');
assert.doesNotMatch(directViewport, /menuRaster\.|menuRasterScale|epoch\./,
  'The initial native viewport must remain independent of requested raster density');
assert.doesNotMatch(update, /commitDrawingViewport\s*\(|measureAndLayout\s*\(/,
  'Ordinary spring frames and resolution handoffs must not trigger platform viewport layout');
assert.ok(clear.includes('commitDrawingViewport(0, 0, width, height)'),
  'Clearing a menu must restore the ordinary physical card viewport without depending on a parent relayout');
const epochRendering = material.slice(material.indexOf('private fun GlassMaterial(epoch:'), material.lastIndexOf('\n}'));
const immutableExperimentFlagReads = epochRendering.match(/\bmenuRaster\.forceFullResolution\b/g) ?? [];
assert.equal(immutableExperimentFlagReads.length, 2,
  'The immutable experiment flag may only extend the two existing diagnostic pixel counters');
const epochRenderingWithoutDiagnosticFlag = epochRendering.replace(/\bmenuRaster\.forceFullResolution\b/g, 'false');
assert.doesNotMatch(epochRenderingWithoutDiagnosticFlag, /\bmenuRaster\.|\bmenuRasterScale\b/,
  'A retained draw/layout callback must never late-read the owner\'s requested scale');
const rasterLayout = material.slice(material.indexOf('private fun MenuRasterLayout('), material.indexOf('private fun DockMaterialCapacity('));
assert.ok(rasterLayout.includes('epoch.pixels(physicalWidth), epoch.pixels(physicalHeight)') &&
  rasterLayout.includes('scaleX = epoch.inverseScale') && rasterLayout.includes('scaleY = epoch.inverseScale') &&
  rasterLayout.includes('transformOrigin = TransformOrigin(0f, 0f)') &&
  rasterLayout.includes('alpha = if (optimizeMenuEarlyFrames && !menuHasGroupedSource) 1f else menuGroupOpacity'),
  'The grouped source and legacy paths keep the original viewport opacity and inverse transform');
assert.ok(material.includes('optimizeMenuEarlyFrames && !menuHasGroupedSource && menuMaterialCapacity != IntSize.Zero') &&
  material.includes('canvas.saveLayerAlpha(left, top, right, bottom, (menuGroupOpacity * 255f).roundToInt())'),
  'The ordinary animated material must still composite its overlapping paint as a group within its live bounds');
assert.ok(material.includes('epoch.pixels(menuCapacity.width)') && material.includes('epoch.pixels(menuCapacity.height)') &&
  material.includes('DockMaterialCapacity(epoch)') && material.includes('DockMaterialLayout(epoch)'),
  'Kyant filtered layer capacities must be rasterized, not left at full physical resolution');
assert.ok(material.includes('materialOffsetX = menuMaterial.placementX') && material.includes('materialOffsetY = menuMaterial.placementY') &&
  material.includes('val rasterX = materialOffsetX * epoch.scale') && material.includes('val rasterY = materialOffsetY * epoch.scale') &&
  material.includes('translationX = rasterX - x') && material.includes('translationY = rasterY - y'),
  'Sampling origins remain physical while raster placement compensates subpixel rounding');
assert.equal((material.match(/canvas\.scale\(epoch\.scale, epoch\.scale\)/g) ?? []).length, 2,
  'Only captured-image and recorded-node replay apply one physical-to-raster transform');
assert.ok(material.includes('composeView.left + materialOffsetX') && material.includes('composeView.top + materialOffsetY'),
  'Source replay must read the committed physical child placement, not a pending animation rectangle');
assert.ok(material.includes('if (menuMaterial.active && !menuRasterCompositionAttached) return') &&
  rasterLayout.includes('menuRasterCompositionAttached = true'),
  'The first menu draw must wait for its first coherent Compose placement');
const portal = readFileSync(new URL('menumotion/GlassForegroundPortal.kt', native), 'utf8');
assert.ok(portal.includes('opacityInShader = !hasSource && motionRows') &&
  portal.includes('rowsNode.setAlpha(if (opacityInShader) 1f else rowsOpacity)') &&
  portal.includes('if (opacityInShader) shader.setFloatUniform("contentOpacity", rowsOpacity)'),
  'Ordinary rows use output opacity and grouped/legacy rows retain their original compact node alpha');
console.log('Menu material epoch source contract passed (captured cohort, identity native viewport, committed source origins, compact alpha groups).');

assert.ok(material.includes('epoch.blurRadius(rasterBlur / epoch.scale)'),
  'The menu material must scale Android Gaussian sigma, including its half-pixel term');
assert.match(host, /child\.alpha = if \(foregroundPortal != null && isHardwareAccelerated\) 1f else reveal/,
  'Only the hardware portal may take ownership of native foreground reveal');
assert.ok(host.includes('!settled || !requestedOpen'),
  'A closed invisible menu must not allocate a hidden full-resolution material before teardown');

const rasterPolicy = readFileSync(new URL('MenuMaterialRaster.kt', native), 'utf8');
assert.ok(rasterPolicy.includes('val forceFullResolution: Boolean = false') &&
  rasterPolicy.includes('if (forceFullResolution || w.toLong() * h <= budget) animationScale = 1f') &&
  rasterPolicy.includes('retainFilteredLayer: Boolean = false') &&
  rasterPolicy.includes('val next = if (forceFullResolution || (!animated && !retainFilteredLayer)) 1f else animationScale'),
  'Full-resolution A/B must be an explicit default-off menu policy; the ordinary budgeted reservation and immutable epoch path remain available');
assert.ok(material.includes('val retainFilteredLayer = menuMaterial.active && glassEnabled && blurRadius > 0f') &&
  material.includes('menuRaster.setAnimating(animated, retainFilteredLayer)') &&
  /if \(epoch\.scale < 1f\)\s+compositingStrategy = CompositingStrategy\.Offscreen/.test(rasterLayout),
  'Filtered menus must keep the same backing across opaque rest, press and reversal; clear glass stays native at rest');
assert.match(material, /private val menuRaster = MenuMaterialRaster\(forceFullResolution =\s*Log\.isLoggable\("ResonusGlassFullMaterial", Log\.DEBUG\)\)/,
  'The menu-only full-resolution experiment must resolve its dedicated DEBUG gate once per native instance');
assert.equal((material.match(/ResonusGlassFullMaterial/g) ?? []).length, 1,
  'No per-frame log-property reads or second rendering branch may be introduced for this experiment');
assert.equal((epochRendering.match(/if \(epoch\.scale < 1f \|\| menuRaster\.forceFullResolution\)/g) ?? []).length, 2,
  'Both late immutable flag reads must only measure the existing raster diagnostic counters');
assert.ok(material.includes('if (menuMaterialCapacity != IntSize.Zero) {') &&
  material.includes('} else GlassMaterial(epoch)') &&
  material.includes('"materialRasterForceFullResolution" to menuRaster.forceFullResolution'),
  'The opt-in must stay isolated to the menu raster subtree and be observable; ordinary material composition must remain direct');
