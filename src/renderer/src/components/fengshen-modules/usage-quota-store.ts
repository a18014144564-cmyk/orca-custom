import { useSyncExternalStore } from 'react'
import { callFengshenRpc } from './fengshen-rpc-client'

export type UsagePeriod = 'today' | 'month'
export type UsageMember = {
  rank: number
  userId: number
  displayName: string
  requests: number
  used: number
  sharePercent: number
  dailyCap: number | null
  isCapExceeded: boolean
}
export type UsageSummary = {
  period: UsagePeriod
  canManageTeam: boolean
  personal: {
    usedToday: number
    usedMonth: number
    requestsToday: number
    requestsMonth: number
    dailyCap: number | null
    remainingToday: number | null
    capExceededToday: boolean
  }
  company: {
    monthlyQuota: number | null
    usedToday: number
    usedMonth: number
    requestsToday: number
    requestsMonth: number
    remainingMonth: number | null
    usagePercent: number | null
    quotaExceededMonth: boolean
  }
  tierBreakdown: { simple: number; pro: number; ultra: number; other: number } | null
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
const tenThousands = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })
const compactTenThousands = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

export function formatQuota(value: number): string {
  return value >= 10_000
    ? `${tenThousands.format(value / 10_000)} 万额度`
    : `${wholeNumber.format(value)} 额度`
}

export function formatCompactQuota(value: number): string {
  return value >= 10_000
    ? `${compactTenThousands.format(value / 10_000)} 万`
    : wholeNumber.format(value)
}

export function formatLimit(value: number | null): string {
  return value === null ? '不限量' : formatQuota(value)
}

export function formatPercent(value: number): string {
  return `${compactTenThousands.format(value)}%`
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
  if (company.monthlyQuota === null) {
    return { label: '不限量', tone: 'neutral', detail: '公司没有设置每月额度上限。' } as const
  }
  if (company.quotaExceededMonth || company.remainingMonth === 0) {
    return {
      label: '当月已用尽',
      tone: 'danger',
      detail: '公司本月额度已用完，可联系管理员。'
    } as const
  }
  if ((company.usagePercent ?? 0) >= 90) {
    return {
      label: '额度紧张',
      tone: 'warning',
      detail: '公司本月额度快用完了，请按需使用。'
    } as const
  }
  return { label: '额度充裕', tone: 'healthy', detail: '公司本月还有额度，可以继续使用。' } as const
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
  const prefix = canManageTeam ? '本月' : '今日'
  const cap = canManageTeam ? company.monthlyQuota : personal.dailyCap
  if (cap === null) {
    return {
      unlimited: true,
      label: `${prefix}不限量 · 充裕`,
      percentText: null,
      barPercent: null,
      tone: 'healthy'
    }
  }
  const remaining = (canManageTeam ? company.remainingMonth : personal.remainingToday) ?? 0
  const rawPercent =
    (canManageTeam ? company.usagePercent : computeDailyUsagePercent(personal.usedToday, cap)) ?? 0
  const pct = Number.isFinite(rawPercent) ? rawPercent : 0
  const exceeded = canManageTeam ? company.quotaExceededMonth : personal.capExceededToday
  const exhausted = exceeded || remaining <= 0 || pct >= 100
  return {
    unlimited: false,
    label: `${prefix}余 ${formatCompactQuota(remaining)}`,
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
