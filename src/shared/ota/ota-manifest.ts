export const ORCA_OTA_BASE_URL = 'https://orca-dl.paiban.pw/ota'
export const ORCA_OTA_MAX_BOOT_ATTEMPTS = 2
export const ORCA_OTA_BASE_RELEASE_MANIFEST_URL = `${ORCA_OTA_BASE_URL}/base-release.json`

export type OtaPlatform = 'desktop' | 'android' | 'ios'

export type OtaManifest = {
  schemaVersion: 1
  platform: OtaPlatform
  baseAppVersion: string
  baseBuildNumber: number
  otaSeq: number
  buildTag: string
  shortTag: string
  commit: string
  publishedAt: string
  notes?: string
  bundleUrl: string
  sha256: string
  sizeBytes: number
}

export type OtaInstalledIdentity = {
  baseAppVersion: string
  baseBuildNumber: number
  activeOtaSeq: number
}

export type OtaDecision =
  | { kind: 'up-to-date' }
  | { kind: 'base-upgrade-available'; shortTag: string; baseBuildNumber: number }
  | { kind: 'ota-available'; manifest: OtaManifest }

export type OtaBootRecord = {
  baseBuildNumber: number
  otaSeq: number
  buildTag: string
  shortTag: string
  bootAttempts: number
  bundleDir?: string
  bundlePath?: string
}

export function getOtaManifestUrl(platform: OtaPlatform): string {
  if (platform === 'desktop') {
    return `${ORCA_OTA_BASE_URL}/desktop-latest.json`
  }
  return `${ORCA_OTA_BASE_URL}/mobile-${platform}-latest.json`
}

export function validateOtaBundleUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null
  }
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    const trusted = new URL(`${ORCA_OTA_BASE_URL}/`)
    if (parsed.protocol !== 'https:' || parsed.host !== trusted.host) {
      return null
    }
    if (!parsed.pathname.startsWith('/ota/') || parsed.pathname.includes('..')) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

export function parseOtaManifest(raw: unknown): OtaManifest | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Record<string, unknown>
  if (obj.schemaVersion !== 1) {
    return null
  }
  if (obj.platform !== 'desktop' && obj.platform !== 'android' && obj.platform !== 'ios') {
    return null
  }
  if (
    typeof obj.baseAppVersion !== 'string' ||
    typeof obj.baseBuildNumber !== 'number' ||
    !Number.isInteger(obj.baseBuildNumber) ||
    obj.baseBuildNumber < 0 ||
    typeof obj.otaSeq !== 'number' ||
    !Number.isInteger(obj.otaSeq) ||
    obj.otaSeq < 0 ||
    typeof obj.buildTag !== 'string' ||
    typeof obj.shortTag !== 'string' ||
    typeof obj.commit !== 'string' ||
    typeof obj.publishedAt !== 'string' ||
    typeof obj.bundleUrl !== 'string' ||
    typeof obj.sha256 !== 'string' ||
    typeof obj.sizeBytes !== 'number' ||
    !Number.isFinite(obj.sizeBytes) ||
    obj.sizeBytes < 0
  ) {
    return null
  }
  const safeBundleUrl = obj.otaSeq > 0 ? validateOtaBundleUrl(obj.bundleUrl) : ''
  if (obj.otaSeq > 0 && !safeBundleUrl) {
    return null
  }
  return {
    schemaVersion: 1,
    platform: obj.platform,
    baseAppVersion: obj.baseAppVersion.trim(),
    baseBuildNumber: obj.baseBuildNumber,
    otaSeq: obj.otaSeq,
    buildTag: obj.buildTag.trim(),
    shortTag: obj.shortTag.trim(),
    commit: obj.commit.trim(),
    publishedAt: obj.publishedAt.trim(),
    ...(typeof obj.notes === 'string' && obj.notes.trim() ? { notes: obj.notes.trim() } : {}),
    bundleUrl: safeBundleUrl ?? '',
    sha256: obj.sha256.trim().toLowerCase(),
    sizeBytes: obj.sizeBytes
  }
}

export function compareAppVersions(a: string, b: string): number {
  const partsA = a
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number)
  const partsB = b
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number)
  const len = Math.max(partsA.length, partsB.length)
  for (let i = 0; i < len; i += 1) {
    const va = partsA[i] ?? 0
    const vb = partsB[i] ?? 0
    if (va !== vb) {
      return va - vb
    }
  }
  return 0
}

export function evaluateOtaManifest(
  manifest: OtaManifest | null | undefined,
  installed: OtaInstalledIdentity
): OtaDecision {
  if (!manifest || installed.baseBuildNumber <= 0) {
    return { kind: 'up-to-date' }
  }
  const versionCmp = compareAppVersions(manifest.baseAppVersion, installed.baseAppVersion)
  if (manifest.baseBuildNumber > installed.baseBuildNumber || versionCmp > 0) {
    return {
      kind: 'base-upgrade-available',
      shortTag: `b${manifest.baseBuildNumber}`,
      baseBuildNumber: manifest.baseBuildNumber
    }
  }
  if (
    manifest.baseBuildNumber === installed.baseBuildNumber &&
    versionCmp === 0 &&
    manifest.otaSeq > installed.activeOtaSeq &&
    validateOtaBundleUrl(manifest.bundleUrl) &&
    /^[0-9a-f]{64}$/i.test(manifest.sha256)
  ) {
    return { kind: 'ota-available', manifest }
  }
  return { kind: 'up-to-date' }
}

export function evaluateOtaBootGuard(
  record: OtaBootRecord | null | undefined,
  installedBaseBuildNumber: number,
  maxAttempts = ORCA_OTA_MAX_BOOT_ATTEMPTS
): { action: 'load'; nextAttempts: number } | { action: 'rollback'; reason: string } {
  if (!record || installedBaseBuildNumber <= 0) {
    return { action: 'rollback', reason: 'missing_record' }
  }
  if (record.baseBuildNumber !== installedBaseBuildNumber) {
    return { action: 'rollback', reason: 'base_mismatch' }
  }
  if (!Number.isInteger(record.otaSeq) || record.otaSeq <= 0) {
    return { action: 'rollback', reason: 'invalid_ota_seq' }
  }
  const attempts = Number.isFinite(record.bootAttempts) ? Math.max(0, record.bootAttempts) : 0
  if (attempts >= maxAttempts) {
    return { action: 'rollback', reason: 'max_boot_attempts' }
  }
  return { action: 'load', nextAttempts: attempts + 1 }
}

export function isSafeOtaRelativePath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/')
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return false
  }
  if (normalized.includes('\0')) {
    return false
  }
  const parts = normalized.split('/')
  return parts.every((seg) => seg !== '..' && seg !== '')
}
