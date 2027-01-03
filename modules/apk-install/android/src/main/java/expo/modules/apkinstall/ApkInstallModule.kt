package expo.modules.apkinstall

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.ZipFile

/**
 * Handing a downloaded APK to Android's package installer.
 *
 * The app updates itself from its GitHub releases, and installing is the one
 * step JS cannot do: it needs a content:// the installer is allowed to read
 * (a file:// has thrown `FileUriExposedException` since Nougat) and the
 * "install unknown apps" toggle, which lives in the system's settings and is
 * per app.
 *
 * Nothing here installs anything by itself. `install` opens the system's own
 * installer, which shows what it is about to do and asks; the user can still
 * say no there. The permission behind it, `REQUEST_INSTALL_PACKAGES`, is
 * declared in this module's manifest and is useless until that toggle is on,
 * which is why it is never asked for until somebody presses Update.
 */
class ApkInstallModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  private data class Verified(val apk: File, val bytes: Long, val modified: Long)
  private val verified = AtomicReference<Verified?>(null)

  private fun updateFile(fileUri: String): File {
    val uri = Uri.parse(fileUri)
    require(uri.scheme == "file" && uri.authority.isNullOrEmpty())
    val apk = File(requireNotNull(uri.path)).canonicalFile
    require(apk.parentFile == File(context.cacheDir, "updates").canonicalFile)
    require(apk.isFile && apk.extension.equals("apk", ignoreCase = true))
    return apk
  }

  @Suppress("DEPRECATION")
  private fun verifyPackage(apk: File, version: String, digest: String, size: Double): Verified {
    val before = Verified(apk, apk.length(), apk.lastModified())
    require(size > 0 && before.bytes.toDouble() == size)
    require(Regex("[0-9a-f]{64}").matches(digest))
    val hash = MessageDigest.getInstance("SHA-256")
    apk.inputStream().buffered().use { input ->
      val buffer = ByteArray(128 * 1024)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        hash.update(buffer, 0, n)
      }
    }
    require(hash.digest().joinToString("") { "%02x".format(it) } == digest)
    val pm = context.packageManager
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
      PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val ours = pm.getPackageInfo(context.packageName, flags)
    val candidate = requireNotNull(pm.getPackageArchiveInfo(apk.path, flags))
    require(candidate.packageName == context.packageName && candidate.versionName == version)
    require(PackageInfoCompat.getLongVersionCode(candidate) > PackageInfoCompat.getLongVersionCode(ours))
    fun signers(info: PackageInfo) = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
      info.signingInfo?.apkContentsSigners.orEmpty().toSet() else info.signatures.orEmpty().toSet()
    val trusted = signers(ours)
    require(trusted.isNotEmpty() && signers(candidate) == trusted)
    ZipFile(apk).use { zip ->
      require(Build.SUPPORTED_ABIS.any { abi -> zip.getEntry("lib/" + abi + "/libreactnative.so") != null })
    }
    require(before.bytes == apk.length() && before.modified == apk.lastModified())
    return before
  }

  override fun definition() = ModuleDefinition {
    Name("ApkInstall")

    // Hash and parse the archive off the UI thread, never just trust its file name.
    AsyncFunction("verify") { fileUri: String, version: String, digest: String, bytes: Double ->
      verified.set(null)
      runCatching {
        verified.set(verifyPackage(updateFile(fileUri), version, digest, bytes))
        true
      }.getOrDefault(false)
    }

    /**
     * May the app install packages right now? Below Oreo the toggle is
     * device-wide rather than per app, and an app holding the permission could
     * always go ahead, so there is nothing to ask for there.
     */
    Function("canInstall") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Function true
      runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)
    }

    /**
     * Opens the system screen with this app's "install unknown apps" toggle.
     * Falls back to the app's details screen on a device that hides the first
     * one. Returns whether anything could be opened.
     */
    Function("openInstallSettings") {
      val ours = Uri.fromParts("package", context.packageName, null)
      val screens = buildList {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          add(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, ours))
        }
        add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, ours))
      }
      screens.any { intent ->
        runCatching {
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(intent)
        }.isSuccess
      }
    }

    /**
     * Opens the installer on the APK at `fileUri` (the `file://` that
     * expo-file-system hands back). Returns false if the file is not there or
     * no installer answered, which is all JS needs to know to fall back to the
     * release page.
     */
    Function("install") { fileUri: String ->
      runCatching {
        val ticket = requireNotNull(verified.getAndSet(null))
        val apk = updateFile(fileUri)
        require(ticket == Verified(apk, apk.length(), apk.lastModified()))
        val shared = FileProvider.getUriForFile(
          context,
          "${context.packageName}.apkprovider",
          apk,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(shared, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
      }.getOrDefault(false)
    }
  }
}
