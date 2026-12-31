import { useSyncExternalStore } from 'react'
import { callFengshenRpc } from './fengshen-rpc-client'

export type UsagePeriod = 'today' | 'month'
export type UsageMember = {
  rank: number
  userId: number
  displayName: string
  requests: number
  used: number
  usedPoints?: number
  sharePercent: number
  dailyCap: number | null
  dailyCapPoints?: number | null
  isCapExceeded: boolean
}
export type UsageSummary = {
  period: UsagePeriod
  canManageTeam: boolean
  unit?: 'compute_points' | 'tokens'
  personal: {
    usedToday: number
    usedMonth: number
    usedTodayPoints?: number
    usedMonthPoints?: number
    requestsToday: number
    requestsMonth: number
    dailyCap: number | null
    dailyCapPoints?: number | null
    remainingToday: number | null
    remainingTodayPoints?: number | null
    capExceededToday: boolean
  }
  company: {
    monthlyQuota: number | null
    monthlyQuotaPoints?: number | null
    usedToday: number
    usedMonth: number
    usedTodayPoints?: number
    usedMonthPoints?: number
    requestsToday: number
    requestsMonth: number
    remainingMonth: number | null
    remainingMonthPoints?: number | null
    usagePercent: number | null
    quotaExceededMonth: boolean
  }
  tierBreakdown: { simple: number; pro: number; ultra: number; other: number } | null
  tierBreakdownPoints?: { simple: number; pro: number; ultra: number; other: number } | null
  leaderboard: UsageMember[] | null
}
export type UsageQuotaStoreState = {
  summary: UsageSummary | null
  period: UsagePeriod
  loading: boolean
  loaded: boolean
  error: boolean
}

const wholeNumber = new Intl.NumberFormat('zh-CN')
const pointsNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const finePointsNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const compactPercent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

export function formatComputePoints(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  if (value > 0 && value < 0.1) {
    return finePointsNumber.format(Math.max(0.01, Math.round(value * 100) / 100))
  }
  return pointsNumber.format(Math.round(value * 10) / 10)
}

export function formatRemainingCompute(remaining: number, total: number): string {
  return `剩余 ${formatComputePoints(remaining)} / ${formatComputePoints(total)}`
}

export function formatQuota(value: number): string {
  return formatComputePoints(value)
}

export function formatCompactQuota(value: number): string {
  return formatComputePoints(value)
}

export function formatLimit(value: number | null): string {
  return value === null ? '不限量' : formatComputePoints(value)
}

export function formatPercent(value: number): string {
  return `${compactPercent.format(value)}%`
}

export function resolveSummaryComputeValues(summary: UsageSummary) {
  const { personal, company } = summary
  const usePoints =
    summary.unit === 'compute_points' ||
    company.monthlyQuotaPoints !== undefined ||
    company.usedMonthPoints !== undefined ||
    personal.usedTodayPoints !== undefined
  const companyTotal = usePoints ? (company.monthlyQuotaPoints ?? null) : company.monthlyQuota
  const companyUsedToday = usePoints ? (company.usedTodayPoints ?? 0) : company.usedToday
  const companyUsedMonth = usePoints ? (company.usedMonthPoints ?? 0) : company.usedMonth
  const companyRemaining =
    companyTotal === null
      ? null
      : usePoints
        ? (company.remainingMonthPoints ?? Math.max(0, companyTotal - companyUsedMonth))
        : (company.remainingMonth ?? Math.max(0, companyTotal - companyUsedMonth))
  const personalCap = usePoints ? (personal.dailyCapPoints ?? null) : personal.dailyCap
  const personalUsedToday = usePoints ? (personal.usedTodayPoints ?? 0) : personal.usedToday
  const personalUsedMonth = usePoints ? (personal.usedMonthPoints ?? 0) : personal.usedMonth
  const personalRemainingToday =
    personalCap === null
      ? null
      : usePoints
        ? (personal.remainingTodayPoints ?? Math.max(0, personalCap - personalUsedToday))
        : (personal.remainingToday ?? Math.max(0, personalCap - personalUsedToday))
  const tierBreakdown = usePoints
    ? (summary.tierBreakdownPoints ?? summary.tierBreakdown)
    : summary.tierBreakdown
  return {
    usePoints,
    companyTotal,
    companyUsedToday,
    companyUsedMonth,
    companyRemaining,
    personalCap,
    personalUsedToday,
    personalUsedMonth,
    personalRemainingToday,
    tierBreakdown
  }
}

export function safeMemberName(name: string, rank: number): string {
  const trimmed = name.trim()
  return /^[\p{Script=Han}]{1,16}(?:[·・][\p{Script=Han}]{1,16})*$/u.test(trimmed) &&
    trimmed.length <= 24
    ? trimmed
    : `成员 ${wholeNumber.format(rank)}`
}

export function clampUsagePercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
}

export function computeDailyUsagePercent(used: number, cap: number | null): number | null {
  if (cap === null) {
    return null
  }
  if (cap <= 0) {
    return used > 0 ? 100 : 0
  }
  return Math.min(100, Math.max(0, (used / cap) * 100))
}

export function resolveCompanyStatusBadge(company: UsageSummary['company']) {
  const total =
    company.monthlyQuotaPoints !== undefined ? company.monthlyQuotaPoints : company.monthlyQuota
  const remaining =
    company.monthlyQuotaPoints !== undefined ? company.remainingMonthPoints : company.remainingMonth
  if (total === null) {
    return { label: '不限量', tone: 'neutral', detail: '公司暂未设置每月观澜算力上限。' } as const
  }
  if (company.quotaExceededMonth || remaining === 0) {
    return {
      label: '当月已用尽',
      tone: 'danger',
      detail: '本公司当月观澜算力已用尽，请联系企业管理员补充算力。'
    } as const
  }
  if ((company.usagePercent ?? 0) >= 90) {
    return {
      label: '算力紧张',
      tone: 'warning',
      detail: '公司本月观澜算力余量偏紧，请按需使用。'
    } as const
  }
  return { label: '算力充裕', tone: 'healthy', detail: '公司本月观澜算力充裕，可正常使用。' } as const
}

type SidebarQuotaView =
  | { unlimited: true; label: string; percentText: null; barPercent: null; tone: 'healthy' }
  | {
      unlimited: false
      label: string
      percentText: string
      barPercent: number
      tone: 'healthy' | 'warning' | 'danger'
    }

export function resolveSidebarQuotaView(summary: UsageSummary): SidebarQuotaView {
  const { canManageTeam, company, personal } = summary
  const values = resolveSummaryComputeValues(summary)
  const cap = canManageTeam ? values.companyTotal : values.personalCap
  if (cap === null) {
    return {
      unlimited: true,
      label: '观澜算力 · 不限量',
      percentText: null,
      barPercent: null,
      tone: 'healthy'
    }
  }
  const remaining = (canManageTeam ? values.companyRemaining : values.personalRemainingToday) ?? 0
  const rawPercent =
    (canManageTeam
      ? company.usagePercent
      : computeDailyUsagePercent(values.personalUsedToday, cap)) ?? 0
  const pct = Number.isFinite(rawPercent) ? rawPercent : 0
  const exceeded = canManageTeam ? company.quotaExceededMonth : personal.capExceededToday
  const exhausted = exceeded || remaining <= 0 || pct >= 100
  return {
    unlimited: false,
    label: formatRemainingCompute(remaining, cap),
    percentText: formatPercent(pct),
    barPercent: clampUsagePercent(pct),
    tone: exhausted ? 'danger' : pct >= 80 ? 'warning' : 'healthy'
  }
}

const initialState: UsageQuotaStoreState = {
  summary: null,
  period: 'today',
  loading: false,
  loaded: false,
  error: false
}
let state = initialState
let requestSequence = 0
const listeners = new Set<() => void>()

function publish(next: UsageQuotaStoreState): void {
  state = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getUsageQuotaSnapshot(): UsageQuotaStoreState {
  return state
}

export function useUsageQuotaStore(): UsageQuotaStoreState {
  return useSyncExternalStore(subscribe, getUsageQuotaSnapshot, getUsageQuotaSnapshot)
}

export async function refreshUsageQuota(
  period: UsagePeriod = state.period,
  options?: { silent?: boolean }
): Promise<UsageSummary | null> {
  const request = ++requestSequence
  publish({ ...state, period, loading: true, error: false })
  try {
    const summary = await callFengshenRpc<UsageSummary>('fengshen.usage.summary', { period })
    if (request !== requestSequence) {
      return null
    }
    if (!summary?.personal || !summary.company || typeof summary.canManageTeam !== 'boolean') {
      throw new Error('额度统计暂时无法读取。')
    }
    publish({ summary, period, loaded: true, loading: false, error: false })
    return summary
  } catch {
    if (request === requestSequence) {
      publish({ ...state, loaded: true, loading: false, error: !options?.silent })
    }
    return null
  }
}

export function setUsageQuotaSummaryForTest(summary: UsageSummary | null): void {
  requestSequence += 1
  publish({ ...initialState, summary, period: summary?.period ?? 'today', loaded: true })
}

export function resetUsageQuotaStore(): void {
  requestSequence += 1
  publish(initialState)
}
