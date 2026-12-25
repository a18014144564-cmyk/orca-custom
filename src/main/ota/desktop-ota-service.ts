import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { parseCustomBuildTag } from '../../shared/custom-build-info'
import {
  evaluateOtaManifest,
  getOtaManifestUrl,
  parseOtaManifest,
  validateOtaBundleUrl,
  type OtaBootRecord,
  type OtaManifest
} from '../../shared/ota/ota-manifest'
import { extractTarGzToDirectory } from '../../shared/ota/ota-tar-archive'
import { readOtaResponseWithProgress } from './desktop-ota-download'

const AUTO_CHECK_DELAY_MS = 8_000
const HEALTHY_MARK_DELAY_MS = 6_000
const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000
const OTA_ROOT_DIRNAME = 'ota-bundles'

export type DesktopOtaHost = {
  getUserDataPath: () => string
  isPackaged: () => boolean
  getAppVersion: () => string
  relaunchApp: () => void
}

export type DesktopOtaStatus = {
  phase: 'idle' | 'checking' | 'downloading' | 'extracting' | 'ready' | 'base-upgrade' | 'error'
  enabled: boolean
  activeTag: string
  activeShortTag: string
  baseBuildNumber: number
  activeOtaSeq: number
  targetShortTag: string | null
  targetNotes: string | null
  downloadedBytes: number
  totalBytes: number
  progressPercent: number
  readyShortTag: string | null
  readyBuildTag: string | null
  baseUpgradeShortTag: string | null
  lastCheckedAt: number | null
  lastError: string | null
}

let host: DesktopOtaHost | null = null
let checkInFlight: Promise<DesktopOtaStatus> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let startupDone = false
let currentPhase: DesktopOtaStatus['phase'] = 'idle'
let targetShortTag: string | null = null
let targetNotes: string | null = null
let downloadedBytes = 0
let totalBytes = 0
let progressPercent = 0
let readyShortTag: string | null = null
let readyBuildTag: string | null = null
let baseUpgradeShortTag: string | null = null
let lastCheckedAt: number | null = null
let lastError: string | null = null

export function registerDesktopOtaHost(nextHost: DesktopOtaHost): void {
  host = nextHost
}

function readBakedTag(): string {
  const fromGlobal = typeof ORCA_CUSTOM_BUILD_TAG === 'string' ? ORCA_CUSTOM_BUILD_TAG.trim() : ''
  return fromGlobal || process.env.ORCA_CUSTOM_BUILD_TAG?.trim() || ''
}

function readBaseBuildInfo() {
  return {
    base: parseCustomBuildTag(process.env.ORCA_BASE_BUILD_TAG?.trim() || readBakedTag()),
    active: parseCustomBuildTag(process.env.ORCA_ACTIVE_OTA_TAG?.trim() || readBakedTag())
  }
}

function otaRootDir(): string | null {
  try {
    return host ? resolve(host.getUserDataPath(), OTA_ROOT_DIRNAME) : null
  } catch {
    return null
  }
}

function readActiveRecord(): OtaBootRecord | null {
  const root = otaRootDir()
  const file = root ? join(root, 'active.json') : null
  if (!file || !existsSync(file)) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf-8'))
    return parsed && typeof parsed === 'object' ? (parsed as OtaBootRecord) : null
  } catch {
    return null
  }
}

export function getDesktopOtaStatus(): DesktopOtaStatus {
  const { base, active } = readBaseBuildInfo()
  const activeRecord = readActiveRecord()
  const enabled = Boolean(
    host?.isPackaged() && process.env.ORCA_DISABLE_OTA !== '1' && (base?.baseBuildNumber ?? 0) > 0
  )
  return {
    phase: currentPhase,
    enabled,
    activeTag: active?.raw || base?.raw || '',
    activeShortTag: active?.shortTag || base?.shortTag || '',
    baseBuildNumber: base?.baseBuildNumber ?? 0,
    activeOtaSeq: Math.max(active?.otaSeq ?? 0, activeRecord?.otaSeq ?? 0),
    targetShortTag,
    targetNotes,
    downloadedBytes,
    totalBytes,
    progressPercent,
    readyShortTag,
    readyBuildTag,
    baseUpgradeShortTag,
    lastCheckedAt,
    lastError
  }
}

function markBootHealthyAndPrune(): void {
  const root = otaRootDir()
  if (!root) {
    return
  }
  const active = readActiveRecord()
  if (active && active.bootAttempts !== 0) {
    try {
      writeFileSync(
        join(root, 'active.json'),
        JSON.stringify({ ...active, bootAttempts: 0 }, null, 2),
        'utf-8'
      )
    } catch {}
  }
  const keep = new Set<string>()
  if (active?.bundleDir) {
    keep.add(resolve(active.bundleDir))
  }
  if (readyBuildTag) {
    keep.add(resolve(root, readyBuildTag))
  }
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const abs = resolve(root, entry.name)
      if (entry.isDirectory() && !keep.has(abs) && abs.startsWith(`${root}${sep}`)) {
        rmSync(abs, { recursive: true, force: true })
      }
    }
  } catch {}
}

async function downloadAndStageBundle(manifest: OtaManifest): Promise<void> {
  const root = otaRootDir()
  if (!root) {
    throw new Error('ota_host_unavailable')
  }
  const safeUrl = validateOtaBundleUrl(manifest.bundleUrl)
  if (!safeUrl) {
    throw new Error('ota_invalid_bundle_url')
  }
  targetShortTag = manifest.shortTag
  targetNotes = manifest.notes ?? null
  downloadedBytes = 0
  totalBytes = manifest.sizeBytes
  progressPercent = 0

  const response = await fetch(safeUrl, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`ota_download_http_${response.status}`)
  }
  const buffer = await readOtaResponseWithProgress(
    response,
    manifest.sizeBytes,
    (done, total, pct) => {
      downloadedBytes = done
      totalBytes = total
      progressPercent = pct
    }
  )
  if (manifest.sizeBytes > 0 && buffer.length !== manifest.sizeBytes) {
    throw new Error('ota_size_mismatch')
  }
  currentPhase = 'extracting'
  progressPercent = 99
  const digest = createHash('sha256').update(buffer).digest('hex').toLowerCase()
  if (digest !== manifest.sha256.toLowerCase()) {
    throw new Error('ota_sha256_mismatch')
  }

  mkdirSync(root, { recursive: true })
  const stageDir = join(root, `.staging-${manifest.buildTag}-${Date.now()}`)
  const finalDir = join(root, manifest.buildTag)
  try {
    extractTarGzToDirectory(buffer, stageDir)
    const required = [
      join(stageDir, 'out', 'main', 'main-runtime.js'),
      join(stageDir, 'out', 'preload', 'index.js'),
      join(stageDir, 'out', 'renderer', 'index.html')
    ]
    if (!required.every((filePath) => existsSync(filePath))) {
      throw new Error('ota_bundle_incomplete')
    }
    if (existsSync(finalDir)) {
      rmSync(finalDir, { recursive: true, force: true })
    }
    renameSync(stageDir, finalDir)
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true })
    throw err
  }

  const record: OtaBootRecord = {
    baseBuildNumber: manifest.baseBuildNumber,
    otaSeq: manifest.otaSeq,
    buildTag: manifest.buildTag,
    shortTag: manifest.shortTag,
    bootAttempts: 0,
    bundleDir: finalDir
  }
  writeFileSync(join(root, 'active.json'), JSON.stringify(record, null, 2), 'utf-8')
  readyShortTag = manifest.shortTag
  readyBuildTag = manifest.buildTag
  progressPercent = 100
  currentPhase = 'ready'
  lastError = null
}

export async function checkDesktopOtaUpdate(): Promise<DesktopOtaStatus> {
  if (checkInFlight) {
    return checkInFlight
  }
  const status = getDesktopOtaStatus()
  if (!status.enabled || !host) {
    return status
  }
  checkInFlight = (async () => {
    currentPhase = readyBuildTag ? 'ready' : 'checking'
    lastError = null
    try {
      const response = await fetch(getOtaManifestUrl('desktop'), { cache: 'no-store' })
      lastCheckedAt = Date.now()
      if (!response.ok) {
        currentPhase = readyBuildTag ? 'ready' : 'error'
        lastError = `HTTP ${response.status}`
        return getDesktopOtaStatus()
      }
      const manifest = parseOtaManifest(await response.json())
      const { base, active } = readBaseBuildInfo()
      const activeRecord = readActiveRecord()
      const decision = evaluateOtaManifest(manifest, {
        baseAppVersion: host.getAppVersion(),
        baseBuildNumber: base?.baseBuildNumber ?? 0,
        activeOtaSeq: Math.max(active?.otaSeq ?? 0, activeRecord?.otaSeq ?? 0)
      })
      if (decision.kind === 'base-upgrade-available') {
        baseUpgradeShortTag = decision.shortTag
        currentPhase = readyBuildTag ? 'ready' : 'base-upgrade'
      } else if (decision.kind === 'ota-available') {
        if (readyBuildTag === decision.manifest.buildTag) {
          currentPhase = 'ready'
        } else {
          currentPhase = 'downloading'
          await downloadAndStageBundle(decision.manifest)
        }
      } else if (!readyBuildTag) {
        baseUpgradeShortTag = null
        currentPhase = 'idle'
      }
    } catch (err) {
      currentPhase = readyBuildTag ? 'ready' : 'error'
      lastError = err instanceof Error ? err.message : 'ota_check_failed'
    }
    return getDesktopOtaStatus()
  })().finally(() => {
    checkInFlight = null
  })
  return checkInFlight
}

export function applyDesktopOtaUpdate(): { ok: boolean; reason?: string } {
  const active = readActiveRecord()
  if (!host || !active || active.otaSeq <= 0) {
    return { ok: false, reason: 'no_staged_update' }
  }
  host.relaunchApp()
  return { ok: true }
}

export function scheduleDesktopOtaStartup(): void {
  if (startupDone || !host?.isPackaged() || process.env.ORCA_DISABLE_OTA === '1') {
    return
  }
  startupDone = true
  setTimeout(markBootHealthyAndPrune, HEALTHY_MARK_DELAY_MS).unref?.()
  setTimeout(() => void checkDesktopOtaUpdate(), AUTO_CHECK_DELAY_MS).unref?.()
  pollTimer = setInterval(() => void checkDesktopOtaUpdate(), AUTO_CHECK_INTERVAL_MS)
  pollTimer.unref?.()
}
