package expo.modules.orcaotabundle

import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactNativeHostHandler

class OrcaOtaBundlePackage : Package {
  override fun createReactNativeHostHandlers(context: Context): List<ReactNativeHostHandler> {
    return listOf(
      object : ReactNativeHostHandler {
        override fun getJSBundleFile(useDeveloperSupport: Boolean): String? {
          if (useDeveloperSupport) {
            return null
          }
          return OrcaOtaBundleStore.consumeBundleFileForBoot(context)
        }
      }
    )
  }
}
