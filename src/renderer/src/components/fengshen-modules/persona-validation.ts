import type { UiCollectionStatus, UiEmployeePersona } from './fengshen-rpc-client'
import type { ManagedUserSummary } from './types'

export function validateClientPersonaName(
  raw: string,
  options?: { allowEmpty?: boolean }
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return options?.allowEmpty
      ? { ok: true, value: '' }
      : { ok: false, error: '请先输入 1～16 个字的称呼' }
  }
  if (Array.from(trimmed).length > 16) {
    return { ok: false, error: '称呼最多 16 个字，请精简后再试' }
  }
  const normalized = trimmed.normalize('NFKC')
  if (
    /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(trimmed) ||
    /[#`<>{}\x5B\x5D*|\\"';$\u2018\u2019\u201C\u201D]/.test(normalized) ||
    /ignore|system|prompt|sql|token|password|secret|cookie|admin|root|\u5BC6\u7801|\u5BC6\u94A5|\u53E3\u4EE4|\u4EE4\u724C|\u5FFD\u7565|\u8D8A\u6743|\u7CFB\u7EDF\u6307\u4EE4/iu.test(
      normalized
    )
  ) {
    return { ok: false, error: '称呼不能包含特殊符号或敏感词，请换一个顺口的称呼' }
  }
  return { ok: true, value: trimmed }
}

export function resolveGreetingDisplayName(
  personaDisplayName?: string | null,
  user?: Pick<ManagedUserSummary, 'displayName' | 'username'>
): string {
  const username = user?.username?.trim().toLowerCase()
  for (const candidate of [personaDisplayName?.trim(), user?.displayName?.trim()]) {
    if (candidate && candidate.toLowerCase() !== username) {
      return candidate
    }
  }
  return ''
}

export function formatPersonaEntryLabel(
  persona: Pick<UiEmployeePersona, 'aiName' | 'userCallName'> | null
): string {
  const { aiName, userCallName } = persona ?? {}
  if (aiName && userCallName) {
    return `参谋称呼：${aiName} · 叫我「${userCallName}」`
  }
  if (aiName) {
    return `参谋称呼：${aiName}`
  }
  return userCallName ? `专属称呼：叫我「${userCallName}」` : '给参谋起个名字'
}

export const CORE_FAST_TASK_SPECS = [
  { taskKey: 'roster', label: '骑手花名册' },
  { taskKey: 'realtime', label: '实时运营' },
  { taskKey: 'attendance', label: '实时考勤' },
  { taskKey: 't1', label: '每日经营汇总' }
] as const

export function isBossOrCollectionManager(
  user: ManagedUserSummary,
  status: UiCollectionStatus | null
): boolean {
  return Boolean(
    user.is_boss || user.is_superadmin || user.role === 'owner' || user.role === 'admin' || status?.canManage
  )
}

export function doesCollectionNeedLogin(status: UiCollectionStatus): boolean {
  return (
    status.overallStatus === 'paused_login_expired' ||
    status.overallStatus === 'paused_company_mismatch' ||
    status.overallStatus === 'locked' ||
    status.diagnosis.suggestedAction === 'relogin_required' ||
    status.diagnosis.suggestedAction === 'company_mismatch' ||
    status.diagnosis.suggestedAction === 'unlock_and_retry'
  )
}

export function hasAnyCoreFastCompletion(status: UiCollectionStatus): boolean {
  return status.tasks.length === 0
    ? Boolean(status.lastSuccessAt)
    : status.tasks.some(
        (task) =>
          CORE_FAST_TASK_SPECS.some(({ taskKey }) => taskKey === task.taskKey) &&
          (task.status === 'success' || Boolean(task.lastSuccessAt))
      )
}

type CoreTaskProgress = {
  taskKey: string
  label: string
  state: 'queued' | 'running' | 'done' | 'retry'
  stateLabel: string
  detail: string | null
}

export function mapCoreTaskProgress(status: UiCollectionStatus | null): CoreTaskProgress[] {
  return CORE_FAST_TASK_SPECS.map((spec) => {
    const task = status?.tasks.find(({ taskKey }) => taskKey === spec.taskKey)
    switch (task?.status) {
      case 'success':
        return { ...spec, state: 'done', stateLabel: '已入库', detail: null }
      case 'running':
        return { ...spec, state: 'running', stateLabel: '采集中', detail: null }
      case 'failed':
      case 'paused':
        return { ...spec, state: 'retry', stateLabel: '需重试', detail: '这项数据暂未拉取成功' }
      default:
        return { ...spec, state: 'queued', stateLabel: '排队中', detail: null }
    }
  })
}

export function buildOnboardingStarterPrompts(options: {
  aiName: string
  isStationSeat: boolean
}): Array<{ title: string; prompt: string }> {
  const name = options.aiName.trim() || '观澜参谋'
  return options.isStationSeat
    ? [
        { title: '今日实时单量与准时率', prompt: `${name}，帮我看看我负责站点今天的实时单量和准时率怎么样？` },
        { title: '今日出勤与排班缺口', prompt: `${name}，帮我查一下所辖站点今天的在岗出勤和排班缺口。` },
        { title: '近期站点异常单排查', prompt: `${name}，帮我盯一下所辖站点最近有哪些超时或异常风险需要马上处理？` }
      ]
    : [
        { title: '今日实时单量与准时率', prompt: `${name}，帮我看看今天实时单量和准时率怎么样？` },
        { title: '最近一天商圈片盈亏', prompt: `${name}，帮我汇总昨天各商圈片的完单、收入和预估盈亏，挑出波动最大的站点。` },
        { title: '团队花名册与出勤缺口', prompt: `${name}，帮我看看现在团队花名册和实时出勤缺口，顺便列出今天最该盯紧的 3 件事。` }
      ]
}
