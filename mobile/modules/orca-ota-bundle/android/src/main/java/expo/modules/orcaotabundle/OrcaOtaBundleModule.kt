package expo.modules.orcaotabundle

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class OrcaOtaBundleModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OrcaOtaBundle")

    Function("getActiveInfo") {
      val context = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      OrcaOtaBundleStore.resolveActiveInfo(context)
    }

    Function("stageBundle") { activeJson: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      OrcaOtaBundleStore.stageBundle(context, activeJson)
    }

    Function("clearActiveBundle") {
      val context = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      OrcaOtaBundleStore.clearActive(context)
    }

    Function("markBootHealthy") {
      val context = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      OrcaOtaBundleStore.markBootHealthy(context)
    }

    Function("reloadApp") {
      val context = appContext.reactContext ?: return@Function mapOf("reloaded" to false)
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?: return@Function mapOf("reloaded" to false)
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
      context.startActivity(launch)
      Runtime.getRuntime().exit(0)
      mapOf("reloaded" to true)
    }
  }
}
