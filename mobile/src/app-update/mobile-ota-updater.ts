import { useSyncExternalStore } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import { parseCustomBuildTag } from '../../../src/shared/custom-build-info'
import {
  evaluateOtaManifest,
  getOtaManifestUrl,
  parseOtaManifest
} from '../../../src/shared/ota/ota-manifest'
import { OrcaOtaBundle } from '../../modules/orca-ota-bundle/src'
import { getMobileCustomBuildInfo } from './custom-build-badge-info'
import { pruneOldMobileOtaBundles, stageMobileOtaArchive } from './mobile-ota-archive'

export type MobileOtaState = {
  phase: 'idle' | 'checking' | 'downloading' | 'extracting' | 'ready' | 'base-upgrade' | 'error'
  activeShortTag: string
  activeBuildTag: string
  targetShortTag: string | null
  targetNotes: string | null
  downloadedBytes: number
  totalBytes: number
  progressPercent: number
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
  targetShortTag: null,
  targetNotes: null,
  downloadedBytes: 0,
  totalBytes: 0,
  progressPercent: 0,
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
    } catch {}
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

export async function checkMobileOtaUpdate(force = false): Promise<MobileOtaState> {
  if (inFlight) {
    return inFlight
  }
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return state
  }
  if (!force && state.lastCheckedAt && Date.now() - state.lastCheckedAt < FOREGROUND_THROTTLE_MS) {
    return state
  }
  const identity = readIdentity()
  setState({ activeShortTag: identity.activeShortTag, activeBuildTag: identity.activeBuildTag })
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
          setState({ phase: 'ready', progressPercent: 100, lastCheckedAt: Date.now() })
        } else {
          setState({
            targetShortTag: decision.manifest.shortTag,
            targetNotes: decision.manifest.notes ?? null,
            lastCheckedAt: Date.now()
          })
          await stageMobileOtaArchive({
            manifest: decision.manifest,
            otaRootDir: identity.otaRootDir,
            nativeVersionCode: identity.nativeVersionCode,
            onProgress: (patch) => setState(patch)
          })
          setState({
            phase: 'ready',
            progressPercent: 100,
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
  try {
    return OrcaOtaBundle ? OrcaOtaBundle.reloadApp() : { reloaded: false }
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
  setState({ activeShortTag: identity.activeShortTag, activeBuildTag: identity.activeBuildTag })
  setTimeout(() => {
    try {
      OrcaOtaBundle?.markBootHealthy()
      if (!inFlight) {
        const current = readIdentity()
        pruneOldMobileOtaBundles(
          current.otaRootDir || identity.otaRootDir,
          [identity.activeBuildTag, current.activeBuildTag, state.readyBuildTag].filter(
            (v): v is string => Boolean(v)
          )
        )
      }
    } catch {}
  }, HEALTHY_MARK_DELAY_MS)
  setTimeout(() => void checkMobileOtaUpdate(true), STARTUP_CHECK_DELAY_MS)
  AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      void checkMobileOtaUpdate(false)
    }
  })
}

export const getMobileOtaState = (): MobileOtaState => state
export function useMobileOtaState(): MobileOtaState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getMobileOtaState,
    getMobileOtaState
  )
}
