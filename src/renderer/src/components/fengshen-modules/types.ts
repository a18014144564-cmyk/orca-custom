export type ManagedUserSummary = {
  user_id?: number
  username?: string
  role?: string
  is_boss?: boolean
  is_superadmin?: boolean
  scope_mode?: string
  tenantName?: string
}

export type UiModuleTier = 'zero_token' | 'skill'
export type UiModuleScope = 'official' | 'company' | 'private'

export type UiModuleItem = {
  id: string
  title: string
  description?: string
  tier: UiModuleTier
  scope: UiModuleScope
  sql?: string
  skillMd?: string
  requiresOfflineCost?: boolean
  ownerUserId?: number
  creatorUsername?: string
  authorLabel?: string
  runCount: number
  savedTokenRuns: number
}

export type UiEmployeePrivateShell = {
  id: string
  title: string
  description?: string
  tier: UiModuleTier
  ownerUserId?: number
  creatorUsername?: string
  runCount: number
  savedTokenRuns: number
}

export type UiSuperadminGlobalItem = {
  id: string
  title: string
  tier: UiModuleTier
  sourceScope: 'company' | 'private'
  sourceTenantSlug: string
  sourceTenantName: string
  ownerUserId?: number
  runCount: number
  savedTokenRuns: number
}

export type UiUbDistrictGroup = {
  districtName: string
  business: string
  summary: Record<string, unknown> | null
  stations: Array<Record<string, unknown>>
}

export type UiZeroTokenRunResult = {
  moduleId: string
  title: string
  llmCalls: number
  tokensUsed: number
  rowCount: number
  grouping: 'ub_district_expandable' | 'flat_station'
  groups: UiUbDistrictGroup[]
  rows: Array<Record<string, unknown>>
  offlineCostNotice: string | null
}

const RAW_LEAK_RE =
  /\b(SELECT|FROM|WHERE|JOIN|INSERT|UPDATE|DELETE|tenant_ai_views|tenant_business|seat_u\d+|fee_daily_bill|station_daily_operation|pg_catalog|Traceback|TypeError|ReferenceError|SyntaxError|ECONNREFUSED|at\s+\S+\.(?:ts|js|py):\d+)\b/i

/**
 * Ensures NO SQL statements, internal table names, or English stack traces ever appear in UI.
 */
export function sanitizeUiErrorMessage(raw: unknown, fallback = '系统正在处理中，请稍后重试。'): string {
  const text =
    typeof raw === 'string'
      ? raw.trim()
      : raw instanceof Error
        ? raw.message.trim()
        : ''
  if (!text) {
    return fallback
  }
  if (RAW_LEAK_RE.test(text) || /postgresql:\/\//i.test(text) || /\bsk-[A-Za-z0-9]{8,}/.test(text)) {
    return fallback
  }
  const firstLine = text.split(/\r?\n/)[0].trim()
  return firstLine.length > 0 && firstLine.length <= 160 ? firstLine : fallback
}

export type UiBossPromotionPreview = {
  targetUserId: number
  moduleId: string
  title: string
  tier: UiModuleTier
  description?: string
  sql?: string
  skillMd?: string
  previewDigest: string
}

export type UiBossPromoteConfirmPayload = {
  targetUserId: number
  moduleId: string
  reviewConfirmed: true
  expectedPreviewDigest: string
}

const PREVIEW_DIGEST_HEX64_RE = /^[a-f0-9]{64}$/

export function buildBossPromoteConfirmPayload(
  preview: UiBossPromotionPreview
): UiBossPromoteConfirmPayload {
  const digest = String(preview.previewDigest ?? '').trim()
  if (!PREVIEW_DIGEST_HEX64_RE.test(digest)) {
    throw new Error('缺少有效的预览摘要，请重新预览审阅后再确认提拔。')
  }
  return {
    targetUserId: preview.targetUserId,
    moduleId: preview.moduleId,
    reviewConfirmed: true,
    expectedPreviewDigest: digest
  }
}

export function readStoredManagedUserSummary(): ManagedUserSummary {
  try {
    const raw = window.sessionStorage.getItem('orca.managedUserContext')
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw) as ManagedUserSummary
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}
