package expo.modules.localhttp

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.SystemClock
import android.util.LruCache
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Semaphore
import kotlin.math.roundToInt

/** Converts only the artwork registered by the current cast. Audio still streams unchanged. */
internal class CastThumbnails(private val context: Context) {
  private val cache = LruCache<String, ByteArray>(24)
  private val workers = Semaphore(2)

  fun clear() = cache.evictAll()

  fun read(source: String): ByteArray? {
    cache.get(source)?.let { return it }
    if (!workers.tryAcquire()) return null
    return try {
      val bytes = readSource(source) ?: return null
      createJpeg(bytes)?.also { cache.put(source, it) }
    } catch (_: Exception) {
      null
    } finally {
      workers.release()
    }
  }

  private fun readSource(source: String): ByteArray? {
    val uri = Uri.parse(source)
    if (uri.scheme == "content" || uri.scheme == "file") {
      return context.contentResolver.openInputStream(uri)?.use(::readBounded)
    }
    if (uri.scheme != "http" && uri.scheme != "https") return null
    val connection = URL(source).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = TIMEOUT_MS
      connection.readTimeout = TIMEOUT_MS
      // Only fetch the URL registered by the app, without following a redirect to another host.
      connection.instanceFollowRedirects = false
      if (connection.responseCode != 200 || connection.contentLength > MAX_ENCODED_BYTES) return null
      return connection.inputStream.use(::readBounded)
    } finally {
      connection.disconnect()
    }
  }

  private fun readBounded(stream: InputStream): ByteArray? {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    val end = SystemClock.elapsedRealtime() + TIMEOUT_MS
    while (SystemClock.elapsedRealtime() <= end) {
      val count = stream.read(buffer)
      if (count < 0) return output.toByteArray()
      if (output.size() + count > MAX_ENCODED_BYTES) return null
      output.write(buffer, 0, count)
    }
    return null
  }

  private fun createJpeg(bytes: ByteArray): ByteArray? {
    val dimensions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, dimensions)
    if (dimensions.outWidth <= 0 || dimensions.outHeight <= 0) return null
    var sample = 1
    val longest = maxOf(dimensions.outWidth, dimensions.outHeight)
    while (longest / sample > EDGE * 2) sample *= 2
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size,
      BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
    try {
      val scale = minOf(1f, EDGE.toFloat() / maxOf(bitmap.width, bitmap.height))
      val thumbnail = if (scale == 1f) bitmap else Bitmap.createScaledBitmap(bitmap,
        (bitmap.width * scale).roundToInt().coerceAtLeast(1),
        (bitmap.height * scale).roundToInt().coerceAtLeast(1), true)
      try {
        val output = ByteArrayOutputStream()
        return if (thumbnail.compress(Bitmap.CompressFormat.JPEG, 85, output)) output.toByteArray() else null
      } finally {
        if (thumbnail !== bitmap) thumbnail.recycle()
      }
    } finally {
      bitmap.recycle()
    }
  }

  private companion object {
    const val EDGE = 160
    const val MAX_ENCODED_BYTES = 4 * 1024 * 1024
    const val TIMEOUT_MS = 4000
  }
}
