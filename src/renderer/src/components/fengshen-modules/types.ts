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

export type UiDingTalkConnectionState = 'connected' | 'not_bound' | 'expired' | 'unavailable'

export type UiDingTalkCapabilityId = 'contact' | 'im' | 'todo' | 'oa' | 'drive'

export type UiDingTalkCapability = {
  id: UiDingTalkCapabilityId
  label: string
  ready: boolean
  hint: string
}

export type UiDingTalkConnectionStatus = {
  status: UiDingTalkConnectionState
  accountName: string | null
  orgName: string | null
  checkedAt: string
  message: string | null
  capabilities: UiDingTalkCapability[]
}

export type UiDingTalkDeviceBindChallenge = {
  verificationUrl: string
  userCode: string | null
  expiresInSeconds: number
}

export type UiDingTalkQuotaStatus = {
  month?: string
  used?: number
  monthlyLimit?: number
  limit?: number
  remaining?: number
  bossReserved?: number
  bossReserve?: number
  employeePollingPaused?: boolean
  employeeQuotaPaused?: boolean
  watermarkLevel?: 'normal' | 'warn_70' | 'breaker_90' | 'exhausted_100'
  status?: string
}

export type CronTaskMode = 'zero_token' | 'dws_poll'
export type CronFrequency = 'daily' | 'workday' | 'interval'

export type SchedulePreset = {
  mode: CronTaskMode
  frequency: CronFrequency
  /** HH:mm for daily/workday report schedules */
  time: string
  /** Interval in minutes for DingTalk sync or interval reports */
  intervalMinutes: number
}

export type ManagedCronRunRecord = {
  id: string
  ranAt: string
  ok: boolean
  summary: string
  reportModuleId?: string
  reportScope?: UiModuleScope
  reportTitle?: string
  runResult?: UiZeroTokenRunResult
}

export type ManagedCronJob = {
  id: string
  name: string
  mode: CronTaskMode
  cronExpr: string
  preset: SchedulePreset
  moduleId?: string
  moduleScope?: UiModuleScope
  moduleTitle: string
  enabled: boolean
  lastStatus: 'idle' | 'ok' | 'error'
  runs: ManagedCronRunRecord[]
}

export const DEFAULT_DINGTALK_CAPABILITIES: readonly UiDingTalkCapability[] = [
  { id: 'contact', label: '通讯录与组织查人', ready: false, hint: '扫码绑定后启用' },
  { id: 'im', label: '群聊消息阅读与早报推送', ready: false, hint: '扫码绑定后启用' },
  { id: 'todo', label: '个人待办查询与创建', ready: false, hint: '扫码绑定后启用' },
  { id: 'oa', label: 'OA 待我审批调阅', ready: false, hint: '扫码绑定后启用' },
  { id: 'drive', label: '钉钉在线表格与云盘读写', ready: false, hint: '扫码绑定后启用' }
]

/** Builds a standard 5-field cron expression from the visual Chinese schedule picker. */
export function buildCronExpressionFromPreset(preset: SchedulePreset): string {
  if (preset.mode === 'dws_poll' || preset.frequency === 'interval') {
    const mins = Math.max(5, Math.min(240, Math.round(preset.intervalMinutes || 60)))
    const hours = preset.mode === 'dws_poll' ? '8-20' : '*'
    if (mins % 60 === 0) {
      const stepH = Math.max(1, Math.round(mins / 60))
      return stepH === 1 ? `0 ${hours} * * *` : `0 ${hours}/${stepH} * * *`
    }
    return `*/${mins} ${hours} * * *`
  }

  const parts = String(preset.time || '09:00').split(':')
  const rawHour = Number(parts[0])
  const rawMin = Number(parts[1])
  const hour = Number.isFinite(rawHour) ? Math.max(0, Math.min(23, Math.floor(rawHour))) : 9
  const minute = Number.isFinite(rawMin) ? Math.max(0, Math.min(59, Math.floor(rawMin))) : 0
  const dow = preset.frequency === 'workday' ? '1-5' : '*'
  return `${minute} ${hour} * * ${dow}`
}

export function formatScheduleLabel(preset: SchedulePreset): string {
  if (preset.mode === 'dws_poll') {
    const mins = Math.max(5, Math.round(preset.intervalMinutes || 60))
    const label = mins >= 60 && mins % 60 === 0 ? `${mins / 60} 小时` : `${mins} 分钟`
    return `工作时段（08:00–21:00）每 ${label}`
  }
  if (preset.frequency === 'interval') {
    const mins = Math.max(5, Math.round(preset.intervalMinutes || 60))
    const label = mins >= 60 && mins % 60 === 0 ? `${mins / 60} 小时` : `${mins} 分钟`
    return `每 ${label} 循环执行`
  }
  const timeText = /^\d{2}:\d{2}$/.test(preset.time) ? preset.time : '09:00'
  return preset.frequency === 'workday'
    ? `工作日 ${timeText} 自动执行`
    : `每日 ${timeText} 自动执行`
}
