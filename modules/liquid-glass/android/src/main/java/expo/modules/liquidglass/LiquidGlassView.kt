package expo.modules.liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color as AndroidColor
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.Path
import android.os.Build
import android.util.Log
import android.view.MotionEvent
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.border
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.Density
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.BackdropEffectScope
import com.kyant.backdrop.ShapeProvider
import com.kyant.backdrop.backdrops.rememberCanvasBackdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.colorControls
import com.kyant.backdrop.effects.lens
import com.kyant.backdrop.effects.vibrancy
import com.kyant.backdrop.highlight.Highlight
import com.kyant.backdrop.highlight.HighlightElement
import com.kyant.backdrop.highlight.HighlightStyle
import com.kyant.backdrop.shadow.Shadow
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import kotlin.math.roundToInt
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import expo.modules.liquidglass.menumotion.GlassMorphFrame
import expo.modules.liquidglass.menumotion.GlassGaussianField
import expo.modules.liquidglass.menumotion.GlassFieldTexture

/** Background-only host: all taps and accessibility remain with the RN control. */
open class LiquidGlassView(context: Context, appContext: AppContext) : ExpoView(context, appContext), ReactPointerEventsView {
  override val shouldUseAndroidLayout = true
  // RN and RNGH choose targets before dispatchTouchEvent. This decorative
  // native host must be skipped even where its fixed bounds exceed the glass.
  override open val pointerEvents: PointerEvents = PointerEvents.NONE

  internal var radius by mutableFloatStateOf(0f)
  internal var radiusTopLeft: Float? by mutableStateOf(null)
  internal var radiusTopRight: Float? by mutableStateOf(null)
  internal var radiusBottomLeft: Float? by mutableStateOf(null)
  internal var radiusBottomRight: Float? by mutableStateOf(null)
  internal var materialPreset by mutableStateOf("button")
  internal var materialTuningMask by mutableIntStateOf(0)
  internal var blurRadius by mutableFloatStateOf(2f)
  internal var progressiveBlur by mutableStateOf(false)
    private set
  internal var preferUnblurredBackdrop by mutableStateOf(false)
    private set
  internal var isolateModalForeground = false
    private set
  internal var refraction by mutableFloatStateOf(24f)
  internal var refractionHeight: Float? by mutableStateOf(null)
  internal var highlightWidth by mutableFloatStateOf(0.5f)
  internal var highlightOpacity: Float? by mutableStateOf(null)
  internal var depthEffect by mutableStateOf(false)
  internal var chromaticAberration by mutableStateOf(false)
  internal var tintColor by mutableIntStateOf(AndroidColor.TRANSPARENT)
  internal var tintOpacity by mutableFloatStateOf(0f)
  internal var dark by mutableStateOf(false)
  internal var staticBackdropColor: Int? by mutableStateOf(null)
    private set
  /** Internal opt-in for bounded static era decorations, never foreground content. */
  internal var cacheStaticDecoration by mutableStateOf(false)
  /** Local opaque/control drawing may safely remain in another material's source. */
  protected open val suppressDuringBackdropCapture: Boolean get() = staticBackdropColor == null
  // Only the complete bottom navigation opts into this interactive material.
  // Reanimated updates these on the UI thread; the shared capture is unchanged.
  internal var tabsCount by mutableIntStateOf(0)
  internal var tabHorizontalInset by mutableFloatStateOf(12f)
  internal var tabVerticalInset by mutableFloatStateOf(4f)
  internal var tabPosition by mutableFloatStateOf(0f)
  internal var tabPressProgress by mutableFloatStateOf(0f)
  internal var tabScaleX by mutableFloatStateOf(1f)
  internal var tabScaleY by mutableFloatStateOf(1f)
  internal var tabVelocity by mutableFloatStateOf(0f)
  internal var tabPanelOffset by mutableFloatStateOf(0f)
  internal var tabSelectionOpacity by mutableFloatStateOf(1f)
  internal var tabAccentColor by mutableIntStateOf(AndroidColor.rgb(0, 145, 255))
  internal var dockCompactWidth by mutableFloatStateOf(0f)
    private set
  internal var dockRole by mutableStateOf("mini")
  internal var dockRowWidth by mutableFloatStateOf(0f)
  internal var dockExpandedHeight by mutableFloatStateOf(0f)
  internal var dockCompactHeight by mutableFloatStateOf(0f)
  internal var dockCompactOffsetX by mutableFloatStateOf(0f)
  internal var dockProgress by mutableFloatStateOf(0f)
  internal var buttonPressProgress by mutableFloatStateOf(0f)
  internal var buttonPressX by mutableFloatStateOf(0f)
  internal var buttonPressY by mutableFloatStateOf(0f)
  internal var glassEnabled by mutableStateOf(true)
    private set

  private var frameVersion by mutableIntStateOf(0)
  private var geometryVersion by mutableIntStateOf(0)
  private var snapshot: WindowBackdrop? = null
  private var needsDisplayListRestore = true
  private val appearanceCommits = MaterialAppearanceCommits(
    postFrame = { postOnAnimation(it) },
    cancelFrame = { removeCallbacks(it) },
    invalidate = {
      // Prop delivery can redraw the previous composition before its new tint
      // callback is committed. Request one traversal after that commit, without
      // relying on scrolling, geometry changes or another backdrop publication.
      composeView.invalidate()
      invalidate()
      snapshot?.onMaterialChanged()
    }
  )
  private var motionHostToken = 0
  private val onMotionHostReady by EventDispatcher()
  private val onDockCollapseIntent by EventDispatcher()
  private var dockScrollInputEnabled = false
  private var dockScrollInputScope = ""
  private var dockScrollInputCollapsed = false
  private val amPlusTabForeground = if (Build.VERSION.SDK_INT >= 33) AmPlusTabForeground(this) else null
  private val amPlusSelectionOverlay = AmPlusSelectionOverlay(this)
  private val samplePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val sampleLocation = IntArray(2)
  private val sampleRootLocation = IntArray(2)
  private val sampleSourceRect = Rect()
  private val sampleDestinationRect = RectF()
  private val progressiveOverlay = ProgressiveBlurOverlayCache()
  // Written by the native-only material layout; all backdrop consumers sample
  // from this physical origin, including the smaller selected-tab canvas.
  private var materialOffsetX = 0
  private var materialOffsetY = 0
  private var materialWidth = 0
  private var materialHeight = 0
  private val menuMaterial = MenuMaterialGeometry()
  // Capture once per native instance; changing a log property during motion
  // cannot split the committed density/source/layout cohort.
  private val menuRaster = MenuMaterialRaster(forceFullResolution =
    Log.isLoggable("ResonusGlassFullMaterial", Log.DEBUG))
  private val optimizeMenuEarlyFrames = Log.isLoggable("ResonusGlassMotionMaterial", Log.DEBUG)
  private val testSmallerMotionBudget = Log.isLoggable("ResonusGlassMotionBudget", Log.DEBUG)
  private var menuHasGroupedSource by mutableStateOf(false)
  private var menuBoundedAlphaDraws = 0L
  private var menuBoundedAlphaMaxPixels = 0L
  private var menuBaseFilters: MenuBaseFilters? = null
  private var menuRasterScale by mutableFloatStateOf(1f)
  private var menuGroupOpacity by mutableFloatStateOf(1f)
  private var menuRasterCompositionAttached = false
  private var menuRasterSizeChanges = 0
  private var menuRasterLastWidth = 0
  private var menuRasterLastHeight = 0
  private var menuRasterMaxMaterialPixels = 0L
  private var menuRasterMaxViewportPixels = 0L
  private var menuRasterMaxWidth = 0
  private var menuRasterMaxHeight = 0
  private var menuRasterActualWidth = 0
  private var menuRasterActualHeight = 0
  private var menuRasterCommittedScale = 1f
  private var menuPressX = 0f
  private var menuPressY = 0f
  private var menuPressGlow = 0f
  private var menuPressTrigger = false
  private var menuPressDirty = false
  private var menuPressVersion by mutableIntStateOf(0)
  private val menuPressLight by lazy { if (Build.VERSION.SDK_INT >= 33) MenuPressLight() else null }
  private var menuMaterialCapacity by mutableStateOf(IntSize.Zero)
  private var menuMaterialVersion by mutableIntStateOf(0)
  private var menuPlacementVersion by mutableIntStateOf(0)
  private var menuMorphShape by mutableStateOf<RoundedCornerShape?>(null)
  private var menuFieldShape by mutableStateOf<Shape?>(null)
  private var menuFieldVersion by mutableIntStateOf(0)
  private var menuFieldDirty = false
  // The foreground portal has its own warp. For a single trigger, only
  // the bounded material needs the live Gaussian contour. Keep the path
  // in physical window coordinates until the committed raster draws it.
  private val menuWindowClip = Path()
  private val menuRasterClip = Path()
  private val menuClipMatrix = android.graphics.Matrix()
  private var menuClipVersion by mutableIntStateOf(0)
  // Grouped toolbar transitions already install the exact physical contour
  // as Backdrop's clipping shape. Use it once, inside the same raster layer.
  internal val clipsToolbarMaterial get() = menuHasGroupedSource && menuFieldShape != null &&
    menuMaterial.active && menuRaster.animationScale < 1f && isHardwareAccelerated
  internal var clipsMenuMaterial by mutableStateOf(false)
    private set
  private val menuFieldOptics by lazy { if (Build.VERSION.SDK_INT >= 33) MenuMorphFieldOptics() else null }
  private val menuFieldLocation = IntArray(2)
  private var menuCornerRadiusPx = Float.NaN
  private val composeOffsetX get() = if (menuMaterial.active) menuMaterial.captureLeft else 0
  private val composeOffsetY get() = if (menuMaterial.active) menuMaterial.captureTop else 0
  internal val opticalMaterialOffsetX get() = if (menuMaterial.active) composeView.left + materialOffsetX else composeOffsetX + materialOffsetX
  internal val opticalMaterialOffsetY get() = if (menuMaterial.active) composeView.top + materialOffsetY else composeOffsetY + materialOffsetY
  internal val progressiveMaterialId = System.identityHashCode(this)

  internal fun configureDockScrollInput(enabled: Boolean? = null, scope: String? = null, collapsed: Boolean? = null) {
    if (enabled != null) dockScrollInputEnabled = enabled
    if (scope != null) dockScrollInputScope = scope
    if (collapsed != null) dockScrollInputCollapsed = collapsed
    AmPlusDockScrollInput.observe(this, dockScrollInputEnabled && isAttachedToWindow,
      dockScrollInputScope, dockScrollInputCollapsed, progress = { dockProgress }) { target, page ->
      onDockCollapseIntent(mapOf("collapsed" to target, "scope" to page))
    }
  }

  internal fun restoreDockScrollTarget(scope: String, collapsed: Boolean): Boolean {
    if (!isAttachedToWindow || scope != dockScrollInputScope || !dockScrollInputEnabled) return false
    configureDockScrollInput(collapsed = collapsed)
    return true
  }

  /** Exclude only the visible optical bounds, never the full expanded RN host. */
  internal fun containsDockChromePoint(rawX: Float, rawY: Float): Boolean {
    if (!isAttachedToWindow || !isShown || !glassEnabled || materialPreset != "amPlus" || dockCompactWidth <= 0f) return false
    if (dockRole == "search" && !GlassBarCollapsePolicy.searchInteractive(dockProgress)) return false
    getLocationOnScreen(sampleRootLocation)
    val left = sampleRootLocation[0] + materialOffsetX
    val top = sampleRootLocation[1] + materialOffsetY
    val width = if (materialWidth > 0) materialWidth else this.width
    val height = if (materialHeight > 0) materialHeight else this.height
    return rawX >= left && rawX < left + width && rawY >= top && rawY < top + height
  }

  internal fun setProgressiveBlurEnabled(enabled: Boolean) {
    if (progressiveBlur == enabled) return
    progressiveBlur = enabled
    snapshot?.onMaterialChanged()
  }

  internal fun setPreferUnblurredBackdrop(enabled: Boolean) {
    if (preferUnblurredBackdrop == enabled) return
    preferUnblurredBackdrop = enabled
    snapshot?.onMaterialChanged()
  }

  internal fun setIsolateModalForeground(enabled: Boolean) {
    if (isolateModalForeground == enabled) return
    isolateModalForeground = enabled
    snapshot?.onMaterialChanged()
  }

  internal fun updateBlurRadius(value: Float) {
    if (blurRadius == value) return
    blurRadius = value
    if (progressiveBlur || preferUnblurredBackdrop) snapshot?.onMaterialChanged()
  }

  internal fun updateRefraction(value: Float) {
    if (refraction == value) return
    refraction = value
    if (preferUnblurredBackdrop) snapshot?.onMaterialChanged()
  }

  internal fun updateRefractionHeight(value: Float?) {
    if (refractionHeight == value) return
    refractionHeight = value
    if (preferUnblurredBackdrop) snapshot?.onMaterialChanged()
  }

  internal fun updateTintColor(value: Int) {
    if (tintColor == value) return
    val previous = tintColor
    tintColor = value
    if (GlassThemeTrace.enabled) GlassThemeTrace.recordMaterial(this, GlassThemeTrace.TINT,
      value, tintOpacity, dark, previous)
    if (progressiveBlur) snapshot?.onMaterialChanged()
  }

  internal fun updateDark(value: Boolean) {
    if (dark == value) return
    val previous = dark
    dark = value
    if (GlassThemeTrace.enabled) GlassThemeTrace.recordMaterial(this, GlassThemeTrace.DARK,
      tintColor, tintOpacity, value, if (previous) 1 else 0)
  }

  internal fun updateTintOpacity(value: Float) {
    if (tintOpacity == value) return
    tintOpacity = value
    if (progressiveBlur) snapshot?.onMaterialChanged()
  }

  internal fun updateStaticBackdropColor(value: Int?) {
    if (staticBackdropColor == value) return
    staticBackdropColor = value
    if (isAttachedToWindow) {
      if (value == null) attachBackdrop() else detachBackdrop()
    }
  }

  /** Actual physical child bounds, rather than the fixed RN host. */
  internal fun getMaterialBoundsOnScreen(bounds: Rect) {
    getLocationOnScreen(sampleLocation)
    if (menuMaterial.active) {
      // This is the capture capacity, not the current moving optical child.
      // Keeping it fixed prevents a stale narrow ROI following the animation.
      bounds.set(sampleLocation[0] + menuMaterial.captureLeft, sampleLocation[1] + menuMaterial.captureTop,
        sampleLocation[0] + menuMaterial.captureRight, sampleLocation[1] + menuMaterial.captureBottom)
    } else bounds.set(sampleLocation[0] + materialOffsetX, sampleLocation[1] + materialOffsetY,
        sampleLocation[0] + materialOffsetX + if (materialWidth > 0) materialWidth else width,
        sampleLocation[1] + materialOffsetY + if (materialHeight > 0) materialHeight else height)
  }

  /** Native-only fixed viewport for a menu; RN layout and optical settings stay unchanged. */
  internal fun reserveMenuMorph(screenBounds: RectF, layerWidth: Int, layerHeight: Int, hasGroupedSource: Boolean) {
    menuHasGroupedSource = hasGroupedSource
    getLocationOnScreen(sampleLocation)
    if (!menuMaterial.active) {
      menuRasterSizeChanges = 0
      menuBoundedAlphaDraws = 0
      menuBoundedAlphaMaxPixels = 0
      menuRasterLastWidth = 0
      menuRasterLastHeight = 0
      menuRasterMaxMaterialPixels = 0
      menuRasterMaxViewportPixels = 0
      menuRasterMaxWidth = 0
      menuRasterMaxHeight = 0
      menuRasterCompositionAttached = false
    }
    val geometryChanged = menuMaterial.reserve(screenBounds.left - sampleLocation[0], screenBounds.top - sampleLocation[1],
      screenBounds.right - sampleLocation[0], screenBounds.bottom - sampleLocation[1])
    // The viewport spans travel, but a material layer only needs its largest
    // *size*, not the distance between source and destination. Reserving the
    // entire screen here made small menus allocate full-window blur targets.
    val nextCapacity = IntSize(maxOf(menuMaterialCapacity.width, layerWidth.coerceAtLeast(1)),
      maxOf(menuMaterialCapacity.height, layerHeight.coerceAtLeast(1)))
    val filteredCard = if (!hasGroupedSource && glassEnabled && blurRadius > 0f &&
      isHardwareAccelerated && Build.VERSION.SDK_INT >= 33)
      MenuLayerCapacity(nextCapacity.width, nextCapacity.height) else null
    menuRaster.reserve(menuMaterial.captureWidth, menuMaterial.captureHeight,
      testSmallerMotionBudget && !hasGroupedSource, filteredCard)
    val rasterChanged = menuRaster.setAnimating(true)
    if (!geometryChanged && nextCapacity == menuMaterialCapacity && !rasterChanged) return
    // A later async title/keyboard layout can grow a card. Never shrink the
    // backing during this presentation, even when its capture ROI stays fixed.
    menuMaterialCapacity = nextCapacity
    menuRasterScale = menuRaster.scale
    menuMaterialVersion++
    menuPlacementVersion++
    geometryVersion++
    Snapshot.sendApplyNotifications()
    if (geometryChanged) commitDrawingViewport(menuMaterial.captureLeft, menuMaterial.captureTop,
      menuMaterial.captureWidth, menuMaterial.captureHeight)
    snapshot?.onMaterialChanged()
  }

  /**
   * The native Yoga host keeps the same specs when a menu first reserves its
   * larger capture viewport. ExpoView.measureAndLayout() can therefore hit
   * Android's parent measurement/layout cache and never reach our child.
   * Commit only an actual viewport boundary directly; resolution handoffs
   * remain entirely inside Compose and never call this platform method.
   */
  private fun commitDrawingViewport(left: Int, top: Int, width: Int, height: Int) {
    if (!isAttachedToWindow || !composeView.isAttachedToWindow) return
    composeView.pivotX = 0f
    composeView.pivotY = 0f
    composeView.scaleX = 1f
    composeView.scaleY = 1f
    composeView.alpha = 1f
    composeView.measure(MeasureSpec.makeMeasureSpec(width.coerceAtLeast(1), MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height.coerceAtLeast(1), MeasureSpec.EXACTLY))
    composeView.layout(left, top, left + width.coerceAtLeast(1), top + height.coerceAtLeast(1))
  }

  internal fun menuRasterDiagnostics(): Map<String, Any> = mapOf(
    "materialRasterScale" to menuRaster.animationScale,
    "materialRasterForceFullResolution" to menuRaster.forceFullResolution,
    "materialRasterMaxPixels" to menuRasterMaxMaterialPixels,
    "materialRasterMaxWidth" to menuRasterMaxWidth,
    "materialRasterMaxHeight" to menuRasterMaxHeight,
    "materialRasterLogicalSizeChanges" to menuRasterSizeChanges,
    "materialRasterMaxViewportPixels" to menuRasterMaxViewportPixels,
    "materialRasterEpochMaxViewportPixels" to menuRasterMaxViewportPixels,
    "materialRasterViewportWidth" to menuRasterActualWidth,
    "materialRasterViewportHeight" to menuRasterActualHeight,
    "materialRasterPhysicalViewportWidth" to composeView.measuredWidth,
    "materialRasterPhysicalViewportHeight" to composeView.measuredHeight,
    "materialRasterRequestedScale" to menuRasterScale,
    "materialRasterCommittedScale" to menuRasterCommittedScale,
    "materialRasterNativeAlpha" to alpha,
    "materialRasterGroupAlpha" to menuGroupOpacity,
    "materialBoundedAlphaDraws" to menuBoundedAlphaDraws,
    "materialBoundedAlphaMaxPixels" to menuBoundedAlphaMaxPixels,
    "materialFieldOptics" to (menuFieldOptics?.diagnostics() ?: emptyMap<String, Any>()),
    "handoffPatchPreparation" to (snapshot?.menuHandoffPatchDiagnostics() ?: emptyMap<String, Any>())
  )

  internal fun prepareMenuHandoffPatch(owner: View, sourceView: View, sourceRect: RectF,
    hiddenAtUptime: Long): MenuHandoffPatch? = snapshot?.prepareMenuHandoffPatch(owner, sourceView, sourceRect, hiddenAtUptime)

  internal fun isMenuHandoffPatchCurrent(patch: MenuHandoffPatch, owner: View): Boolean =
    snapshot?.isMenuHandoffPatchCurrent(patch, owner) == true

  internal fun updateMenuMorph(screenLeft: Float, screenTop: Float, screenRight: Float, screenBottom: Float,
    radiusX: Float, radiusY: Float, animated: Boolean, opacity: Float) {
    getLocationOnScreen(sampleLocation)
    val geometryChanged = menuMaterial.update(screenLeft - sampleLocation[0], screenTop - sampleLocation[1],
      screenRight - sampleLocation[0], screenBottom - sampleLocation[1])
    // A settled card still presents the same filtered backdrop. Switching its
    // storage to screen size here used to recreate the effect/alpha layers and
    // render the first closing path into the old, oversized display list.
    // The radius is converted in physical sigma units by the epoch below.
    // Unblurred material, software canvases and the diagnostic path stay native.
    val retainFilteredLayer = menuMaterial.active && glassEnabled && blurRadius > 0f &&
      isHardwareAccelerated && Build.VERSION.SDK_INT >= 33
    val rasterChanged = menuRaster.setAnimating(animated, retainFilteredLayer)
    if (rasterChanged) menuRasterScale = menuRaster.scale
    // Both native hosts stay opaque/full-size. The one Compose cohort owns
    // alpha on its bounded raster child, alongside that child's inverse scale.
    alpha = 1f
    composeView.alpha = 1f
    val nextOpacity = opacity.coerceIn(0f, 1f)
    val opacityChanged = menuGroupOpacity != nextOpacity
    menuGroupOpacity = nextOpacity
    // Motion publishes physical pixels. The default engine's x/y radii are
    // equal; preserve its current radius rather than using the resting 28dp.
    // Use a new immutable CornerBasedShape so both the cached clipping outline
    // and Kyant's lens/highlight corner uniforms invalidate together. Radius
    // can still move after integer width/height/placement have stopped changing.
    val radius = minOf(radiusX, radiusY).takeIf { it.isFinite() && it >= 0f } ?: return
    val radiusChanged = !menuCornerRadiusPx.isFinite() || abs(menuCornerRadiusPx - radius) > 0.01f
    if (radiusChanged) {
      menuCornerRadiusPx = radius
      menuMorphShape = RoundedCornerShape((radius / resources.displayMetrics.density).dp)
    }
    if (!geometryChanged && !radiusChanged && !rasterChanged && !opacityChanged && !menuPressDirty && !menuFieldDirty) return
    menuPressDirty = false
    menuFieldDirty = false
    // Measurement owns only this Compose drawing child, as with the native dock.
    if (menuMaterial.sizeChanged || rasterChanged) menuMaterialVersion++
    if (menuMaterial.placementChanged || rasterChanged) menuPlacementVersion++
    geometryVersion++
    Snapshot.sendApplyNotifications()
    // The measurement snapshot observer requests the one required remeasure.
    // An extra requestLayout here would enqueue a second Android layout per tick.
    composeView.invalidate()
    invalidate()
  }

  internal fun updateMenuPressLight(x: Float, y: Float, glow: Float, trigger: Boolean = false) {
    val amount = glow.coerceIn(0f, 1f)
    if (menuPressX == x && menuPressY == y && menuPressGlow == amount && menuPressTrigger == trigger) return
    menuPressX = x; menuPressY = y; menuPressGlow = amount
    menuPressTrigger = trigger
    menuPressDirty = true
    menuPressVersion++
  }

  /** A whole-group source crossfades two background recipes. Its original
   * press field is one independent contribution, not multiplied a second time
   * by either recipe's opacity. This pass owns no offscreen layer. */
  internal fun drawMenuWindowPressLight(canvas: Canvas, screenLeft: Float, screenTop: Float,
    width: Float, height: Float) {
    if (menuFieldShape == null || menuPressGlow <= .001f) return
    menuFieldOptics?.drawPressLight(canvas, width, height, 1f, Offset(screenLeft, screenTop),
      resources.displayMetrics.density, menuPressX, menuPressY, menuPressGlow, menuPressTrigger)
  }

  private fun menuCommittedOpticalOrigin(): Offset {
    getLocationOnScreen(menuFieldLocation)
    return Offset(menuFieldLocation[0] + opticalMaterialOffsetX.toFloat(),
      menuFieldLocation[1] + opticalMaterialOffsetY.toFloat())
  }

  /** One physical field is shared by clip, background optics and foreground. */
  internal fun updateMenuField(frame: GlassMorphFrame, path: Path, fieldOriginX: Float,
    fieldOriginY: Float, enabled: Boolean, field: GlassGaussianField?, texture: GlassFieldTexture?) {
    val localClip = !enabled && field != null && menuMaterial.active &&
      !menuHasGroupedSource && menuRaster.animationScale < 1f && isHardwareAccelerated
    if (clipsMenuMaterial != localClip || localClip) {
      clipsMenuMaterial = localClip
      if (localClip) path.offset(fieldOriginX, fieldOriginY, menuWindowClip)
      else menuWindowClip.rewind()
      menuClipVersion++
      menuFieldDirty = true
    }
    if (!enabled) {
      if (menuFieldShape != null) {
        menuFieldShape = null; menuFieldVersion++; menuFieldDirty = true
        menuFieldOptics?.release()
      }
      return
    }
    val physical = Path(path)
    physical.offset(fieldOriginX, fieldOriginY)
    menuFieldShape = MenuMorphFieldShape(physical, resources.displayMetrics.density, ::menuCommittedOpticalOrigin)
    if (texture != null) menuFieldOptics?.update(frame, fieldOriginX, fieldOriginY, true, field, texture)
    menuFieldVersion++
    menuFieldDirty = true
  }

  internal fun clearMenuMorph() {
    if (!menuMaterial.clear()) return
    menuMaterialCapacity = IntSize.Zero
    menuBaseFilters = null
    menuHasGroupedSource = false
    menuRaster.clear()
    menuRasterScale = 1f
    menuGroupOpacity = 1f
    menuRasterCompositionAttached = false
    composeView.alpha = 1f
    composeView.scaleX = 1f
    composeView.scaleY = 1f
    menuMorphShape = null
    clipsMenuMaterial = false
    menuWindowClip.rewind()
    menuRasterClip.rewind()
    menuFieldShape = null
    menuFieldOptics?.release()
    menuFieldOptics?.resetDiagnostics()
    menuFieldDirty = false
    menuFieldVersion++
    menuPressGlow = 0f
    menuPressTrigger = false
    menuPressDirty = false
    menuPressVersion++
    menuCornerRadiusPx = Float.NaN
    menuMaterialVersion++
    menuPlacementVersion++
    geometryVersion++
    Snapshot.sendApplyNotifications()
    commitDrawingViewport(0, 0, width, height)
    snapshot?.onMaterialChanged()
  }

  /** The pressed lens is allowed beyond the bar, so its source ROI must follow it too. */
  internal fun getSelectionBoundsOnScreen(bounds: Rect): Boolean {
    if (tabsCount <= 0 || tabSelectionOpacity <= .001f ||
      !AmPlusSelectionMotion.isInteracting(tabPressProgress, tabScaleX, tabScaleY, tabVelocity, tabPanelOffset)) return false
    val density = resources.displayMetrics.density
    val amPlus = materialPreset == "amPlus"
    // Freeze the source's maximum press/velocity/spring envelope for the whole
    // interaction. Dock folding already reserves the complete fixed RN host.
    val hasAmPlusDock = amPlus && dockCompactWidth > 0f
    val optical = TabsSelectionGeometry.interactionBounds(
      width + if (hasAmPlusDock) GlassBarCollapsePolicy.GAP_DP * density else 0f,
      height * if (hasAmPlusDock) 1f + AmPlusDockGeometry.OvershootLimit else 1f,
      tabHorizontalInset * density, tabVerticalInset * density, tabsCount, amPlus, 4f * density)
    getLocationOnScreen(sampleLocation)
    val x = sampleLocation[0]
    val y = sampleLocation[1]
    bounds.set(kotlin.math.floor(x + optical.left).toInt(), kotlin.math.floor(y + optical.top).toInt(),
      ceil(x + optical.right).toInt(), ceil(y + optical.bottom).toInt())
    return true
  }

  internal fun selectionRecordOutset(): Int {
    val density = resources.displayMetrics.density
    return TabsSelectionGeometry.recordOutset(Shadow.Default.radius.value * density,
      (width - tabHorizontalInset * density * 2f).coerceAtLeast(0f) / tabsCount.coerceAtLeast(1),
      (height - tabVerticalInset * density * 2f).coerceAtLeast(0f), tabsCount,
      materialPreset == "amPlus", 4f * density)
  }

  private fun isProgressiveFrameCurrent(captured: BackdropFrame): Boolean {
    val stamp = captured.progressiveBlur ?: return false
    return stamp.materialId == progressiveMaterialId && stamp.blurRadius == blurRadius &&
      stamp.tintColor == tintColor && stamp.tintOpacity == tintOpacity
  }

  private fun drawCapturedBackdrop(canvas: Canvas, captured: BackdropFrame, originX: Int, originY: Int) {
    val patch = if (preferUnblurredBackdrop &&
      captured.unblurredPatch?.materialId == progressiveMaterialId) captured.unblurredPatch else null
    val childWidth = if (materialWidth > 0) materialWidth else width
    val childHeight = if (materialHeight > 0) materialHeight else height
    // Geometry can advance while a GPU image is in flight. If the current
    // child is outside this frozen ROI, sample the processed main region until
    // a covering patch arrives. Never stretch or sample adjacent atlas rows.
    val useRaw = if (patch != null) {
      val padding = ceil((blurRadius * 2f + abs(refraction) +
        abs(refractionHeight ?: (refraction * 0.65f))) * resources.displayMetrics.density).toInt()
      rootView.getLocationOnScreen(sampleRootLocation)
      val neededLeft = maxOf(sampleRootLocation[0], originX - padding)
      val neededTop = maxOf(sampleRootLocation[1], originY - padding)
      val neededRight = minOf(sampleRootLocation[0] + rootView.width, originX + childWidth + padding)
      val neededBottom = minOf(sampleRootLocation[1] + rootView.height, originY + childHeight + padding)
      neededLeft >= patch.screenX && neededTop >= patch.screenY &&
        neededRight <= patch.screenX + patch.pixelWidth / captured.scale &&
        neededBottom <= patch.screenY + patch.pixelHeight / captured.scale
    } else false
    // Follow the existing morph in drawing, without recomposing the material.
    // Keep an opaque processed base during the transition so blending the raw
    // patch cannot expose an empty backdrop or change the final source alpha.
    val progress = if (useRaw && dockCompactWidth > 0f) dockProgress.coerceIn(0f, 1f) else 0f
    val previousAlpha = samplePaint.alpha
    val previousShader = samplePaint.shader
    try {
      samplePaint.shader = null
      if (!useRaw || progress > 0f) {
        sampleSourceRect.set(0, 0, captured.mainPixelWidth, captured.mainPixelHeight)
        val left = (captured.screenX - originX).toFloat()
        val top = (captured.screenY - originY).toFloat()
        sampleDestinationRect.set(left, top, left + captured.mainPixelWidth / captured.scale,
          top + captured.mainPixelHeight / captured.scale)
        samplePaint.alpha = 255
        drawCapturedRegion(canvas, captured)
      }
      if (useRaw && patch != null && progress < 1f) {
        sampleSourceRect.set(patch.atlasX, patch.atlasY,
          patch.atlasX + patch.pixelWidth, patch.atlasY + patch.pixelHeight)
        sampleDestinationRect.set(patch.screenX - originX, patch.screenY - originY,
          patch.screenX - originX + patch.pixelWidth / captured.scale,
          patch.screenY - originY + patch.pixelHeight / captured.scale)
        samplePaint.alpha = ((1f - progress) * 255f).roundToInt()
        drawCapturedRegion(canvas, captured)
      }
    } finally {
      samplePaint.alpha = previousAlpha
      samplePaint.shader = previousShader
    }
    captured.menuUnderlay?.let {
      snapshot?.drawMenuScrim(canvas, it.geometry, originX, originY)
    }
  }

  private fun drawCapturedRegion(canvas: Canvas, captured: BackdropFrame) {
    val checkpoint = canvas.save()
    try {
      canvas.clipRect(sampleDestinationRect)
      canvas.drawBitmap(captured.bitmap, sampleSourceRect, sampleDestinationRect, samplePaint)
    } finally { canvas.restoreToCount(checkpoint) }
  }

  private fun drawRecordedBackdrop(canvas: Canvas, recorded: RecordedBackdropFrame, originX: Int, originY: Int) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !canvas.isHardwareAccelerated ||
      !recorded.content.node.hasDisplayList() || !recorded.geometry.isValid()) return
    val geometry = recorded.geometry
    val checkpoint = canvas.save()
    try {
      // The existing record is in sampled pixels. Match the image path's frozen
      // screen origin and inverse scale; do not re-draw or remeasure the source.
      canvas.translate(geometry.localX(0f, originX), geometry.localY(0f, originY))
      canvas.scale(geometry.inverseScale, geometry.inverseScale)
      canvas.clipRect(0f, 0f, geometry.pixelWidth.toFloat(), geometry.pixelHeight.toFloat())
      canvas.drawRenderNode(recorded.content.node)
      snapshot?.onRecordedBackdropRead(recorded)
    } finally {
      canvas.restoreToCount(checkpoint)
    }
    if (recorded.content.menuProgram)
      snapshot?.drawMenuScrim(canvas, recorded.geometry, originX, originY)
  }

  private fun hasBackdropSource(): Boolean = snapshot?.let {
    it.frame != null || (!progressiveBlur && it.recordedBackdrop() != null)
  } == true

  protected val composeView = ComposeView(context).apply {
    id = View.generateViewId()
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    isClickable = false
    isFocusable = false
    // Direct catalog/custom selectors also grow outside their fixed RN host.
    clipChildren = false
    clipToPadding = false
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindowOrReleasedFromPool)
    setContent {
      val physicalDensity = LocalDensity.current
      val epoch = remember(menuRasterScale) { MenuMaterialRasterEpoch(menuRasterScale) }
      if (menuMaterialCapacity != IntSize.Zero) {
        // Density, child dimensions, source conversion and inverse transform
        // belong to this one composition. Native view properties never switch
        // to a requested density while an older display list is still drawing.
        MenuRasterLayout(epoch) {
          val density = Density(physicalDensity.density * epoch.scale, physicalDensity.fontScale)
          CompositionLocalProvider(LocalDensity provides density) { GlassMaterial(epoch) }
        }
      } else GlassMaterial(epoch)
    }
  }

  init {
    isClickable = false
    isFocusable = false
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    clipChildren = false
    clipToPadding = false
    addView(composeView)
  }

  internal fun setGlassEnabled(enabled: Boolean) {
    if (glassEnabled == enabled) return
    glassEnabled = enabled
    if (isAttachedToWindow) {
      if (enabled) attachBackdrop() else detachBackdrop()
    }
  }

  internal fun setDockCompactWidth(value: Float) {
    val width = if (value.isFinite()) value.coerceIn(0f, 2000f) else 0f
    if (dockCompactWidth == width) return
    dockCompactWidth = width
    if (width == 0f) dockProgress = 0f
    if (isAttachedToWindow) post { if (isAttachedToWindow) syncMotionHost() }
  }

  private fun syncMotionHost() {
    if (tabsCount <= 0 && dockCompactWidth <= 0f) {
      if (motionHostToken != 0) TabsMotionHosts.detach(motionHostToken)
      motionHostToken = 0
      return
    }
    if (motionHostToken == 0) {
      motionHostToken = TabsMotionHosts.attach(this)
      onMotionHostReady(mapOf("hostId" to motionHostToken))
    }
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    // Window focus can change without a Fabric remount (Home/Recents, lock,
    // permission windows). Invalidate old writes and publish a fresh readiness
    // token after layout so both RN foreground and native material replay the
    // current shared progress. Keep the material's geometry while unfocused.
    if (motionHostToken != 0) TabsMotionHosts.detach(motionHostToken)
    motionHostToken = 0
    if (hasWindowFocus) post {
      if (isAttachedToWindow && this.hasWindowFocus()) {
        measureAndLayout()
        syncMotionHost()
      }
    }
  }

  private fun attachBackdrop() {
    if (!glassEnabled || staticBackdropColor != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S || snapshot != null) return
    snapshot = WindowBackdrops.attach(this, appContext.currentActivity?.window?.decorView)
  }

  private fun detachBackdrop() {
    progressiveOverlay.clear()
    snapshot?.let { WindowBackdrops.detach(this, it) }
    snapshot = null
    frameVersion++
  }

  override fun onAttachedToWindow() {
    needsDisplayListRestore = true
    // Dialog windows do not necessarily inherit these owners. Pin to the
    // Activity, matching Expo's own Compose host, including RN-screens swaps.
    val activity = appContext.currentActivity
    if (activity is LifecycleOwner && activity is SavedStateRegistryOwner) {
      composeView.setViewTreeLifecycleOwner(activity)
      composeView.setViewTreeSavedStateRegistryOwner(activity)
    }
    super.onAttachedToWindow()
    appearanceCommits.attach()
    attachBackdrop()
    // ViewGroup attaches its children after this callback. Re-measure on the
    // next UI turn, once Compose can safely obtain its window Recomposer.
    post {
      if (isAttachedToWindow && composeView.isAttachedToWindow) {
        measureAndLayout()
        syncMotionHost()
        amPlusSelectionOverlay.attach()
      }
    }
    amPlusTabForeground?.attach()
    AmPlusDockScrollInput.attachSurface(this)
    configureDockScrollInput()
  }

  override fun onDetachedFromWindow() {
    appearanceCommits.detach()
    AmPlusDockScrollInput.detachSurface(this)
    amPlusTabForeground?.detach()
    amPlusSelectionOverlay.detach()
    if (motionHostToken != 0) TabsMotionHosts.detach(motionHostToken)
    motionHostToken = 0
    detachBackdrop()
    super.onDetachedFromWindow()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    // Fabric updates Yoga layout even while removeClippedSubviews has detached
    // a row. ComposeView.onMeasure creates a composition; after detachment its
    // prior composition is disposed and there is no window Recomposer yet.
    // The host's size is already fixed by Yoga, so defer child measurement.
    if (!isAttachedToWindow || !composeView.isAttachedToWindow) {
      setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
      return
    }
    if (menuMaterial.active) {
      setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
      composeView.measure(MeasureSpec.makeMeasureSpec(menuMaterial.captureWidth, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(menuMaterial.captureHeight, MeasureSpec.EXACTLY))
      return
    }
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    if (!composeView.isAttachedToWindow) return
    if (menuMaterial.active) {
      composeView.pivotX = 0f
      composeView.pivotY = 0f
      composeView.scaleX = 1f
      composeView.scaleY = 1f
      composeView.alpha = 1f
      composeView.layout(menuMaterial.captureLeft, menuMaterial.captureTop,
        menuMaterial.captureRight, menuMaterial.captureBottom)
      return
    }
    super.onLayout(changed, left, top, right, bottom)
    composeView.layout(0, 0, width, height)
    amPlusSelectionOverlay.layout()
  }

  override open fun dispatchTouchEvent(event: MotionEvent): Boolean = false

  override fun dispatchDraw(canvas: Canvas) {
    // The first menu frame may precede its first Compose placement. Keep the
    // nonglass source visible rather than replaying the old ordinary surface.
    if (menuMaterial.active && !menuRasterCompositionAttached) return
    // Also prevents nested capture if a wrapper was flattened by React Native.
    if (WindowBackdrops.isCapturing && suppressDuringBackdropCapture) {
      needsDisplayListRestore = true
      WindowBackdrops.onHostSuppressed(this)
      return
    }
    super.dispatchDraw(canvas)
    needsDisplayListRestore = false
  }

  internal fun onBackdropFrame(): Boolean {
    frameVersion++
    // The first draw has no Compose state observer yet. Normal image delivery
    // uses drawing state alone; a capture restores suppressed hosts immediately.
    return restoreDisplayListAfterCapture()
  }

  /** Called after the window has applied one batch of frame drawing changes. */
  internal fun invalidateBackdropDrawing() {
    composeView.invalidate()
    invalidate()
  }

  internal fun suppressSelectionOverlayForCapture() = amPlusSelectionOverlay.suppressForCapture()

  internal fun restoreSelectionOverlayAfterCapture() = amPlusSelectionOverlay.restoreAfterCapture()

  /** isShown does not include alpha: the global dock stays mounted under player routes. */
  internal fun hasVisibleOpticalAncestors(): Boolean {
    var ancestor: View? = this
    while (ancestor != null) {
      if (ancestor.visibility != View.VISIBLE || ancestor.alpha <= .001f) return false
      ancestor = ancestor.parent as? View
    }
    return true
  }

  internal fun restoreDisplayListAfterCapture(): Boolean {
    if (needsDisplayListRestore) {
      needsDisplayListRestore = false
      composeView.invalidate()
      invalidate()
      return true
    }
    return false
  }

  /** A translated RN parent does not relayout Compose or invalidate its cached backdrop. */
  internal fun onBackdropGeometryChanged() {
    geometryVersion++
    // Called before drawing the moving menu: reuse the existing image at the
    // current screen origin instead of waiting for asynchronous capture delivery.
    // WindowBackdrop applies all changed materials' drawing observers once,
    // before this pre-draw finishes, so they cannot lag the parent transform.
    composeView.invalidate()
    invalidate()
  }

  @Composable
  private fun GlassMaterial(epoch: MenuMaterialRasterEpoch) {
    val cornerRadius = radius
    val topLeft = radiusTopLeft ?: cornerRadius
    val topRight = radiusTopRight ?: cornerRadius
    val bottomLeft = radiusBottomLeft ?: cornerRadius
    val bottomRight = radiusBottomRight ?: cornerRadius
    val isLtr = LocalLayoutDirection.current == LayoutDirection.Ltr
    val glassBlur = blurRadius
    val isProgressiveBlur = progressiveBlur
    val glassRefraction = refraction
    val tintArgb = tintColor
    val tint = Color(tintArgb)
    val opacity = tintOpacity
    val isDark = dark
    SideEffect { appearanceCommits.commit(tintArgb, opacity.toRawBits(), isDark) }
    val staticBackground = staticBackdropColor
    val enabled = glassEnabled
    val preset = materialPreset
    val amPlusMaterial = preset == "amPlus"
    val tuningMask = materialTuningMask
    if (GlassThemeTrace.enabled) GlassThemeTrace.recordMaterial(this, GlassThemeTrace.COMPOSE,
      tintArgb, opacity, isDark)
    // Media popup recipes: AM-plus-plus-media-plugin b9e043c (GPL-3.0),
    // GlassPlayerDialog/GlassPlayerMoreMenu. Reuse this shared source; these
    // materials never create an independent capture or a press-animation job.
    val mediaBottomPopup = preset == "mediaPopupBottom"
    val mediaMoreMenu = preset == "mediaMenu"
    val amPlusButtonHighlight = if (amPlusMaterial && tabsCount == 0)
      remember { AmPlusInteractiveHighlight() } else null
    val officialMaterial = preset != "custom"
    val dialogMaterial = preset == "dialog"
    val glassRefractionHeight = refractionHeight ?: if (officialMaterial) 12f else glassRefraction * 0.65f
    val glassHighlightWidth = highlightWidth
    val glassHighlightOpacity = highlightOpacity ?: if (officialMaterial) 1f else if (isDark) 0.28f else 0.20f
    val glassDepthEffect = depthEffect
    val glassChromaticAberration = chromaticAberration
    val uniformButtonOptics = canFoldUniformButtonOptics(staticBackground, preset,
      glassDepthEffect, glassChromaticAberration, Build.VERSION.SDK_INT, glassBlur,
      glassRefractionHeight, glassRefraction)
    val backdrop = rememberCanvasBackdrop {
      // Read in drawing, so a capture only invalidates drawing, not RN layout.
      @Suppress("UNUSED_VARIABLE") val version = frameVersion
      @Suppress("UNUSED_VARIABLE") val geometry = geometryVersion
      val captured = snapshot?.frame
      val recorded = if (captured == null && !isProgressiveBlur) snapshot?.recordedBackdrop() else null
      if (enabled && staticBackground != null) {
        // Settings cards sit over a declared flat page color. Keeping the
        // identical source local avoids capturing/repositioning a whole page
        // merely to blur and refract the same uniform color while scrolling.
        drawRect(Color(staticBackground))
      } else if (enabled && captured != null && (!isProgressiveBlur || isProgressiveFrameCurrent(captured))) {
        getLocationOnScreen(sampleLocation)
        drawIntoCanvas { composeCanvas ->
          val canvas = composeCanvas.nativeCanvas
          val checkpoint = canvas.save()
          try {
            canvas.scale(epoch.scale, epoch.scale)
            drawCapturedBackdrop(canvas, captured,
              sampleLocation[0] + opticalMaterialOffsetX, sampleLocation[1] + opticalMaterialOffsetY)
          } finally { canvas.restoreToCount(checkpoint) }
        }
      } else if (enabled && recorded != null) {
        getLocationOnScreen(sampleLocation)
        drawIntoCanvas { composeCanvas ->
          val canvas = composeCanvas.nativeCanvas
          val checkpoint = canvas.save()
          try {
            canvas.scale(epoch.scale, epoch.scale)
            drawRecordedBackdrop(canvas, recorded,
              sampleLocation[0] + opticalMaterialOffsetX, sampleLocation[1] + opticalMaterialOffsetY)
          } finally { canvas.restoreToCount(checkpoint) }
        }
      }
    }
    // Zennmn's hidden refraction row includes its own accent-tinted foreground.
    // RN retains the real labels/actions; a separate small RenderNode supplies
    // their current visual layout to this AM++-only optical source.
    val foregroundBackdrop = if (amPlusMaterial && tabsCount > 0 && amPlusTabForeground != null) rememberCanvasBackdrop {
      @Suppress("UNUSED_VARIABLE") val version = amPlusTabForeground.version
      drawIntoCanvas { canvas ->
        amPlusTabForeground.draw(canvas.nativeCanvas, materialOffsetX.toFloat(), materialOffsetY.toFloat(), tabAccentColor)
      }
    } else null
    if (RenderInteractiveControl(backdrop)) return
    DockMaterialCapacity(epoch) { expandedCapacity ->
    DockMaterialLayout(epoch) {
      if (isProgressiveBlur) {
        // The producer's edge region is fully blurred; only this final alpha
        // fades it over the live page. There is no copied sharp page overlay.
        ComposeCanvas(Modifier.fillMaxSize()) {
          @Suppress("UNUSED_VARIABLE") val version = frameVersion
          @Suppress("UNUSED_VARIABLE") val geometry = geometryVersion
          val captured = snapshot?.frame
          if (enabled && captured != null && isProgressiveFrameCurrent(captured)) {
            val stamp = captured.progressiveBlur!!
            getLocationOnScreen(sampleLocation)
            val originX = sampleLocation[0] + materialOffsetX
            val originY = sampleLocation[1] + materialOffsetY
            val stampTop = (stamp.screenY - originY).toFloat()
            drawIntoCanvas { composeCanvas ->
              val canvas = composeCanvas.nativeCanvas
              val checkpoint = canvas.save()
              try {
                // Canvas does not automatically clip its drawing scope. The
                // shared ROI may contain padding or even an entire old page.
                canvas.clipRect(0f, 0f, size.width, size.height)
                canvas.clipRect(0f, stampTop, size.width, stampTop + stamp.materialHeight)
                samplePaint.shader = progressiveOverlay.get(captured, originX, originY, size.height)
                canvas.drawRect(0f, 0f, size.width, size.height, samplePaint)
              } finally {
                samplePaint.shader = null
                canvas.restoreToCount(checkpoint)
              }
            }
          } else progressiveOverlay.clear()
        }
      } else if (tabsCount > 0) {
        LiquidBottomTabsMaterial(
          backdrop = backdrop,
          foregroundBackdrop = foregroundBackdrop,
          selectionOverlay = if (amPlusMaterial) amPlusSelectionOverlay else null,
          tabsCount = tabsCount,
          horizontalInset = tabHorizontalInset,
          verticalInset = tabVerticalInset,
          position = { tabPosition },
          pressProgress = { tabPressProgress },
          pressedScaleX = { tabScaleX },
          pressedScaleY = { tabScaleY },
          velocity = { tabVelocity },
          panelOffset = { tabPanelOffset },
          selectionOpacity = { tabSelectionOpacity },
          officialMaterial = officialMaterial,
          amPlusMaterial = amPlusMaterial,
          tuningMask = tuningMask,
          dockProgress = { dockProgress },
          expandedCapacity = expandedCapacity,
          blurRadius = if (enabled) glassBlur else 0f,
          refraction = if (enabled) glassRefraction else 0f,
          refractionHeight = if (enabled) glassRefractionHeight else 0f,
          highlightWidth = glassHighlightWidth,
          highlightOpacity = glassHighlightOpacity,
          depthEffect = glassDepthEffect,
          chromaticAberration = glassChromaticAberration,
          tint = tint,
          tintOpacity = { if (enabled && (officialMaterial || staticBackground != null || hasBackdropSource())) opacity else maxOf(opacity, 0.82f) },
          dark = isDark,
          themeTraceHost = if (GlassThemeTrace.enabled && amPlusMaterial) this else null
        )
      } else {
        val surfaceCapacity = with(LocalDensity.current) {
          amPlusPaddedCapacity(amPlusSurfaceCapacity(dockRole, expandedCapacity,
            dockCompactWidth.dp.toPx(), GlassBarCollapsePolicy.GAP_DP.dp.toPx()),
            if (enabled) glassBlur.dp.toPx() else 0f)
        }
        val restingGlassShape = if (amPlusMaterial) RoundedCornerShape(50) else RoundedCornerShape(
          topStart = (if (isLtr) topLeft else topRight).dp,
          topEnd = (if (isLtr) topRight else topLeft).dp,
          bottomEnd = (if (isLtr) bottomRight else bottomLeft).dp,
          bottomStart = (if (isLtr) bottomLeft else bottomRight).dp
        )
        // Radius is a drawing/layer dependency, not a composition dependency.
        // Keep immutable shapes so the clip, lens and highlight all observe
        // the same current outline even after pixel dimensions stop changing.
        val glassShape: () -> Shape = { menuFieldShape ?: menuMorphShape ?: restingGlassShape }
        val decorationShape = ShapeProvider(glassShape)
        val baseHighlight = when {
            mediaMoreMenu -> null
            officialMaterial -> {
              val base = if (dialogMaterial) Highlight(style = HighlightStyle.Plain) else Highlight.Default
              if ((tuningMask and (MaterialTuningMask.HIGHLIGHT_WIDTH or MaterialTuningMask.HIGHLIGHT_ALPHA)) != 0)
                base.copy(width = glassHighlightWidth.dp, blurRadius = glassHighlightWidth.dp / 2f,
                  alpha = glassHighlightOpacity)
              else base
            }
            else -> Highlight(width = glassHighlightWidth.dp, alpha = glassHighlightOpacity)
          }
        fun drawsFieldStroke(): Boolean = menuFieldShape != null && epoch.scale < 1f &&
          baseHighlight != null && menuFieldOptics?.supportsStroke(baseHighlight.style) == true
        val materialHighlight: () -> Highlight? = {
          @Suppress("UNUSED_VARIABLE") val fieldVersion = menuFieldVersion
          val highlight = if (drawsFieldStroke()) null else baseHighlight
          if (highlight != null && menuFieldShape != null && menuFieldOptics != null)
            highlight.copy(style = menuFieldOptics!!.highlightStyle(highlight.style, epoch.scale, ::menuCommittedOpticalOrigin))
          else highlight
        }
        fun materialModifier(leading: Modifier = Modifier, withHighlight: Boolean = true): Modifier =
          leading.fillMaxSize().drawBackdrop(
            backdrop = backdrop,
            minLayerSize = surfaceCapacity,
            clipCompositingStrategy = if (surfaceCapacity != IntSize.Zero) CompositingStrategy.Auto
              else CompositingStrategy.Offscreen,
            // Physical corners map to start/end for RTL, as with the RN card.
            shape = glassShape,
            effects = {
              if (enabled) {
                val rasterBlur = glassBlur.dp.toPx()
                val radius = if (uniformButtonOptics) 0f
                  else if (menuMaterial.active) epoch.blurRadius(rasterBlur / epoch.scale) else rasterBlur
                val brightness = if (dialogMaterial && !isDark) 0.2f else 0f
                applyMenuBaseFilters(this, brightness, radius, dialogMaterial)
                if (!uniformButtonOptics) {
                  val boundedLens = amPlusMaterial || mediaBottomPopup
                  val edge = if (boundedLens && glassRefraction > 0f && glassRefractionHeight > 0f)
                    AmPlusDockGeometry.edgeLens(size.height, size.width, 24f.dp.toPx()) else 0f
                  val lensHeight = if (amPlusMaterial) MaterialTuningMask.lensHeight(edge,
                    glassRefractionHeight.dp.toPx(), tuningMask)
                    else if (boundedLens) edge else glassRefractionHeight.dp.toPx()
                  val lensAmount = if (amPlusMaterial) MaterialTuningMask.lensAmount(edge,
                    glassRefraction.dp.toPx(), tuningMask)
                    else if (boundedLens) edge else glassRefraction.dp.toPx()
                  @Suppress("UNUSED_VARIABLE") val fieldVersion = menuFieldVersion
                  if (menuFieldShape != null && menuFieldOptics != null) {
                    menuFieldOptics!!.applyLens(this, epoch.scale, menuCommittedOpticalOrigin(),
                      lensHeight, lensAmount, glassDepthEffect, glassChromaticAberration)
                  } else {
                    lens(lensHeight, lensAmount,
                      depthEffect = glassDepthEffect,
                      chromaticAberration = glassChromaticAberration)
                  }
                }
              }
            },
            highlight = if (withHighlight) materialHighlight else null,
            // MenuMorph already clips this entire material to its painted
            // outline. ShadowNode clears the outline interior and paints only
            // outside it, so its large filtered target is clipped away there.
            // Keep the original shadow on every other surface and recipe.
            shadow = if (officialMaterial && menuMaterialCapacity == IntSize.Zero) ({ Shadow.Default }) else null,
            onDrawSurface = {
              // API 31/32 retain true background blur, but Android's shader lens
              // and directional highlight require API 33 (handled by Backdrop).
              val hasFrame = staticBackground != null || hasBackdropSource()
              // A page boundary briefly has no image. Official materials keep
              // their own surface alpha rather than flashing the old .82 fill.
              val materialOpacity = if (enabled && (officialMaterial || hasFrame)) opacity else maxOf(opacity, 0.82f)
              if (GlassThemeTrace.enabled && amPlusMaterial) GlassThemeTrace.recordMaterial(this@LiquidGlassView,
                GlassThemeTrace.SURFACE, tintArgb, materialOpacity * tint.alpha, isDark)
              if (preset == "button" && opacity > 0f) {
                // LiquidButton's optional tint: hue blend followed by its
                // exact catalog .75 surface alpha. Untinted remains clear.
                drawRect(tint, blendMode = BlendMode.Hue)
                drawRect(tint.copy(alpha = if (MaterialTuningMask.has(tuningMask, MaterialTuningMask.TINT_ALPHA)) materialOpacity else 0.75f))
              } else {
                // Other materials preserve their surface's own RGBA alpha.
                drawRect(tint.copy(alpha = materialOpacity * tint.alpha))
              }
            },
            onDrawFront = {
              @Suppress("UNUSED_VARIABLE") val pressVersion = menuPressVersion
              if (menuMaterial.active && menuPressGlow > .001f) {
                getLocationOnScreen(sampleLocation)
                drawIntoCanvas { canvas ->
                  if (menuFieldShape == null) {
                    menuPressLight?.draw(canvas.nativeCanvas, size.width, size.height,
                      menuCornerRadiusPx, resources.displayMetrics.density, epoch.scale,
                      menuPressX - sampleLocation[0] - opticalMaterialOffsetX,
                      menuPressY - sampleLocation[1] - opticalMaterialOffsetY, menuPressGlow, menuPressTrigger)
                  }
                }
              }
              if (withHighlight && drawsFieldStroke()) {
                drawIntoCanvas { canvas ->
                  menuFieldOptics!!.drawStroke(canvas.nativeCanvas, size.width, size.height,
                    epoch.scale, menuCommittedOpticalOrigin(), density, baseHighlight!!)
                }
              }
              if (amPlusButtonHighlight != null && dockRole == "mini") {
                with(amPlusButtonHighlight) {
                  draw(buttonPressProgress,
                    Offset(buttonPressX.dp.toPx() - materialOffsetX, buttonPressY.dp.toPx() - materialOffsetY))
                }
              }
            }
          ).then(if (mediaMoreMenu) Modifier.border(.6.dp, Brush.linearGradient(listOf(
            Color.White.copy(alpha = .28f), Color.White.copy(alpha = .07f),
            Color.White.copy(alpha = .18f))), decorationShape.shape) else Modifier)
        val density = LocalDensity.current
        val cacheable = cacheStaticDecoration && enabled && staticBackground != null &&
          staticBackground ushr 24 == 0xff && !isProgressiveBlur && tabsCount == 0 &&
          dockCompactWidth == 0f && (preset == "button" || preset == "custom") && Build.VERSION.SDK_INT >= 31
        if (cacheable) {
          val style = StaticDecorationStyle(
            sourceArgb = staticBackground!!, preset = preset, tuningMask = tuningMask, dark = isDark,
            densityBits = density.density.toRawBits(), fontScaleBits = density.fontScale.toRawBits(),
            rtl = !isLtr, api = Build.VERSION.SDK_INT,
            topLeftBits = topLeft.toRawBits(), topRightBits = topRight.toRawBits(),
            bottomLeftBits = bottomLeft.toRawBits(), bottomRightBits = bottomRight.toRawBits(),
            blurBits = glassBlur.toRawBits(), refractionBits = glassRefraction.toRawBits(),
            refractionHeightBits = glassRefractionHeight.toRawBits(),
            highlightWidthBits = glassHighlightWidth.toRawBits(), highlightOpacityBits = glassHighlightOpacity.toRawBits(),
            tintArgb = tintArgb, tintOpacityBits = opacity.toRawBits(), depth = glassDepthEffect,
            dispersion = glassChromaticAberration
          )
          StaticDecorationRaster(style,
            original = { Box(materialModifier()) },
            body = { Box(materialModifier(it, withHighlight = false)) },
            highlight = { Box(it.fillMaxSize().then(HighlightElement(decorationShape, materialHighlight))) }
          )
        } else Box(materialModifier())
      }
    }
    }
  }

  private data class MenuBaseFilters(
    val brightness: Float, val radius: Float, val dialog: Boolean,
    val effect: RenderEffect?, val padding: Float
  )

  /** Color and blur are stationary in this raster epoch. Only the lens that
   * follows them depends on the live outline. Preserve the exact filter order
   * and restore its padding before constructing the next lens. */
  private fun applyMenuBaseFilters(scope: BackdropEffectScope, brightness: Float, radius: Float, dialog: Boolean) {
    val reuse = optimizeMenuEarlyFrames && menuMaterial.active && !menuHasGroupedSource
    val cached = if (reuse) menuBaseFilters else null
    if (cached != null && cached.brightness == brightness && cached.radius == radius && cached.dialog == dialog) {
      scope.renderEffect = cached.effect
      scope.padding = cached.padding
      return
    }
    if (dialog) scope.colorControls(brightness = brightness, saturation = 1.5f) else scope.vibrancy()
    scope.blur(radius)
    if (reuse) menuBaseFilters = MenuBaseFilters(brightness, radius, dialog, scope.renderEffect, scope.padding)
  }

  /** Fixed outer constraints supply capacity; the child still measures its live outline. */
  @Composable
  private fun MenuRasterLayout(epoch: MenuMaterialRasterEpoch, content: @Composable () -> Unit) {
    Layout(content = content, modifier = Modifier.fillMaxSize()) { measurables, constraints ->
      val physicalWidth = constraints.maxWidth
      val physicalHeight = constraints.maxHeight
      val child = measurables.single().measure(Constraints.fixed(
        epoch.pixels(physicalWidth), epoch.pixels(physicalHeight)))
      layout(physicalWidth, physicalHeight) {
        child.placeWithLayer(0, 0) {
          transformOrigin = TransformOrigin(0f, 0f)
          scaleX = epoch.inverseScale
          scaleY = epoch.inverseScale
          // Keep one backing even when the field becomes a plain round rect
          // and alpha reaches 1. Releasing it then reallocates at next touch.
          if (epoch.scale < 1f)
            compositingStrategy = CompositingStrategy.Offscreen
          alpha = if (optimizeMenuEarlyFrames && !menuHasGroupedSource) 1f else menuGroupOpacity
        }
        menuRasterCommittedScale = epoch.scale
        menuRasterActualWidth = child.width
        menuRasterActualHeight = child.height
        if (epoch.scale < 1f || menuRaster.forceFullResolution) menuRasterMaxViewportPixels = maxOf(menuRasterMaxViewportPixels,
          child.width.toLong() * child.height)
        menuRasterCompositionAttached = true
      }
    }
  }

  /** Fixed outer constraints supply capacity; the child still measures its live outline. */
  @Composable
  private fun DockMaterialCapacity(epoch: MenuMaterialRasterEpoch, content: @Composable (IntSize) -> Unit) {
    val menuCapacity = menuMaterialCapacity
    if (menuCapacity != IntSize.Zero) {
      content(IntSize(epoch.pixels(menuCapacity.width), epoch.pixels(menuCapacity.height)))
      return
    }
    if (materialPreset != "amPlus" || dockCompactWidth <= 0f || progressiveBlur) {
      content(IntSize.Zero)
      return
    }
    // Compose observes only entering/leaving a transition, not every spring sample.
    val reserve by remember { derivedStateOf {
      reserveAmPlusMaterial(materialPreset == "amPlus", dockCompactWidth > 0f, dockProgress)
    } }
    BoxWithConstraints(Modifier.fillMaxSize()) {
      val expandedHeight = if (dockExpandedHeight > 0f)
        with(LocalDensity.current) { dockExpandedHeight.dp.roundToPx() }.coerceIn(0, constraints.maxHeight)
        else constraints.maxHeight
      content(if (reserve) IntSize(constraints.maxWidth, expandedHeight) else IntSize.Zero)
    }
  }

  /** Interactive catalog controls reuse this host's shared capture and lifecycle. */
  @Composable
  protected open fun RenderInteractiveControl(backdrop: Backdrop): Boolean = false

  @Composable
  private fun DockMaterialLayout(epoch: MenuMaterialRasterEpoch, content: @Composable () -> Unit) {
    // Only this one Compose drawing child is measured during a morph. The RN
    // host and its labels, buttons and accessibility bounds keep fixed layout.
    // Read progress in measurement, never the root composition/drawing setup.
    val groupAlphaModifier = if (optimizeMenuEarlyFrames && !menuHasGroupedSource && menuMaterialCapacity != IntSize.Zero) {
      Modifier.drawWithContent {
        if (menuHasGroupedSource || menuGroupOpacity >= 1f) {
          drawContent()
        } else if (menuGroupOpacity > 0f) {
          // This content is clipped by MenuMorphView to the live contour.
          // Reserve that contour with an outward guard and align to small
          // buckets so a growing shape need not allocate a new size each tick.
          @Suppress("UNUSED_VARIABLE") val geometry = menuMaterialVersion
          @Suppress("UNUSED_VARIABLE") val placement = menuPlacementVersion
          val edge = 2f
          val bucket = 64f
          val left = (floor((materialOffsetX * epoch.scale - edge) / bucket) * bucket).coerceIn(0f, size.width)
          val top = (floor((materialOffsetY * epoch.scale - edge) / bucket) * bucket).coerceIn(0f, size.height)
          val right = (ceil(((materialOffsetX + materialWidth) * epoch.scale + edge) / bucket) * bucket)
            .coerceIn(left, size.width)
          val bottom = (ceil(((materialOffsetY + materialHeight) * epoch.scale + edge) / bucket) * bucket)
            .coerceIn(top, size.height)
          if (right > left && bottom > top) {
            val canvas = drawContext.canvas.nativeCanvas
            val checkpoint = canvas.saveLayerAlpha(left, top, right, bottom, (menuGroupOpacity * 255f).roundToInt())
            try { drawContent() } finally { canvas.restoreToCount(checkpoint) }
            menuBoundedAlphaDraws++
            menuBoundedAlphaMaxPixels = maxOf(menuBoundedAlphaMaxPixels,
              (right - left).toLong() * (bottom - top).toLong())
          }
        }
      }
    } else Modifier
    val contour = if (menuMaterialCapacity == IntSize.Zero || menuHasGroupedSource) Modifier
    else Modifier.drawWithContent {
      if (!clipsMenuMaterial) {
        drawContent()
      } else {
        @Suppress("UNUSED_VARIABLE") val revision = menuClipVersion
        composeView.getLocationOnScreen(menuFieldLocation)
        menuClipMatrix.setTranslate(-menuFieldLocation[0].toFloat(), -menuFieldLocation[1].toFloat())
        menuClipMatrix.postScale(epoch.scale, epoch.scale)
        menuWindowClip.transform(menuClipMatrix, menuRasterClip)
        val canvas = drawContext.canvas.nativeCanvas
        val saved = canvas.save()
        try {
          if (canvas.clipPath(menuRasterClip)) drawContent()
        } finally { canvas.restoreToCount(saved) }
      }
    }
    Layout(content = content, modifier = Modifier.fillMaxSize().then(contour).then(groupAlphaModifier)) { measurables, constraints ->
      val fullWidth = constraints.maxWidth
      val fullHeight = constraints.maxHeight
      @Suppress("UNUSED_VARIABLE") val menuVersion = menuMaterialVersion
      if (menuMaterial.active) {
        materialWidth = menuMaterial.width
        materialHeight = menuMaterial.height
        val rasterWidth = epoch.pixels(materialWidth)
        val rasterHeight = epoch.pixels(materialHeight)
        if (epoch.scale < 1f || menuRaster.forceFullResolution) {
          menuRasterMaxMaterialPixels = maxOf(menuRasterMaxMaterialPixels, rasterWidth.toLong() * rasterHeight)
          menuRasterMaxWidth = maxOf(menuRasterMaxWidth, rasterWidth)
          menuRasterMaxHeight = maxOf(menuRasterMaxHeight, rasterHeight)
          if (rasterWidth != menuRasterLastWidth || rasterHeight != menuRasterLastHeight) menuRasterSizeChanges++
          menuRasterLastWidth = rasterWidth
          menuRasterLastHeight = rasterHeight
        }
        val child = measurables.single().measure(Constraints.fixed(rasterWidth, rasterHeight))
        return@Layout layout(fullWidth, fullHeight) {
          // Pure movement re-places the existing material; it does not measure
          // the complete blur/lens subtree again once its size is unchanged.
          @Suppress("UNUSED_VARIABLE") val placementVersion = menuPlacementVersion
          materialOffsetX = menuMaterial.placementX
          materialOffsetY = menuMaterial.placementY
          val rasterX = materialOffsetX * epoch.scale
          val rasterY = materialOffsetY * epoch.scale
          val x = rasterX.roundToInt()
          val y = rasterY.roundToInt()
          // Keep the subpixel raster remainder. Rounding placement then
          // inverse scaling would move screen sampling by up to .5/r pixels.
          child.placeWithLayer(x, y) {
            translationX = rasterX - x
            translationY = rasterY - y
          }
        }
      }
      val enabled = dockCompactWidth > 0f
      val amPlus = materialPreset == "amPlus"
      val progress = if (!enabled) 0f else if (amPlus) AmPlusDockGeometry.rawProgress(dockProgress)
        else dockProgress.coerceIn(0f, 1f)
      val targetWidth = if (enabled) dockCompactWidth.dp.roundToPx().coerceIn(0, fullWidth) else fullWidth
      // The background edge may grow during collapse. Its RN host reserves
      // the larger endpoint while other controls still start at full height.
      val expandedHeight = if (enabled && dockExpandedHeight > 0f)
        dockExpandedHeight.dp.roundToPx().coerceIn(0, fullHeight) else fullHeight
      val targetHeight = if (enabled && dockCompactHeight > 0f)
        dockCompactHeight.dp.roundToPx().coerceIn(0, fullHeight) else fullHeight
      val role = if (tabsCount > 0) "navigation" else dockRole
      val rowWidth = if (dockRowWidth > 0f) dockRowWidth.dp.toPx() else fullWidth.toFloat()
      val materialWidth = (if (amPlus && enabled) {
        if (role == "mini") AmPlusDockGeometry.miniWidth(fullWidth.toFloat(), targetWidth.toFloat(), progress)
        else AmPlusDockGeometry.sideWidth(fullWidth.toFloat(), targetWidth.toFloat(), rowWidth, progress, 8f.dp.toPx(),
          navigation = role == "navigation")
      } else fullWidth + (targetWidth - fullWidth) * progress).roundToInt().coerceAtLeast(0)
      val materialHeight = (if (amPlus && enabled)
        AmPlusDockGeometry.height(expandedHeight.toFloat(), targetHeight.toFloat(), progress)
        else expandedHeight + (targetHeight - expandedHeight) * progress).roundToInt().coerceAtLeast(0)
      val offsetX = if (amPlus && enabled) AmPlusDockGeometry.left(role, fullWidth.toFloat(),
        materialWidth.toFloat(), dockCompactOffsetX.dp.toPx(), progress).roundToInt()
        else (dockCompactOffsetX.dp.toPx() * progress).roundToInt()
          .coerceIn(0, (fullWidth - materialWidth).coerceAtLeast(0))
      val offsetY = if (amPlus && enabled) AmPlusDockGeometry.top(role, fullHeight.toFloat(),
        expandedHeight.toFloat(), targetHeight.toFloat(), materialHeight.toFloat(), progress).roundToInt()
        else fullHeight - materialHeight
      val materialChanged = materialOffsetX != offsetX || materialOffsetY != offsetY ||
        this@LiquidGlassView.materialWidth != materialWidth || this@LiquidGlassView.materialHeight != materialHeight
      materialOffsetX = offsetX
      materialOffsetY = offsetY
      this@LiquidGlassView.materialWidth = materialWidth
      this@LiquidGlassView.materialHeight = materialHeight
      if (materialChanged && (progressiveBlur || preferUnblurredBackdrop)) snapshot?.onMaterialChanged()
      val child = measurables.single().measure(Constraints.fixed(materialWidth, materialHeight))
      layout(fullWidth, fullHeight) { child.place(offsetX, offsetY) }
    }
  }
}
