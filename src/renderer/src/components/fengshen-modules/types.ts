export type ManagedUserSummary = {
  user_id?: number
  username?: string
  role?: string
  is_boss?: boolean
  is_superadmin?: boolean
  scope_mode?: string
  tenantName?: string
  displayName?: string
  collectUrl?: string
  collectStatus?: 'ok' | 'paused' | 'expired'
  lastSyncLabel?: string
}

export type DataSyncBadgeState = {
  tone: 'normal' | 'warning'
  label: string
  detail: string
  actionHref: string
  actionLabel: string
}

function isSafeCollectionPath(path: unknown): path is string {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\\')
  ) {
    return false
  }
  for (const character of path) {
    const code = character.charCodeAt(0)
    if (code < 32 || (code >= 127 && code <= 159)) {
      return false
    }
  }
  return true
}

export function resolveDataSyncBadgeState(user: ManagedUserSummary): DataSyncBadgeState {
  const actionHref = isSafeCollectionPath(user.collectUrl) ? user.collectUrl : undefined
  if (user.collectStatus === 'expired' || user.collectStatus === 'paused') {
    const expired = user.collectStatus === 'expired'
    return {
      tone: 'warning',
      label: expired ? '登录已过期，去老风神续签' : '数据采集已暂停，去老风神查看',
      detail: expired ? '请在老风神续签登录，恢复经营数据同步' : '请在老风神查看采集暂停原因',
      actionHref: actionHref ?? '/hosted/viewer',
      actionLabel: '前往老风神续签'
    }
  }
  const lastSyncLabel = typeof user.lastSyncLabel === 'string' ? user.lastSyncLabel.trim() : ''
  return {
    tone: 'normal',
    label: lastSyncLabel || '数据已更新',
    detail: '经营数据与老风神同步中，点击可前往查看同步记录',
    actionHref: actionHref ?? '/updates',
    actionLabel: '查看采集状态'
  }
}

export type UiModuleTier = 'zero_token' | 'skill'
export type UiModuleScope = 'official' | 'company' | 'private'

export type UiModuleParamProperty = {
  type?: string
  format?: string
  enum?: string[]
  maxLength?: number
  title?: string
  description?: string
}

export type UiModuleParamsSchema = {
  type?: string
  properties?: Record<string, UiModuleParamProperty>
  required?: string[]
  additionalProperties?: boolean
}

export type UiThresholdRule = {
  op: '>=' | '<=' | '>' | '<' | '='
  value: number
  color: 'green' | 'yellow' | 'red'
}

export type UiReportKpiCardConfig = {
  field: string
  title: string
  thresholds?: UiThresholdRule[]
}

type UiReportSectionBase = { title: string; dataset: string }

export type UiReportSection =
  | (UiReportSectionBase & { type: 'kpi'; cards: UiReportKpiCardConfig[] })
  | { type: 'note'; title?: string; text: string }
  | (UiReportSectionBase & { type: 'line' | 'bar'; xField: string; yFields: string[] })
  | (UiReportSectionBase & {
      type: 'table'
      columns?: string[]
      freezeFirstColumn?: boolean
      align?: string
      compact?: boolean
      groupUbDistrictRows?: boolean
    })

export type UiReportLayout = { sections?: UiReportSection[] }

export type UiZeroTokenDatasetResult = {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  truncated: boolean
}

export type UiModuleFilterOptions = {
  ok: true
  cities: string[]
  deliveryLines: string[]
  sourceAccounts: string[]
}

export type UiModuleItem = {
  id: string
  title: string
  description?: string
  tier: UiModuleTier
  scope: UiModuleScope
  sql?: string
  queries?: Record<string, string>
  requiredViews?: string[]
  columnLabels?: Record<string, string>
  paramsSchema?: UiModuleParamsSchema
  defaultParams?: Record<string, unknown>
  reportLayout?: UiReportLayout
  skillMd?: string
  requiresOfflineCost?: boolean
  ownerUserId?: number
  creatorUsername?: string
  authorLabel?: string
  runCount: number
  savedTokenRuns: number
}

export function sanitizeModuleRunParams(
  mod: UiModuleItem | null | undefined,
  rawParams: Record<string, unknown>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(mod?.paramsSchema?.properties ?? {})
      .filter(([key]) => Object.prototype.hasOwnProperty.call(rawParams, key) && rawParams[key] !== undefined)
      .map(([key, property]) => [key, property.format === 'date' && rawParams[key] === '' ? null : rawParams[key]])
  )
}

export function getModuleReportFilterKeys(mod?: UiModuleItem | null): {
  start?: string
  end?: string
  city?: string
  business?: string
} {
  const properties = Object.entries(mod?.paramsSchema?.properties ?? {})
  const find = (aliases: string[], title: RegExp, date = false): string | undefined => {
    const matches = properties.filter(([, property]) => !date || property.format === 'date')
    return matches.find(([key]) => aliases.includes(key.replace(/_/g, '').toLowerCase()))?.[0]
      ?? matches.find(([, property]) => title.test(property.title ?? ''))?.[0]
  }
  return {
    start: find(['startdate', 'datestart', 'datefrom', 'fromdate', 'start', 'begin', 'begindate', 'bizdatestart'], /(?:起始|开始|起点|起算|起日)/, true),
    end: find(['enddate', 'dateend', 'dateto', 'todate', 'end', 'bizdateend'], /(?:结束|截止|终止|终点|止日)/, true),
    city: find(['city', 'cityname'], /城市/),
    business: find(['deliveryline', 'business', 'businessline'], /业务线/)
  }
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
  stations: Record<string, unknown>[]
}

export type UiZeroTokenRunResult = {
  moduleId: string
  title: string
  llmCalls: number
  tokensUsed: number
  rowCount: number
  grouping: 'ub_district_expandable' | 'flat_station'
  groups: UiUbDistrictGroup[]
  rows: Record<string, unknown>[]
  offlineCostNotice: string | null
  datasets?: Record<string, UiZeroTokenDatasetResult>
  columnLabels?: Record<string, string>
}

const RAW_LEAK_RE =
  /\b(SELECT|FROM|WHERE|JOIN|INSERT|UPDATE|DELETE|tenant_ai_views|tenant_business|seat_u\d+|fee_daily_bill|station_daily_operation|pg_catalog|Traceback|TypeError|ReferenceError|SyntaxError|ECONNREFUSED|at\s+\S+\.(?:ts|js|py):\d+)\b/i

/**
 * Ensures NO SQL statements, internal table names, or English stack traces ever appear in UI.
 */
export function sanitizeUiErrorMessage(
  raw: unknown,
  fallback = '系统正在处理中，请稍后重试。'
): string {
  const text = typeof raw === 'string' ? raw.trim() : raw instanceof Error ? raw.message.trim() : ''
  if (!text) {
    return fallback
  }
  if (
    RAW_LEAK_RE.test(text) ||
    /postgresql:\/\//i.test(text) ||
    /\bsk-[A-Za-z0-9]{8,}/.test(text)
  ) {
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

const dingTalkCapabilityCopy: [UiDingTalkCapabilityId, string, string][] = [
  ['im', '群聊消息阅读与早报推送', '把经营早报与异常提醒直接发到指定工作群'],
  ['contact', '通讯录与组织查人', '按部门或站点快速定位对应负责人'],
  ['todo', '个人待办查询与创建', '把对话里拍板的事项直接记入钉钉待办'],
  ['oa', 'OA 待我审批调阅', '随时汇总待办审批单，不错过关键签批'],
  ['drive', '钉钉在线表格与云盘读写', '直接读取或整理钉钉表格与共享文档']
]
export const DEFAULT_DINGTALK_CAPABILITIES: readonly UiDingTalkCapability[] =
  dingTalkCapabilityCopy.map(([id, label, hint]) => ({ id, label, hint, ready: false }))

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
