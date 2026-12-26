package expo.modules.orcaotabundle

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONObject
import java.io.File

internal object OrcaOtaBundleStore {
  private const val MAX_BOOT_ATTEMPTS = 3
  private const val ROOT_DIR_NAME = "orca-ota"
  private const val BUNDLES_DIR_NAME = "bundles"
  private const val ACTIVE_FILE_NAME = "active.json"
  private val bootLock = Any()
  @Volatile private var bootResolved = false
  @Volatile private var cachedBootFile: String? = null

  fun rootDir(context: Context): File = File(context.filesDir, ROOT_DIR_NAME)

  fun bundlesDir(context: Context): File = File(rootDir(context), BUNDLES_DIR_NAME)

  fun activeFile(context: Context): File = File(rootDir(context), ACTIVE_FILE_NAME)

  fun nativeVersionCode(context: Context): Long {
    val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.packageManager.getPackageInfo(
        context.packageName,
        PackageManager.PackageInfoFlags.of(0)
      )
    } else {
      @Suppress("DEPRECATION")
      context.packageManager.getPackageInfo(context.packageName, 0)
    }
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      pkgInfo.longVersionCode
    } else {
      @Suppress("DEPRECATION")
      pkgInfo.versionCode.toLong()
    }
  }

  private fun readJson(context: Context): JSONObject? {
    val file = activeFile(context)
    if (!file.isFile) {
      return null
    }
    return try {
      JSONObject(file.readText(Charsets.UTF_8))
    } catch (_: Throwable) {
      null
    }
  }

  fun clearActive(context: Context) {
    try {
      activeFile(context).delete()
    } catch (_: Throwable) {
      // Ignore cleanup errors.
    }
    synchronized(bootLock) {
      bootResolved = false
      cachedBootFile = null
    }
  }

  fun stageBundle(context: Context, activeJson: String) {
    val root = rootDir(context)
    if (!root.exists()) {
      root.mkdirs()
    }
    activeFile(context).writeText(activeJson, Charsets.UTF_8)
    synchronized(bootLock) {
      bootResolved = false
      cachedBootFile = null
    }
  }

  fun markBootHealthy(context: Context) {
    val json = readJson(context) ?: return
    if (json.optInt("bootAttempts", 0) == 0) {
      return
    }
    json.put("bootAttempts", 0)
    try {
      activeFile(context).writeText(json.toString(), Charsets.UTF_8)
    } catch (_: Throwable) {
      // Ignore write failures.
    }
  }

  fun resolveActiveInfo(context: Context): Map<String, Any> {
    val json = readJson(context)
    return mapOf(
      "activeBuildTag" to (json?.optString("buildTag", "") ?: ""),
      "activeOtaSeq" to (json?.optInt("otaSeq", 0) ?: 0),
      "nativeVersionCode" to nativeVersionCode(context).toDouble(),
      "otaRootDir" to rootDir(context).absolutePath
    )
  }

  /** Returns the staged JS bundle path if valid, incrementing bootAttempts once per process boot. */
  fun consumeBundleFileForBoot(context: Context): String? {
    synchronized(bootLock) {
      if (bootResolved) {
        return cachedBootFile
      }
      bootResolved = true
      cachedBootFile = resolveAndConsumeForBootLocked(context)
      return cachedBootFile
    }
  }

  private fun resolveAndConsumeForBootLocked(context: Context): String? {
    val json = readJson(context) ?: return null
    val baseVersionCode = json.optLong("baseVersionCode", -1L)
    val otaSeq = json.optInt("otaSeq", 0)
    val attempts = json.optInt("bootAttempts", 0).coerceAtLeast(0)
    val bundlePath = json.optString("bundlePath", "")
    if (
      baseVersionCode != nativeVersionCode(context) ||
      otaSeq <= 0 ||
      attempts >= MAX_BOOT_ATTEMPTS ||
      bundlePath.isEmpty()
    ) {
      try {
        activeFile(context).delete()
      } catch (_: Throwable) {
      }
      return null
    }
    val allowedRoot = bundlesDir(context).canonicalFile
    val candidate = File(bundlePath).canonicalFile
    val inside = candidate.path.startsWith(allowedRoot.path + File.separator)
    if (!inside || !candidate.isFile) {
      try {
        activeFile(context).delete()
      } catch (_: Throwable) {
      }
      return null
    }
    json.put("bootAttempts", attempts + 1)
    try {
      activeFile(context).writeText(json.toString(), Charsets.UTF_8)
    } catch (_: Throwable) {
      return null
    }
    return candidate.absolutePath
  }
}
