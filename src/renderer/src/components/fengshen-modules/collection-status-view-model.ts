import type {
  UiCollectionMode,
  UiCollectionOverallStatus,
  UiCollectionSuggestedAction,
  UiCollectionTaskItem,
  UiCollectionTaskStatus,
  UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'

export const DAILY_TASKS: { name: string; keys: string[] }[] = [
  {
    name: '实时运营',
    keys: ['realtime_operations', 'realtime_operation', 'realtime_ops', 'operations']
  },
  { name: '实时考勤', keys: ['realtime_attendance', 'attendance'] },
  { name: '排班计划', keys: ['shift_plan', 'schedule_plan', 'schedule'] },
  { name: 'KA门店达标', keys: ['ka_store_compliance', 'ka_compliance', 'ka_store'] },
  { name: '骑手花名册', keys: ['rider_roster', 'riders'] },
  { name: '每日经营汇总', keys: ['daily_business_summary', 'daily_summary', 'daily_report'] }
]

export const MODE_LABELS: Record<UiCollectionMode, string> = {
  cloud: '云端托管',
  local_extension: '本地扩展'
}

export const TASK_LABELS: Record<UiCollectionTaskStatus, string> = {
  success: '已更新',
  running: '采集中',
  pending: '等待更新',
  failed: '更新失败',
  paused: '已暂停',
  disabled: '未启用',
  unknown: '暂无记录'
}

export const TASK_BADGE_CLASSES: Record<UiCollectionTaskStatus, string> = {
  success: 'bg-[#10B981]/12 text-[#047857]',
  running: 'bg-[#3B82F6]/10 text-[#1D4ED8]',
  pending: 'bg-[#F4F4F5] text-[#666666]',
  failed: 'bg-[#EA580C]/10 text-[#C2410C]',
  paused: 'bg-[#EA580C]/10 text-[#C2410C]',
  disabled: 'bg-[#F4F4F5] text-[#666666]',
  unknown: 'bg-[#F4F4F5] text-[#666666]'
}

export const BADGE_BASE =
  'inline-flex w-fit shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold'
export const PRIMARY_BUTTON =
  'inline-flex h-9 items-center justify-center rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C] disabled:opacity-50'
export const SECONDARY_BUTTON =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#0D0D0D] transition-colors hover:bg-[#F7F7F7] disabled:opacity-50'
export const TEXT_BUTTON =
  'inline-flex items-center gap-1 font-medium text-[#555555] transition-colors hover:text-[#0D0D0D] disabled:opacity-50'
export const NOTICE =
  'rounded-xl border border-[#F5C5A6] bg-[#FFF8F4] px-4 py-3 text-sm leading-relaxed text-[#4A372B]'

export const RECHECK_LABELS: Record<UiRemoteLoginRecheckResult['outcome'], string> = {
  recovered: '已恢复',
  rechecking: '正在复检',
  needs_attention: '仍需处理'
}

const STATUS_HELP: Record<UiCollectionOverallStatus, [string, string]> = {
  normal: ['各项经营数据将按计划自动更新，暂时无需处理。', ''],
  collecting: ['正在更新经营数据，请稍等片刻后刷新状态查看进度。', ''],
  paused_login_expired: ['风神登录已过期，暂时无法更新数据。', '请企业管理员重新登录风神。'],
  paused_company_mismatch: [
    '风神登录的企业与当前企业不一致。',
    '请企业管理员确认企业后重新登录风神。'
  ],
  locked: ['连续更新失败，采集已暂停以避免反复失败。', '请企业管理员解除保护后重试。'],
  disabled: ['本企业还没有开启数据采集。', '如需更新数据，请联系企业管理员。'],
  unknown: ['目前还不能确认采集情况。', '请稍后刷新状态，或联系企业管理员。']
}

const ACTION_HELP: Record<Exclude<UiCollectionSuggestedAction, 'none'>, [string, string]> = {
  relogin_required: ['登录已失效，数据暂时无法更新。', '请企业管理员重新登录风神。'],
  company_mismatch: ['风神登录的企业与当前企业不一致。', '请企业管理员选择正确的企业重新登录。'],
  unlock_and_retry: ['采集已暂停并开启保护。', '请企业管理员解除保护后重试。'],
  switch_to_cloud: ['当前采集方式未能正常更新数据。', '请企业管理员尝试切换为云端托管。'],
  escalate_to_ops: ['这次异常需要进一步排查。', '暂时不需要重新登录。']
}

const MAIN_STATUS_COPY: Record<UiCollectionOverallStatus, [string, string]> = {
  normal: ['采集需要处理', '待处理'],
  collecting: ['采集需要处理', '待处理'],
  paused_login_expired: ['采集已暂停 · 登录已过期', '已暂停'],
  paused_company_mismatch: ['采集已暂停 · 企业不匹配', '已暂停'],
  locked: ['采集已暂停 · 保护锁定', '已暂停'],
  disabled: ['数据采集暂未启用', '未启用'],
  unknown: ['采集状态暂未确认', '暂未确认']
}

export type MainCardCopy = {
  attention: boolean
  title: string
  badge: string
  defaultReason: string
  defaultSuggestion: string
  cardClass: string
  badgeClass: string
  reasonClass: string
  footerClass: string
}

export function buildMainCardCopy(
  overallStatus: UiCollectionOverallStatus,
  suggestedAction: UiCollectionSuggestedAction
): MainCardCopy {
  const attention =
    suggestedAction !== 'none' || (overallStatus !== 'normal' && overallStatus !== 'collecting')
  const cardClass = attention ? 'border-[#F5C5A6] bg-[#FFF8F4]' : 'border-[#BBE5CE] bg-[#F3FBF6]'
  const badgeClass = attention ? 'bg-[#EA580C]/12 text-[#C2410C]' : 'bg-[#10B981]/12 text-[#047857]'
  const reasonClass = attention ? 'text-[#4A372B]' : 'text-[#3F5C4B]'
  const footerClass = attention ? 'border-[#F5C5A6]/60' : 'border-[#BBE5CE]/70'
  const classes = { cardClass, badgeClass, reasonClass, footerClass }
  if (!attention) {
    const [defaultReason] = STATUS_HELP[overallStatus]
    return {
      attention,
      title: overallStatus === 'collecting' ? '数据正在采集中' : '数据采集运行正常',
      badge: '同步中',
      defaultReason,
      defaultSuggestion: '',
      ...classes
    }
  }
  const [title, badge] = MAIN_STATUS_COPY[overallStatus]
  const [defaultReason, defaultSuggestion] =
    suggestedAction === 'none' ? STATUS_HELP[overallStatus] : ACTION_HELP[suggestedAction]
  return { attention, title, badge, defaultReason, defaultSuggestion, ...classes }
}

export function formatTime(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) {
    return '暂无记录'
  }
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
}

export function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : ''
  return /^[\p{Script=Han}0-9 ，。！？；、：“”‘’（）《》「」…—,.!?:;()-]{1,180}$/u.test(message) &&
    /\p{Script=Han}/u.test(message) &&
    !/4403|4409/.test(message)
    ? message
    : '暂时无法完成操作，请稍后重试。'
}

export function matchDailyTask(
  tasks: UiCollectionTaskItem[],
  entry: { name: string; keys: string[] }
): UiCollectionTaskItem | undefined {
  return tasks.find((item) => item.name === entry.name || entry.keys.includes(item.taskKey))
}

export function buildTaskSectionSummary(
  statuses: UiCollectionTaskStatus[],
  overallStatus: UiCollectionOverallStatus
): string {
  const total = statuses.length
  if (overallStatus === 'disabled') {
    return `${total} 项 · 未启用`
  }
  if (
    overallStatus === 'paused_login_expired' ||
    overallStatus === 'paused_company_mismatch' ||
    overallStatus === 'locked'
  ) {
    return `${total} 项 · 已暂停`
  }
  const failedCount = statuses.filter((status) => status === 'failed').length
  if (failedCount > 0) {
    return `${total} 项 · ${failedCount} 项更新失败`
  }
  if (overallStatus === 'collecting' || statuses.includes('running')) {
    return `${total} 项 · 采集中`
  }
  if (statuses.every((status) => status === 'success')) {
    return `${total} 项 · 全部正常`
  }
  return `${total} 项 · 等待更新`
}

const BLOCKED_STATUSES: UiCollectionOverallStatus[] = [
  'paused_login_expired',
  'paused_company_mismatch',
  'locked',
  'disabled'
]

const GLOBAL_PAUSE_KEYWORDS = [
  '企业不匹配',
  '登录已过期',
  '登录已失效',
  '重新登录',
  '保护锁定',
  '已暂停'
]

function normalizeText(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]/gu, '')
}

export function resolveTaskDistinctFailure(input: {
  overallStatus: UiCollectionOverallStatus
  taskStatus: UiCollectionTaskStatus
  failureSummary: string | null
  mainReason: string
  defaultReason: string
  mainSuggestion: string | null
}): string | null {
  const summary = input.failureSummary?.trim() ?? ''
  if (BLOCKED_STATUSES.includes(input.overallStatus)) {
    if (input.taskStatus === 'paused' || !summary) {
      return null
    }
    const normalized = normalizeText(summary)
    const references = [input.mainReason, input.defaultReason, input.mainSuggestion ?? '']
      .map(normalizeText)
      .filter(Boolean)
    const duplicated = references.some(
      (ref) => ref === normalized || ref.includes(normalized) || normalized.includes(ref)
    )
    const globalPaused = GLOBAL_PAUSE_KEYWORDS.some((keyword) =>
      normalized.includes(normalizeText(keyword))
    )
    return duplicated || globalPaused ? null : summary
  }
  if (input.taskStatus === 'failed') {
    return summary || '本次更新未完成，请稍后重试。'
  }
  return null
}
