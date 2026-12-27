import type {
  UiCollectionDiagnosis,
  UiCollectionMode,
  UiCollectionOverallStatus,
  UiCollectionStatus,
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
  pending: '排队中',
  failed: '更新失败',
  paused: '已暂停',
  disabled: '未启用',
  unknown: '暂无记录'
}

export const TASK_BADGE_CLASSES: Record<UiCollectionTaskStatus, string> = {
  success: 'bg-[#10B981]/12 text-[#047857]',
  running: 'bg-[#EA580C]/12 text-[#C2410C]',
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

export type CollectionToastTone = 'info' | 'success' | 'error'

export const COLLECTION_TOAST_CLASSES: Record<CollectionToastTone, string> = {
  info: 'border-[#ECECEC] bg-white text-[#555555]',
  success: 'border-[#BBE5CE] bg-[#F3FBF6] text-[#1F5137]',
  error: 'border-[#F5C5A6] bg-[#FFF8F4] text-[#9A3412]'
}

export const COLLECTION_PRIMARY_LABELS: Record<CollectionPrimaryAction, string> = {
  login: '远程登录风神',
  unlock: '一键解除保护并重试',
  cloud: '切换为云端托管'
}

export const RECHECK_LABELS: Record<UiRemoteLoginRecheckResult['outcome'], string> = {
  recovered: '已恢复',
  rechecking: '正在复检',
  needs_attention: '仍需处理'
}

export const RECHECK_TOAST_TONES: Record<keyof typeof RECHECK_LABELS, CollectionToastTone> = {
  recovered: 'success',
  rechecking: 'info',
  needs_attention: 'error'
}

const ATTENTION_COPY: Record<
  UiCollectionOverallStatus,
  { title: string; badge: string; reason: string }
> = {
  normal: { title: '采集需要处理', badge: '待处理', reason: '目前采集遇到了问题。' },
  collecting: { title: '采集需要处理', badge: '待处理', reason: '目前采集遇到了问题。' },
  paused_login_expired: {
    title: '采集已暂停 · 登录已过期',
    badge: '已暂停',
    reason: '风神登录已过期，暂时无法更新数据。'
  },
  paused_company_mismatch: {
    title: '采集已暂停 · 企业不匹配',
    badge: '已暂停',
    reason: '风神登录的企业与当前企业不一致。'
  },
  locked: {
    title: '采集已暂停 · 保护锁定',
    badge: '已暂停',
    reason: '连续更新失败，采集已暂停以避免反复失败。'
  },
  disabled: { title: '数据采集暂未启用', badge: '未启用', reason: '本企业还没有开启数据采集。' },
  unknown: { title: '采集状态暂未确认', badge: '暂未确认', reason: '目前还不能确认采集情况。' }
}

const ACTION_REASONS: Record<Exclude<UiCollectionSuggestedAction, 'none'>, string> = {
  relogin_required: '风神登录已过期，暂时无法更新数据。',
  company_mismatch: '风神登录的企业与当前企业不一致。',
  unlock_and_retry: '采集已暂停并开启保护。',
  switch_to_cloud: '当前采集方式未能正常更新数据。',
  escalate_to_ops: '已自动通知运维团队排查，您无需重复扫码，稍后回来查看即可。'
}

export function isCollectionPaused(status: UiCollectionOverallStatus): boolean {
  return (
    status === 'paused_login_expired' || status === 'paused_company_mismatch' || status === 'locked'
  )
}

export function needsCollectionLogin(
  status: UiCollectionOverallStatus,
  action: UiCollectionSuggestedAction
): boolean {
  return (
    status === 'paused_login_expired' ||
    status === 'paused_company_mismatch' ||
    action === 'relogin_required' ||
    action === 'company_mismatch'
  )
}

export type CollectionPrimaryAction = 'login' | 'unlock' | 'cloud'

export function resolveCollectionPrimaryAction(
  status: UiCollectionStatus | null
): CollectionPrimaryAction | null {
  if (!status?.canManage) {
    return null
  }
  const action = status.diagnosis.suggestedAction
  if (needsCollectionLogin(status.overallStatus, action)) {
    return 'login'
  }
  if (action === 'unlock_and_retry') {
    return 'unlock'
  }
  return action === 'switch_to_cloud' ? 'cloud' : null
}

export function buildMainCardCopy(
  overallStatus: UiCollectionOverallStatus,
  suggestedAction: UiCollectionSuggestedAction
) {
  const collecting = overallStatus === 'collecting' && suggestedAction === 'none'
  const healthy = (overallStatus === 'normal' && suggestedAction === 'none') || collecting
  const { title, badge, reason } = ATTENTION_COPY[overallStatus]
  const warm = collecting || !healthy
  const attentionReason =
    suggestedAction !== 'none' && !needsCollectionLogin(overallStatus, 'none')
      ? ACTION_REASONS[suggestedAction]
      : reason
  return {
    collecting,
    healthy,
    title: healthy ? (collecting ? '数据正在采集中' : '数据采集运行正常') : title,
    badge: healthy ? '同步中' : badge,
    reason: healthy ? '各项经营数据将按计划自动更新，暂时无需处理。' : attentionReason,
    cardClass: warm ? 'border-[#F5C5A6] bg-[#FFF8F4]' : 'border-[#BBE5CE] bg-[#F3FBF6]',
    badgeClass: warm ? 'bg-[#EA580C]/12 text-[#C2410C]' : 'bg-[#10B981]/12 text-[#047857]',
    reasonClass: healthy ? 'text-[#3F5C4B]' : 'text-[#4A372B]',
    footerClass: warm ? 'border-[#F5C5A6]/60' : 'border-[#BBE5CE]/70'
  }
}

export function formatTime(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) {
    return '暂无记录'
  }
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
}

export function friendlyCollectionText(value: string | null | undefined): string | null {
  const message = value?.trim() ?? ''
  return /^[\p{Script=Han}0-9 ，。！？；、：“”‘’（）《》「」…—,.!?:;()-]{1,180}$/u.test(message) &&
    /\p{Script=Han}/u.test(message) &&
    !/\d{4}|错误码/.test(message)
    ? message
    : null
}

export function resolveMainCardReason(
  _overallStatus: UiCollectionOverallStatus,
  diagnosis: UiCollectionDiagnosis | undefined,
  mainCard: ReturnType<typeof buildMainCardCopy>
): string {
  if (mainCard.healthy) {
    return mainCard.reason
  }
  const reason = friendlyCollectionText(diagnosis?.reason)
  if (diagnosis?.suggestedAction === 'escalate_to_ops') {
    return reason && /(运维|排查)/.test(reason) ? reason : ACTION_REASONS.escalate_to_ops
  }
  return reason ?? mainCard.reason
}

export function friendlyError(error: unknown): string {
  const message = error instanceof Error ? friendlyCollectionText(error.message) : null
  return message ?? '暂时无法完成操作，请稍后重试。'
}

export function matchDailyTask(
  tasks: UiCollectionTaskItem[],
  entry: { name: string; keys: string[] }
): UiCollectionTaskItem | undefined {
  return tasks.find((item) => item.name === entry.name || entry.keys.includes(item.taskKey))
}

export function buildTaskSectionSummary(
  entries: { name: string; task: UiCollectionTaskItem | undefined }[],
  overallStatus: UiCollectionOverallStatus,
  collecting: boolean
): { summary: string; percent: number; progressText: string } {
  const total = entries.length
  const completed = entries.filter(({ task }) => task?.status === 'success').length
  const failed = entries.filter(({ task }) => task?.status === 'failed').length
  const runningName = entries.find(({ task }) => task?.status === 'running')?.name
  const progressText = runningName ? `正在同步 ${runningName}` : '同步中'
  const counts = `已完成 ${completed} / ${total}`
  let summary = `${total} 项 · 排队中`
  if (isCollectionPaused(overallStatus)) {
    summary = `${total} 项 · 已暂停`
  } else if (overallStatus === 'disabled') {
    summary = `${total} 项 · 未启用`
  } else if (collecting) {
    summary = `${counts} · ${progressText}`
  } else if (failed) {
    summary = `${total} 项 · ${failed} 项更新失败`
  } else if (completed === total) {
    summary = `${total} 项 · 全部最新`
  }
  return {
    summary,
    percent: total ? Math.round((completed / total) * 100) : 0,
    progressText: `${counts} 项 · ${progressText}`
  }
}

const EMPTY_PROGRESS = { percent: 0, track: 'bg-[#EFEFEF]', fill: '' }

export function resolveTaskProgress(status: UiCollectionTaskStatus) {
  switch (status) {
    case 'success':
      return { percent: 100, track: 'bg-[#10B981]/15', fill: 'bg-[#10B981]' }
    case 'running':
      return {
        percent: 64,
        track: 'bg-[#EA580C]/15',
        fill: 'bg-[#EA580C] animate-pulse motion-reduce:animate-none'
      }
    case 'failed':
      return { ...EMPTY_PROGRESS, track: 'bg-[#EA580C]/15' }
    default:
      return EMPTY_PROGRESS
  }
}

function normalizeText(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]/gu, '')
}

export function resolveDistinctCollectionDetail(
  detail: string | null | undefined,
  mainReason: string
): string | null {
  const text = friendlyCollectionText(detail)
  if (!text) {
    return null
  }
  const normalized = normalizeText(text)
  const normalizedReason = normalizeText(mainReason)
  return normalizedReason &&
    (normalized.includes(normalizedReason) || normalizedReason.includes(normalized))
    ? null
    : text
}
