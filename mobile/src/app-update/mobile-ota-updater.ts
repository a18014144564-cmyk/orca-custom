import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { Directory, File } from 'expo-file-system'
import { unzipSync } from 'fflate'
import { useSyncExternalStore } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import { parseCustomBuildTag } from '../../../src/shared/custom-build-info'
import {
  evaluateOtaManifest,
  getOtaManifestUrl,
  isSafeOtaRelativePath,
  parseOtaManifest,
  validateOtaBundleUrl,
  type OtaManifest
} from '../../../src/shared/ota/ota-manifest'
import { OrcaOtaBundle } from '../../modules/orca-ota-bundle/src'
import { getMobileCustomBuildInfo } from './custom-build-badge-info'

export type MobileOtaState = {
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'base-upgrade' | 'error'
  activeShortTag: string
  activeBuildTag: string
  readyShortTag: string | null
  readyBuildTag: string | null
  baseUpgradeShortTag: string | null
  lastError: string | null
  lastCheckedAt: number | null
}

const LATEST_INSTALLER_URL = {
  android: 'https://orca-dl.paiban.pw/latest/orca-reset-android-latest.apk',
  ios: 'https://orca-dl.paiban.pw/latest/orca-reset-ios-latest.ipa'
} as const
const STARTUP_CHECK_DELAY_MS = 4_000
const HEALTHY_MARK_DELAY_MS = 5_000
const FOREGROUND_THROTTLE_MS = 60_000
const listeners = new Set<() => void>()
let started = false
let inFlight: Promise<MobileOtaState> | null = null
let state: MobileOtaState = {
  phase: 'idle',
  activeShortTag: '',
  activeBuildTag: '',
  readyShortTag: null,
  readyBuildTag: null,
  baseUpgradeShortTag: null,
  lastError: null,
  lastCheckedAt: null
}
const setState = (patch: Partial<MobileOtaState>) => {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}
const toFileUri = (absPath: string) =>
  absPath.startsWith('file://') ? absPath : `file://${absPath}`

function readIdentity() {
  const baseInfo = getMobileCustomBuildInfo()
  let nativeVersionCode = 0
  let activeBuildTag = baseInfo?.raw ?? ''
  let activeOtaSeq = baseInfo?.otaSeq ?? 0
  let otaRootDir = ''
  if (OrcaOtaBundle) {
    try {
      const native = OrcaOtaBundle.getActiveInfo()
      nativeVersionCode = native.nativeVersionCode
      otaRootDir = native.otaRootDir
      if (native.activeBuildTag) {
        activeBuildTag = native.activeBuildTag
      }
      if (native.activeOtaSeq > activeOtaSeq) {
        activeOtaSeq = native.activeOtaSeq
      }
    } catch {
      // Ignore native query errors on older binaries.
    }
  }
  const activeParsed = parseCustomBuildTag(activeBuildTag)
  return {
    baseBuildNumber: baseInfo?.baseBuildNumber ?? 0,
    baseAppVersion: String(baseInfo?.baseBuildNumber ?? 0),
    activeOtaSeq,
    activeBuildTag: activeParsed?.raw ?? activeBuildTag,
    activeShortTag: activeParsed?.shortTag ?? baseInfo?.shortTag ?? '',
    nativeVersionCode,
    otaRootDir
  }
}

function pruneOldBundles(otaRootDir: string, keepBuildTag: string): void {
  try {
    const dir = otaRootDir ? new Directory(toFileUri(`${otaRootDir}/bundles`)) : null
    if (!dir?.exists) {
      return
    }
    for (const entry of dir.list()) {
      if (entry instanceof Directory && entry.name !== keepBuildTag) {
        try {
          entry.delete()
        } catch {}
      }
    }
  } catch {}
}

async function stageMobileOtaArchive(
  manifest: OtaManifest,
  otaRootDir: string,
  nativeVersionCode: number
): Promise<void> {
  if (!OrcaOtaBundle || !otaRootDir) {
    throw new Error('ota_native_unavailable')
  }
  const safeUrl = validateOtaBundleUrl(manifest.bundleUrl)
  if (!safeUrl) {
    throw new Error('ota_invalid_bundle_url')
  }
  const response = await fetch(safeUrl, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (manifest.sizeBytes > 0 && bytes.byteLength !== manifest.sizeBytes) {
    throw new Error('ota_size_mismatch')
  }
  const digest = bytesToHex(sha256(bytes)).toLowerCase()
  if (digest !== manifest.sha256.toLowerCase()) {
    throw new Error('ota_sha256_mismatch')
  }

  const entries = unzipSync(bytes)
  const expectedEntry = Platform.OS === 'ios' ? 'main.jsbundle' : 'index.android.bundle'
  const bundleDirAbs = `${otaRootDir}/bundles/${manifest.buildTag}`
  const bundleDir = new Directory(toFileUri(bundleDirAbs))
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
    const targetFile = new File(toFileUri(`${bundleDirAbs}/${clean}`))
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
}

export async function checkMobileOtaUpdate(force = false): Promise<MobileOtaState> {
  if (inFlight) {
    return inFlight
  }
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return state
  }
  const now = Date.now()
  if (!force && state.lastCheckedAt && now - state.lastCheckedAt < FOREGROUND_THROTTLE_MS) {
    return state
  }
  const identity = readIdentity()
  setState({
    activeShortTag: identity.activeShortTag,
    activeBuildTag: identity.activeBuildTag
  })
  if (!OrcaOtaBundle || identity.baseBuildNumber <= 0) {
    return state
  }
  inFlight = (async () => {
    setState({ phase: state.readyBuildTag ? 'ready' : 'checking', lastError: null })
    try {
      const response = await fetch(getOtaManifestUrl(Platform.OS as 'android' | 'ios'), {
        cache: 'no-store'
      })
      if (!response.ok) {
        setState({
          phase: state.readyBuildTag ? 'ready' : 'error',
          lastCheckedAt: Date.now(),
          lastError: `HTTP ${response.status}`
        })
        return state
      }
      const manifest = parseOtaManifest(await response.json())
      const decision = evaluateOtaManifest(manifest, {
        baseAppVersion: manifest?.baseAppVersion ?? identity.baseAppVersion,
        baseBuildNumber: identity.baseBuildNumber,
        activeOtaSeq: identity.activeOtaSeq
      })
      if (decision.kind === 'base-upgrade-available') {
        setState({
          phase: state.readyBuildTag ? 'ready' : 'base-upgrade',
          baseUpgradeShortTag: decision.shortTag,
          lastCheckedAt: Date.now()
        })
      } else if (decision.kind === 'ota-available') {
        if (state.readyBuildTag === decision.manifest.buildTag) {
          setState({ phase: 'ready', lastCheckedAt: Date.now() })
        } else {
          setState({ phase: 'downloading', lastCheckedAt: Date.now() })
          await stageMobileOtaArchive(
            decision.manifest,
            identity.otaRootDir,
            identity.nativeVersionCode
          )
          setState({
            phase: 'ready',
            readyBuildTag: decision.manifest.buildTag,
            readyShortTag: decision.manifest.shortTag,
            lastError: null
          })
        }
      } else {
        setState({
          phase: state.readyBuildTag ? 'ready' : 'idle',
          baseUpgradeShortTag: null,
          lastCheckedAt: Date.now()
        })
      }
    } catch (err) {
      setState({
        phase: state.readyBuildTag ? 'ready' : 'error',
        lastCheckedAt: Date.now(),
        lastError: err instanceof Error ? err.message : 'ota_check_failed'
      })
    }
    return state
  })().finally(() => {
    inFlight = null
  })
  return inFlight
}

export function applyMobileOtaUpdate(): { reloaded: boolean } {
  if (!OrcaOtaBundle) {
    return { reloaded: false }
  }
  try {
    return OrcaOtaBundle.reloadApp()
  } catch {
    return { reloaded: false }
  }
}

export function openMobileBaseInstaller(): void {
  const url = Platform.OS === 'ios' ? LATEST_INSTALLER_URL.ios : LATEST_INSTALLER_URL.android
  void Linking.openURL(url).catch(() => undefined)
}

export function startMobileOtaLifecycle(): void {
  if (started || (Platform.OS !== 'android' && Platform.OS !== 'ios')) {
    return
  }
  started = true
  const identity = readIdentity()
  setState({
    activeShortTag: identity.activeShortTag,
    activeBuildTag: identity.activeBuildTag
  })
  setTimeout(() => {
    try {
      OrcaOtaBundle?.markBootHealthy()
      pruneOldBundles(identity.otaRootDir, identity.activeBuildTag)
    } catch {
      // Ignore native errors.
    }
  }, HEALTHY_MARK_DELAY_MS)
  setTimeout(() => {
    void checkMobileOtaUpdate(true)
  }, STARTUP_CHECK_DELAY_MS)
  AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      void checkMobileOtaUpdate(false)
    }
  })
}

export function getMobileOtaState(): MobileOtaState {
  return state
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useMobileOtaState(): MobileOtaState {
  return useSyncExternalStore(subscribe, getMobileOtaState, getMobileOtaState)
}
