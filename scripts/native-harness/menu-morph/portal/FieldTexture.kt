package expo.modules.liquidglass.menumotion

import android.graphics.RuntimeShader

/** Texture uploads are GPU-only; lifecycle decisions use the real Portal. */
internal class GlassFieldTexture {
  var updates = 0
  fun update(field: GlassGaussianField?) { updates++ }
  fun bind(shader: RuntimeShader) = Unit
  fun release() = Unit
}
