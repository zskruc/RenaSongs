package expo.modules.liquidglass

import android.content.Context
import android.graphics.Outline
import android.view.View
import android.view.ViewOutlineProvider
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import com.swmansion.rnscreens.Screen
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/** Material caches the first nested scrolling child in onLayoutChild. Anchor it
 * on the grabber while collapsed so body drags belong to the sheet. With no
 * anchor, a quick swipe can leave the grabber before it clears touch slop.
 * At full height hand off to the existing list without replacing its parent. */
class CommentSheetGripView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), ReactPointerEventsView {
  override val pointerEvents: PointerEvents get() = PointerEvents.NONE

  // The default Material outline is a path with two rounded corners.
  // Use a hardware round-rect clip instead. Its lower arc sits outside
  // the screen, leaving the visible bottom corners square.
  private val sheetOutline = object : ViewOutlineProvider() {
    override fun getOutline(view: View, outline: Outline) {
      val screen = view as Screen
      val radius = PixelUtil.toPixelFromDIP(screen.sheetCornerRadius).coerceAtLeast(0f)
      outline.setRoundRect(0, 0, view.width, view.height + kotlin.math.ceil(radius).toInt(), radius)
    }
  }
  private var host: Screen? = null
  private var originalOutline: ViewOutlineProvider? = null

  fun setCollapsed(collapsed: Boolean) {
    if (isNestedScrollingEnabled == collapsed) return
    isNestedScrollingEnabled = collapsed
    if (isAttachedToWindow) updateSheet()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    var ancestor = parent
    while (ancestor != null && ancestor !is Screen) ancestor = ancestor.parent
    val screen = ancestor as? Screen ?: return
    host = screen
    if (screen.clipToOutline) {
      originalOutline = screen.outlineProvider
      screen.outlineProvider = sheetOutline
    }
    updateSheet()
  }

  override fun onDetachedFromWindow() {
    host?.let { if (it.outlineProvider === sheetOutline) it.outlineProvider = originalOutline }
    originalOutline = null
    host = null
    super.onDetachedFromWindow()
  }

  private fun updateSheet() {
    // React layouts stop below the CoordinatorLayout. Ask for a single
    // native layout on attachment and each settled detent, never per frame.
    host?.parent?.requestLayout()
  }
}
