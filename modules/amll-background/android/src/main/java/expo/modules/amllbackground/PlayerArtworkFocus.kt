package expo.modules.amllbackground

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.Rect
import android.media.FaceDetector
import android.net.Uri
import android.os.Build
import java.io.File
import kotlin.math.roundToInt

/** Decode a thumbnail from an already cached image. No network or face data leaves the device. */
internal object PlayerArtworkFocus {
  fun read(context: Context, localUri: String): Map<String, Double>? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null
    val uri = Uri.parse(localUri)
    val input = when (uri.scheme) {
      "file" -> ImageDecoder.createSource(File(uri.path ?: return null))
      "content" -> ImageDecoder.createSource(context.contentResolver, uri)
      else -> return null
    }
    val decoded = try {
      ImageDecoder.decodeBitmap(input) { decoder, info, _ ->
        val width = info.size.width
        val height = info.size.height
        require(width in 1..32768 && height in 1..32768)
        val scale = minOf(1.0, 192.0 / maxOf(width, height))
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetSize((width * scale).roundToInt().coerceAtLeast(1),
          (height * scale).roundToInt().coerceAtLeast(1))
      }
    } catch (_: Exception) { return null }
    try {
      if (decoded.width < 32 || decoded.height < 32) return null
      val width = decoded.width - decoded.width % 2
      val height = decoded.height
      val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.RGB_565)
      try {
        Canvas(bitmap).drawBitmap(decoded, null, Rect(0, 0, width, height), Paint(Paint.FILTER_BITMAP_FLAG))
        val faces = arrayOfNulls<FaceDetector.Face>(4)
        FaceDetector(width, height, faces.size).findFaces(bitmap, faces)
        val face = faces.filterNotNull().filter { it.confidence() >= 0.4f && it.eyesDistance() >= 6f }
          .maxByOrNull { it.confidence() * it.eyesDistance() } ?: return null
        val center = PointF()
        face.getMidPoint(center)
        return mapOf(
          "x" to (center.x / width).toDouble().coerceIn(0.0, 1.0),
          "y" to (center.y / height).toDouble().coerceIn(0.0, 1.0),
          "aspect" to width.toDouble() / height,
        )
      } catch (_: Exception) { return null } finally { bitmap.recycle() }
    } finally { decoded.recycle() }
  }
}
