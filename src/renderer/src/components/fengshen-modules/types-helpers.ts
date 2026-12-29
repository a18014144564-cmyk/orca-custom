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
      /(?:起始|开始|起点|起算|起日)/,
      true
    ),
    end: find(
      ['enddate', 'dateend', 'dateto', 'todate', 'end', 'bizdateend'],
      /(?:结束|截止|终止|终点|止日)/,
      true
    ),
    city: find(['city', 'cityname'], /城市/),
    business: find(['deliveryline', 'business', 'businessline'], /业务线/)
  }
}

const RAW_LEAK_RE =
  /\b(SELECT|FROM|WHERE|JOIN|INSERT|UPDATE|DELETE|tenant_ai_views|tenant_business|seat_u\d+|fee_daily_bill|station_daily_operation|pg_catalog|Traceback|TypeError|ReferenceError|SyntaxError|ECONNREFUSED|at\s+\S+\.(?:ts|js|py):\d+)\b/i

const AUTH_PAIRING_LEAK_RE =
  /配对链接|配对码|pairing(?:\s+(?:link|code|url))?|ORCA_ALLOW_INSECURE_WEB_PAIRING|\bunauthorized\b|token\s*(?:expired|invalid|revoked)|invalid\s+token|device[-_\s]?(?:revoked|downgraded)|未授权|令牌(?:已)?(?:过期|失效)/i
const MANAGED_RAW_LEAK_RE = /\b(?:orcad?|opencode|codex|claude|antigravity|tokenswitch)\b|风神账号/i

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
