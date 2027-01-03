package expo.modules.applocale

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Read the installed manifest, so over-the-air code can never disable an
 * entry point on an older binary. Only offer changes when Android can commit
 * all of the component states together. MainActivity stays enabled. */
class LauncherIconModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  @Suppress("DEPRECATION")
  private fun icons(): Map<String, ComponentName> {
    if (Build.VERSION.SDK_INT < 33) return emptyMap()
    val pkg = context.packageName
    val prefix = "$pkg.RenaIcon"
    val query = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg)
    return context.packageManager.queryIntentActivities(query, PackageManager.MATCH_DISABLED_COMPONENTS)
      .map { it.activityInfo }
      .filter { it.packageName == pkg && it.name.startsWith(prefix) && it.targetActivity == "$pkg.MainActivity" }
      .associate { it.name.removePrefix(prefix) to ComponentName(pkg, it.name) }
  }

  private fun active(): String? {
    val list = icons()
    val pm = context.packageManager
    return list.keys.singleOrNull { id ->
      when (pm.getComponentEnabledSetting(list.getValue(id))) {
        PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> id == "Classic"
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
        else -> false
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("LauncherIcon")
    Function("current") { runCatching { active() }.getOrNull() }
    AsyncFunction("select") { id: String ->
      if (Build.VERSION.SDK_INT < 33) return@AsyncFunction false
      runCatching {
        val list = icons()
        if ("Classic" !in list || id !in list) return@runCatching false
        context.packageManager.setComponentEnabledSettings(list.map { (name, component) ->
          val state = when {
            id == "Classic" -> PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
            name == id -> PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            else -> PackageManager.COMPONENT_ENABLED_STATE_DISABLED
          }
          PackageManager.ComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
        })
        active() == id
      }.getOrDefault(false)
    }
  }
}
