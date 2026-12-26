import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { Directory, File } from 'expo-file-system'
import { createDownloadResumable } from 'expo-file-system/legacy'
import { unzipSync } from 'fflate'
import { Platform } from 'react-native'
import {
  isSafeOtaRelativePath,
  validateOtaBundleUrl,
  type OtaManifest
} from '../../../src/shared/ota/ota-manifest'
import { OrcaOtaBundle } from '../../modules/orca-ota-bundle/src'

export const toOtaFileUri = (p: string) => (p.startsWith('file://') ? p : `file://${p}`)

export function pruneOldMobileOtaBundles(
  otaRootDir: string,
  keepBuildTags: string | readonly string[]
): void {
  try {
    const dir = otaRootDir ? new Directory(toOtaFileUri(`${otaRootDir}/bundles`)) : null
    if (!dir?.exists) {
      return
    }
    const keep = new Set(
      (typeof keepBuildTags === 'string' ? [keepBuildTags] : keepBuildTags).filter(Boolean)
    )
    for (const entry of dir.list()) {
      if (entry instanceof Directory && !keep.has(entry.name)) {
        try {
          entry.delete()
        } catch {}
      }
    }
  } catch {}
}

export async function stageMobileOtaArchive(args: {
  manifest: OtaManifest
  otaRootDir: string
  nativeVersionCode: number
  onProgress: (patch: {
    phase?: 'downloading' | 'extracting'
    downloadedBytes?: number
    totalBytes?: number
    progressPercent?: number
  }) => void
}): Promise<void> {
  const { manifest, otaRootDir, nativeVersionCode, onProgress } = args
  if (!OrcaOtaBundle || !otaRootDir) {
    throw new Error('ota_native_unavailable')
  }
  const safeUrl = validateOtaBundleUrl(manifest.bundleUrl)
  if (!safeUrl) {
    throw new Error('ota_invalid_bundle_url')
  }
  const zipUri = toOtaFileUri(`${otaRootDir}/tmp-${manifest.buildTag}.zip`)
  new Directory(toOtaFileUri(otaRootDir)).create({ intermediates: true, idempotent: true })
  const zipFile = new File(zipUri)
  if (zipFile.exists) {
    zipFile.delete()
  }

  let lastProgressAt = 0
  onProgress({
    phase: 'downloading',
    downloadedBytes: 0,
    totalBytes: manifest.sizeBytes,
    progressPercent: 0
  })

  try {
    const dl = createDownloadResumable(safeUrl, zipUri, {}, (prog) => {
      const now = Date.now()
      const total =
        prog.totalBytesExpectedToWrite > 0 ? prog.totalBytesExpectedToWrite : manifest.sizeBytes
      const done = Math.max(0, prog.totalBytesWritten)
      const pct = total > 0 ? Math.min(98, Math.round((done / total) * 98)) : 50
      if (now - lastProgressAt >= 120 || pct >= 98) {
        lastProgressAt = now
        onProgress({ downloadedBytes: done, totalBytes: total, progressPercent: pct })
      }
    })
    const dlResult = await dl.downloadAsync()
    if (!dlResult || dlResult.status < 200 || dlResult.status >= 300) {
      throw new Error(`HTTP ${dlResult?.status ?? 0}`)
    }
    onProgress({ phase: 'extracting', progressPercent: 99 })
    const bytes = await new File(dlResult.uri).bytes()
    if (manifest.sizeBytes > 0 && bytes.byteLength !== manifest.sizeBytes) {
      throw new Error('ota_size_mismatch')
    }
    if (bytesToHex(sha256(bytes)).toLowerCase() !== manifest.sha256.toLowerCase()) {
      throw new Error('ota_sha256_mismatch')
    }

    const entries = unzipSync(bytes)
    const expectedEntry = Platform.OS === 'ios' ? 'main.jsbundle' : 'index.android.bundle'
    const bundleDirAbs = `${otaRootDir}/bundles/${manifest.buildTag}`
    const bundleDir = new Directory(toOtaFileUri(bundleDirAbs))
    if (bundleDir.exists) {
      bundleDir.delete()
    }
    bundleDir.create({ intermediates: true, idempotent: true })

    let foundEntry = false
    for (const [rawName, data] of Object.entries(entries)) {
      const clean = rawName.replace(/\\/g, '/').replace(/^\.\//, '')
      if (!clean || clean.endsWith('/')) {
        continue
      }
      if (!isSafeOtaRelativePath(clean)) {
        bundleDir.delete()
        throw new Error('ota_unsafe_archive_path')
      }
      const targetFile = new File(toOtaFileUri(`${bundleDirAbs}/${clean}`))
      targetFile.create({ intermediates: true, overwrite: true })
      await targetFile.write(data)
      if (clean === expectedEntry) {
        foundEntry = true
      }
    }
    if (!foundEntry) {
      bundleDir.delete()
      throw new Error('ota_bundle_missing_entry')
    }

    OrcaOtaBundle.stageBundle(
      JSON.stringify({
        baseVersionCode: nativeVersionCode,
        baseBuildNumber: manifest.baseBuildNumber,
        otaSeq: manifest.otaSeq,
        buildTag: manifest.buildTag,
        shortTag: manifest.shortTag,
        bootAttempts: 0,
        bundlePath: `${bundleDirAbs}/${expectedEntry}`
      })
    )
  } finally {
    try {
      const leftover = new File(zipUri)
      if (leftover.exists) {
        leftover.delete()
      }
    } catch {}
  }
}
