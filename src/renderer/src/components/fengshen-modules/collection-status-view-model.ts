import type {
  UiCollectionActionInput,
  UiCollectionMode,
  UiCollectionOverallStatus,
  UiCollectionStatus,
  UiCollectionSuggestedAction,
  UiCollectionTaskItem,
  UiCollectionTaskStatus,
  UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'

const DAILY_TASKS: { name: string; keys: string[] }[] = [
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
export const RECHECK_TITLES: Record<UiRemoteLoginRecheckResult['outcome'], string> = {
  rechecking: '登录复检中：正在核验最新登录状态…',
  recovered: '登录复检：已恢复',
  needs_attention: '登录复检：仍需处理'
}

export const ORANGE_BADGE = 'bg-[#EA580C]/12 text-[#C2410C]'
const GREEN_BADGE = 'bg-[#10B981]/12 text-[#047857]'
const GRAY_BADGE = 'bg-[#F4F4F5] text-[#666666]'
export const ATTENTION_CARD = 'border-[#F5C5A6] bg-[#FFF8F4]'
export const BADGE_BASE =
  'inline-flex w-fit shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium'
export const PRIMARY_BUTTON =
  'inline-flex h-9 items-center justify-center rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C] disabled:opacity-50'
export const SECONDARY_BUTTON =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#0D0D0D] transition-colors hover:bg-[#F7F7F7] disabled:opacity-50'
export const TEXT_BUTTON =
  'inline-flex shrink-0 items-center gap-1 font-medium text-[#555555] transition-colors hover:text-[#0D0D0D] disabled:opacity-50'

const STATUS_HELP: Record<UiCollectionOverallStatus, [string, string]> = {
  normal: ['各项经营数据将按计划自动更新，暂时无需处理。', ''],
  collecting: ['', ''],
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
  relogin_required: ['登录已过期，暂时无法更新数据。', '请企业管理员重新登录风神。'],
  company_mismatch: ['风神登录的企业与当前企业不一致。', '请企业管理员选择正确的企业重新登录。'],
  unlock_and_retry: ['采集已暂停并开启保护。', '请企业管理员解除保护后重试。'],
  switch_to_cloud: ['当前采集方式未能正常更新数据。', '请企业管理员尝试切换为云端托管。'],
  escalate_to_ops: ['这次异常需要进一步排查。', '暂时不需要重新登录。']
}
const STATUS_TITLES: Record<UiCollectionOverallStatus, [string, string]> = {
  normal: ['采集需要处理', '待处理'],
  collecting: ['采集需要处理', '待处理'],
  paused_login_expired: ['采集已暂停 · 登录已过期', '已暂停'],
  paused_company_mismatch: ['采集已暂停 · 企业不匹配', '已暂停'],
  locked: ['采集已暂停 · 保护锁定', '已暂停'],
  disabled: ['数据采集暂未启用', '未启用'],
  unknown: ['采集状态暂未确认', '暂未确认']
}

export function isCollectionPaused(status: UiCollectionOverallStatus): boolean {
  return (
    status === 'paused_login_expired' || status === 'paused_company_mismatch' || status === 'locked'
  )
}

export function resolveCollectionOverallStatus(
  data: UiCollectionStatus
): UiCollectionOverallStatus {
  return data.overallStatus === 'normal' &&
    data.diagnosis.suggestedAction === 'none' &&
    data.tasks.some((task) => task.status === 'running')
    ? 'collecting'
    : data.overallStatus
}

function resolvePrimaryAction(
  data: UiCollectionStatus,
  status: UiCollectionOverallStatus
): { label: string; input: UiCollectionActionInput | null } | null {
  if (!data.canManage) {
    return null
  }
  const { suggestedAction } = data.diagnosis
  const loginBlocked = status === 'paused_login_expired' || status === 'paused_company_mismatch'
  if (
    suggestedAction === 'relogin_required' ||
    suggestedAction === 'company_mismatch' ||
    (suggestedAction === 'none' && loginBlocked)
  ) {
    return { label: '远程登录风神', input: null }
  }
  if (suggestedAction === 'unlock_and_retry' && !loginBlocked) {
    return { label: '一键解除保护并重试', input: { action: 'unlock_and_retry' } }
  }
  return suggestedAction === 'switch_to_cloud'
    ? { label: '切换为云端托管', input: { action: 'switch_mode', mode: 'cloud' } }
    : null
}

function buildMainCardCopy(data: UiCollectionStatus, status: UiCollectionOverallStatus) {
  const action = data.diagnosis.suggestedAction
  const attention = action !== 'none' || (status !== 'normal' && status !== 'collecting')
  if (!attention) {
    const collecting = status === 'collecting'
    return {
      attention,
      collecting,
      title: collecting ? '数据正在采集中' : '数据采集运行正常',
      badge: collecting ? '采集中' : '运行正常',
      badgeClass: collecting ? ORANGE_BADGE : GREEN_BADGE,
      cardClass: collecting ? 'border-[#F5C5A6]/80 bg-[#FFFBF7]' : 'border-[#BBE5CE] bg-[#F3FBF6]',
      mainReason: STATUS_HELP[status][0],
      mainSuggestion: ''
    }
  }
  const [title, badge] = STATUS_TITLES[status]
  const [reason, suggestion] = action === 'none' ? STATUS_HELP[status] : ACTION_HELP[action]
  const mainReason = plainCopy(data.diagnosis.reason) || reason
  return {
    attention,
    collecting: false,
    title,
    badge,
    badgeClass: ORANGE_BADGE,
    cardClass: ATTENTION_CARD,
    mainReason,
    mainSuggestion: distinctCopy(plainCopy(data.diagnosis.suggestion) || suggestion, mainReason)
  }
}

export function formatTime(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) {
    return '暂无记录'
  }
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
}

export function plainCopy(value: string | null | undefined): string {
  const text = value?.trim() ?? ''
  return /^[\p{Script=Han}0-9 ，。！？；、：“”‘’（）《》「」…—,.!?:;()-]{1,180}$/u.test(text) &&
    /\p{Script=Han}/u.test(text) &&
    !/4403|4409|状态码|令牌|接口|租户/.test(text)
    ? text
    : ''
}

export function friendlyError(error: unknown): string {
  return (error instanceof Error && plainCopy(error.message)) || '暂时无法完成操作，请稍后重试。'
}

function normalizeCopy(text: string): string {
  return text
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .replace(/风神/g, '')
    .replace(/登录(?:状态)?(?:已)?(?:过期|失效)/g, '登录过期')
    .replace(/登录的企业与当前企业(?:不一致|不匹配)|企业不一致/g, '企业不匹配')
}

export function distinctCopy(value: string, ...references: string[]): string {
  const text = normalizeCopy(value)
  const normalized = references.map(normalizeCopy)
  const repeated = normalized.some((ref) => ref && (ref.includes(text) || text.includes(ref)))
  return text && !repeated ? value : ''
}

export type ProgressVisual = { value: number; track: string; fill?: string }
type TaskVisual = ProgressVisual & { label: string; badge: string }
const TASK_VISUALS: Record<UiCollectionTaskStatus, TaskVisual> = {
  success: {
    label: '已更新',
    badge: GREEN_BADGE,
    value: 100,
    track: 'bg-[#10B981]/15',
    fill: 'bg-[#10B981]'
  },
  running: {
    label: '采集中',
    badge: ORANGE_BADGE,
    value: 65,
    track: 'bg-[#EA580C]/15',
    fill: 'bg-[#EA580C] animate-pulse'
  },
  pending: {
    label: '排队中',
    badge: GRAY_BADGE,
    value: 15,
    track: 'bg-[#EFEFEF]',
    fill: 'bg-[#D4D4D8]'
  },
  failed: {
    label: '更新失败',
    badge: ORANGE_BADGE,
    value: 30,
    track: 'bg-[#EA580C]/12',
    fill: 'bg-[#EA580C]'
  },
  paused: { label: '已暂停', badge: ORANGE_BADGE, value: 0, track: 'bg-[#F5C5A6]/40' },
  disabled: { label: '未启用', badge: GRAY_BADGE, value: 0, track: 'bg-[#EFEFEF]' },
  unknown: { label: '暂无记录', badge: GRAY_BADGE, value: 0, track: 'bg-[#EFEFEF]' }
}

export type TaskProgress = {
  name: string
  task: UiCollectionTaskItem | undefined
  status: UiCollectionTaskStatus
  visual: TaskVisual
  failure: string
}

function buildTaskProgress(
  data: UiCollectionStatus,
  paused: boolean,
  { mainReason, mainSuggestion }: { mainReason: string; mainSuggestion: string }
): TaskProgress[] {
  return DAILY_TASKS.map(({ name, keys }) => {
    const task = data.tasks.find((item) => item.name === name || keys.includes(item.taskKey))
    const rawStatus = task?.status ?? 'unknown'
    const status = paused && rawStatus === 'failed' ? 'paused' : rawStatus
    const failure =
      status === 'failed'
        ? distinctCopy(
            plainCopy(task?.failureSummary) || '本次更新未完成，请稍后重试。',
            mainReason,
            mainSuggestion
          )
        : ''
    return { name, task, status, visual: TASK_VISUALS[status], failure }
  })
}

function buildTaskSectionSummary(
  tasks: TaskProgress[],
  status: UiCollectionOverallStatus,
  { done, counts, current }: { done: number; counts: string; current: string },
  collecting: boolean
) {
  const total = tasks.length
  const failed = tasks.filter((task) => task.status === 'failed').length
  if (isCollectionPaused(status)) {
    return { label: `${total} 项 · 已暂停`, badge: ORANGE_BADGE }
  }
  if (status === 'disabled') {
    return { label: `${total} 项 · 未启用`, badge: GRAY_BADGE }
  }
  if (collecting) {
    return { label: `${counts} · ${current}`, badge: ORANGE_BADGE }
  }
  if (failed) {
    return { label: `${total} 项 · ${failed} 项更新失败`, badge: ORANGE_BADGE }
  }
  return done === total
    ? { label: `${total} 项 · 全部最新`, badge: GREEN_BADGE }
    : { label: `${counts} · 等待更新`, badge: GRAY_BADGE }
}

export function buildCollectionView(data: UiCollectionStatus) {
  const status = resolveCollectionOverallStatus(data)
  const main = buildMainCardCopy(data, status)
  const tasks = buildTaskProgress(data, isCollectionPaused(status), main)
  const done = tasks.filter((task) => task.status === 'success').length
  const running = tasks.find((task) => task.status === 'running')
  const counts = `已完成 ${done} / ${tasks.length}`
  const current = running ? `正在同步 ${running.name}` : '采集中'
  return {
    main,
    tasks,
    action: resolvePrimaryAction(data, status),
    summary: buildTaskSectionSummary(tasks, status, { done, counts, current }, main.collecting),
    progress: {
      value: Math.round((done / tasks.length) * 100),
      track: 'bg-[#EA580C]/15',
      fill: 'bg-[#EA580C]'
    },
    progressLabel: `${counts} 项 · ${current}`
  }
}
