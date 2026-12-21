package expo.modules.listeningtools

import android.content.ContentResolver
import android.content.res.AssetFileDescriptor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.system.Os
import android.system.OsConstants
import expo.modules.kotlin.sharedobjects.SharedObject
import java.io.File

/** One seekable, read-only descriptor for the positional reads of one tag parse. */
internal class LocalTagFile private constructor(
  asset: AssetFileDescriptor,
  private val assetLength: Long?
) : SharedObject() {
  private var asset: AssetFileDescriptor? = asset
  val size: Double? = assetLength?.toDouble()

  @Synchronized
  fun read(position: Double, length: Int): ByteArray {
    val source = checkNotNull(asset) { "Tag file is closed" }
    require(position >= 0 && position <= 9_007_199_254_740_991.0 && position % 1 == 0.0) { "Invalid tag offset" }
    require(length in 0..MAX_TAG_READ) { "Invalid tag read length" }
    val offset = position.toLong()
    val limit = assetLength?.let { (it - offset).coerceIn(0, length.toLong()).toInt() } ?: length
    if (limit == 0) return ByteArray(0)

    val bytes = ByteArray(limit)
    val start = Math.addExact(source.startOffset, offset)
    var total = 0
    while (total < bytes.size) {
      val count = Os.pread(source.fileDescriptor, bytes, total, bytes.size - total, Math.addExact(start, total.toLong()))
      if (count <= 0) break
      total += count
    }
    return if (total == bytes.size) bytes else bytes.copyOf(total)
  }

  @Synchronized
  fun close() {
    val source = asset ?: return
    asset = null
    source.close()
  }

  override fun sharedObjectDidRelease() {
    runCatching { close() }
  }

  companion object {
    private const val MAX_TAG_READ = 2_500_000

    fun open(resolver: ContentResolver, uri: Uri): LocalTagFile? {
      val source = when (uri.scheme) {
        ContentResolver.SCHEME_FILE -> {
          if (!uri.host.isNullOrEmpty()) return null
          val file = File(uri.path ?: return null)
          if (!file.isFile) return null
          AssetFileDescriptor(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY), 0, AssetFileDescriptor.UNKNOWN_LENGTH)
        }
        ContentResolver.SCHEME_CONTENT -> resolver.openAssetFileDescriptor(uri, "r") ?: return null
        else -> return null
      }

      try {
        val fd = source.fileDescriptor
        // Pipe-backed providers can be read by the legacy stream path.
        Os.lseek(fd, 0, OsConstants.SEEK_CUR)
        val length = source.declaredLength.takeIf { it >= 0 }
          ?: source.parcelFileDescriptor.statSize.takeIf { it > source.startOffset }?.minus(source.startOffset)
        return LocalTagFile(source, length)
      } catch (error: Exception) {
        runCatching { source.close() }
        throw error
      }
    }
  }
}
