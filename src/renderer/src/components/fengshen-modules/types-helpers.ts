import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import { MANAGED_RELOGIN_COPY } from '@/i18n/managed-translation-whitelabel'
import type {
  DataSyncBadgeState,
  ManagedUserSummary,
  SchedulePreset,
  UiBossPromoteConfirmPayload,
  UiBossPromotionPreview,
  UiDingTalkCapability,
  UiDingTalkCapabilityId,
  UiModuleItem
} from './types'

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

export function sanitizeModuleRunParams(
  mod: UiModuleItem | null | undefined,
  rawParams: Record<string, unknown>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(mod?.paramsSchema?.properties ?? {})
      .filter(([key]) => Object.hasOwn(rawParams, key) && rawParams[key] !== undefined)
      .map(([key, property]) => [
        key,
        property.format === 'date' && rawParams[key] === '' ? null : rawParams[key]
      ])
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
    return (
      matches.find(([key]) => aliases.includes(key.replace(/_/g, '').toLowerCase()))?.[0] ??
      matches.find(([, property]) => title.test(property.title ?? ''))?.[0]
    )
  }
  return {
    start: find(
      [
        'startdate',
        'datestart',
        'datefrom',
        'fromdate',
        'start',
        'begin',
        'begindate',
        'bizdatestart'
      ],
      /(?:\u8d77\u59cb|\u5f00\u59cb|\u8d77\u70b9|\u8d77\u7b97|\u8d77\u65e5)/,
      true
    ),
    end: find(
      ['enddate', 'dateend', 'dateto', 'todate', 'end', 'bizdateend'],
      /(?:\u7ed3\u675f|\u622a\u6b62|\u7ec8\u6b62|\u7ec8\u70b9|\u6b62\u65e5)/,
      true
    ),
    city: find(['city', 'cityname'], /\u57ce\u5e02/),
    business: find(['deliveryline', 'business', 'businessline'], /\u4e1a\u52a1\u7ebf/)
  }
}

const RAW_LEAK_RE =
  /\b(SELECT|FROM|WHERE|JOIN|INSERT|UPDATE|DELETE|tenant_ai_views|tenant_business|seat_u\d+|fee_daily_bill|station_daily_operation|pg_catalog|Traceback|TypeError|ReferenceError|SyntaxError|ECONNREFUSED|at\s+\S+\.(?:ts|js|py):\d+)\b/i

const AUTH_PAIRING_LEAK_RE =
  /\u914d\u5bf9\u94fe\u63a5|\u914d\u5bf9\u7801|pairing(?:\s+(?:link|code|url))?|ORCA_ALLOW_INSECURE_WEB_PAIRING|\bunauthorized\b|token\s*(?:expired|invalid|revoked)|invalid\s+token|device[-_\s]?(?:revoked|downgraded)|\u672a\u6388\u6743|\u4ee4\u724c(?:\u5df2)?(?:\u8fc7\u671f|\u5931\u6548)/i
const MANAGED_RAW_LEAK_RE =
  /\b(?:orcad?|opencode|codex|claude|antigravity|tokenswitch)\b|\u98ce\u795e\u8d26\u53f7/i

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
  const managed = isManagedWebClient()
  if (managed && AUTH_PAIRING_LEAK_RE.test(text)) {
    return MANAGED_RELOGIN_COPY
  }
  if (
    (managed && MANAGED_RAW_LEAK_RE.test(text)) ||
    RAW_LEAK_RE.test(text) ||
    /postgresql:\/\//i.test(text) ||
    /\bsk-[A-Za-z0-9]{8,}/.test(text)
  ) {
    return fallback
  }
  const firstLine = text.split(/\r?\n/)[0].trim()
  return firstLine.length > 0 && firstLine.length <= 160 ? firstLine : fallback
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

const MANAGED_USER_SUMMARY_KEY = 'orca.managedUserContext'
const managedUserSummaryListeners = new Set<() => void>()

type SummaryStorage = 'sessionStorage' | 'localStorage'

function readSummaryStorage(storage: SummaryStorage): string | null {
  try {
    return window[storage].getItem(MANAGED_USER_SUMMARY_KEY)
  } catch {
    return null
  }
}

function updateSummaryStorage(storage: SummaryStorage, raw: string | null): void {
  try {
    if (raw === null) {
      window[storage].removeItem(MANAGED_USER_SUMMARY_KEY)
    } else {
      window[storage].setItem(MANAGED_USER_SUMMARY_KEY, raw)
    }
  } catch {
    return
  }
}

function parseSummary(raw: string | null): ManagedUserSummary | null {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as ManagedUserSummary)
      : null
  } catch {
    return null
  }
}

export function readStoredManagedUserSummary(): ManagedUserSummary {
  const session = parseSummary(readSummaryStorage('sessionStorage'))
  if (session) {
    return session
  }
  const shared = readSummaryStorage('localStorage')
  const summary = parseSummary(shared)
  if (summary) {
    updateSummaryStorage('sessionStorage', shared)
  }
  return summary ?? {}
}

function notifyManagedUserSummaryListeners(): void {
  for (const listener of managedUserSummaryListeners) {
    listener()
  }
}

export function writeStoredManagedUserSummary(summary: ManagedUserSummary): void {
  const previous = readStoredManagedUserSummary()
  const sameUser =
    !(previous.user_id && summary.user_id && previous.user_id !== summary.user_id) &&
    !(previous.username && summary.username && previous.username !== summary.username)
  const raw = JSON.stringify({
    user_id: summary.user_id,
    username: summary.username,
    displayName: summary.displayName,
    role: summary.role,
    role_codes: summary.role_codes,
    can_manage_accounts: summary.can_manage_accounts,
    canManageAccounts: summary.canManageAccounts,
    is_boss: summary.is_boss,
    is_superadmin: summary.is_superadmin,
    ops_readonly: summary.ops_readonly,
    mustChangePassword: summary.mustChangePassword,
    scope_mode: summary.scope_mode,
    tenantName: summary.tenantName ?? (sameUser ? previous.tenantName : undefined),
    collectUrl: summary.collectUrl,
    collectStatus: summary.collectStatus,
    lastSyncLabel: summary.lastSyncLabel
  })
  updateSummaryStorage('sessionStorage', raw)
  updateSummaryStorage('localStorage', raw)
  notifyManagedUserSummaryListeners()
}

export function clearStoredManagedUserSummary(): void {
  updateSummaryStorage('sessionStorage', null)
  updateSummaryStorage('localStorage', null)
  notifyManagedUserSummaryListeners()
}

function handleManagedUserSummaryStorage(event: StorageEvent): void {
  if (event.key !== MANAGED_USER_SUMMARY_KEY) {
    return
  }
  if (!event.storageArea || event.storageArea === window.localStorage) {
    updateSummaryStorage('sessionStorage', readSummaryStorage('localStorage'))
  }
  notifyManagedUserSummaryListeners()
}

export function subscribeManagedUserSummary(listener: () => void): () => void {
  if (managedUserSummaryListeners.size === 0) {
    window.addEventListener('storage', handleManagedUserSummaryStorage)
  }
  managedUserSummaryListeners.add(listener)
  return () => {
    managedUserSummaryListeners.delete(listener)
    if (managedUserSummaryListeners.size === 0) {
      window.removeEventListener('storage', handleManagedUserSummaryStorage)
    }
  }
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
