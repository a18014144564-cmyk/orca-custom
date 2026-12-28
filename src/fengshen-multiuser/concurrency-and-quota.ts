import { createHash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { COMPANY_QUOTA_EXHAUSTED_MESSAGE, type FengshenUserContext } from './types'

type QueueWaiter = {
  grant: () => void
}

/**
 * Limits concurrent heavy subprocesses (`opencode` / headless Chromium) per tenant orcad
 * to 2-3 to prevent morning-peak OOM on 16GB hosts.
 */
export class HeavyProcessQueue {
  private active = 0
  private readonly waiters: QueueWaiter[] = []

  constructor(private readonly maxConcurrent = 3) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new Error('maxConcurrent must be a positive integer')
    }
  }

  get stats(): { active: number; queued: number; limit: number } {
    return { active: this.active, queued: this.waiters.length, limit: this.maxConcurrent }
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw signal.reason ?? new Error('aborted')
    }
    if (this.active < this.maxConcurrent) {
      this.active += 1
      return this.createRelease()
    }
    return new Promise<() => void>((resolveWait, rejectWait) => {
      let settled = false
      const onAbort = (): void => {
        if (settled) {
          return
        }
        settled = true
        const idx = this.waiters.indexOf(waiter)
        if (idx !== -1) {
          this.waiters.splice(idx, 1)
        }
        rejectWait(signal?.reason ?? new Error('aborted'))
      }
      const waiter: QueueWaiter = {
        grant: () => {
          if (settled) {
            return
          }
          settled = true
          signal?.removeEventListener('abort', onAbort)
          this.active += 1
          resolveWait(this.createRelease())
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.waiters.push(waiter)
    })
  }

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal)
    try {
      return await fn()
    } finally {
      release()
    }
  }

  private createRelease(): () => void {
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      this.active = Math.max(0, this.active - 1)
      const next = this.waiters.shift()
      if (next) {
        next.grant()
      }
    }
  }
}

/**
 * Injects 0..maxJitterSec (default 0..180s) jitter for on-the-hour 24h cron jobs
 * so morning 08:00/09:00 schedules do not stampede the server simultaneously.
 */
export function computeOnTheHourJitterMs(
  jobId: string,
  cronExpr: string,
  maxJitterSec = 180,
  randomFn?: () => number
): number {
  const fields = cronExpr.trim().split(/\s+/)
  if (fields.length < 5 || maxJitterSec <= 0) {
    return 0
  }
  const minuteField = fields[0]
  const isOnTheHour = minuteField === '0' || minuteField === '00'
  if (!isOnTheHour) {
    return 0
  }
  if (randomFn) {
    const clamped = Math.max(0, Math.min(1, randomFn()))
    return Math.floor(clamped * maxJitterSec * 1000)
  }
  // Stable hash-based spread across [0, maxJitterSec] seconds per jobId.
  const digest = createHash('sha256').update(jobId, 'utf8').digest()
  const value = digest.readUInt32BE(0)
  return (value % (maxJitterSec + 1)) * 1000
}

export function toBeijingDateKey(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 60 * 60_000).toISOString().slice(0, 10)
}

export function toBeijingMonthKey(now: Date = new Date()): string {
  return toBeijingDateKey(now).slice(0, 7)
}

const OPS_READONLY_ROLES = ['ops_readonly', 'ops_support', 'auditor_readonly']

export function isOpsReadonlyUser(user: Pick<FengshenUserContext, 'role' | 'roleCodes'>): boolean {
  return [user.role, ...user.roleCodes].some((role) =>
    OPS_READONLY_ROLES.includes(role.trim().toLowerCase())
  )
}

export function canManageTeamUsage(
  user: Pick<FengshenUserContext, 'isBoss' | 'isSuperAdmin' | 'role' | 'roleCodes'>
): boolean {
  return (
    !isOpsReadonlyUser(user) &&
    (user.isBoss === true ||
      user.isSuperAdmin === true ||
      ['owner', 'admin', 'caopan'].includes(user.role.trim().toLowerCase()) ||
      user.roleCodes.some((role) => ['boss', 'admin', 'caopan'].includes(role.trim().toLowerCase())))
  )
}

export type UsageModelTier = 'simple' | 'pro' | 'ultra' | 'other'
export type TierTokenBreakdown = Record<UsageModelTier, number>

type UsageTotals = { tokens: number; requests: number; byTier: TierTokenBreakdown }
export type DailyUserUsageRecord = UsageTotals & { username: string }
export type MonthlyArchiveEntry = UsageTotals & { users: Record<string, DailyUserUsageRecord> }
export type UsageDiskStateV2 = {
  version: 2
  daily: Record<string, Record<string, DailyUserUsageRecord>>
  monthlyArchive: Record<string, MonthlyArchiveEntry>
  customCaps: Record<string, number | null>
  monthlyQuotaOverride?: number | null
}

export type UsageQuotaSummaryResult = {
  period: 'today' | 'month'
  dateKey: string
  monthKey: string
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
  tierBreakdown: TierTokenBreakdown | null
  leaderboard: Array<{
    rank: number
    userId: number
    displayName: string
    requests: number
    used: number
    sharePercent: number
    dailyCap: number | null
    isCapExceeded: boolean
  }> | null
}

export type TokenCapCheckResult =
  | { allowed: true; usedToday: number; cap: number | null }
  | {
      allowed: false
      usedToday: number
      cap: number
      message: string
      reason?: 'company_monthly_quota_exceeded' | 'daily_token_cap_exceeded'
    }

const USAGE_MODEL_TIERS = ['simple', 'pro', 'ultra', 'other'] as const

function emptyUsageTotals(): UsageTotals {
  return { tokens: 0, requests: 0, byTier: { simple: 0, pro: 0, ultra: 0, other: 0 } }
}

function addUsage(target: UsageTotals, source: UsageTotals): void {
  target.tokens += source.tokens
  target.requests += source.requests
  for (const tier of USAGE_MODEL_TIERS) {
    target.byTier[tier] += source.byTier[tier]
  }
}

function addUserUsage(
  users: Record<string, DailyUserUsageRecord>,
  uid: string,
  source: DailyUserUsageRecord
): void {
  if (!/^[1-9]\d*$/.test(uid)) {
    return
  }
  const target = (users[uid] ??= { username: source.username, ...emptyUsageTotals() })
  target.username = source.username
  addUsage(target, source)
}

type PersistedDailyUsage = Record<
  string,
  Record<string, Pick<DailyUserUsageRecord, 'username' | 'tokens'> & Partial<UsageTotals>>
>

function normalizeDailyUsage(daily: PersistedDailyUsage): UsageDiskStateV2['daily'] {
  const normalized: UsageDiskStateV2['daily'] = {}
  for (const [dayKey, records] of Object.entries(daily)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || !records || typeof records !== 'object') {
      continue
    }
    const users: Record<string, DailyUserUsageRecord> = {}
    normalized[dayKey] = users
    for (const [uid, rec] of Object.entries(records)) {
      if (!/^[1-9]\d*$/.test(uid) || !rec || !Number.isFinite(rec.tokens) || rec.tokens < 0) {
        continue
      }
      users[uid] = {
        username: rec.username,
        tokens: rec.tokens,
        requests: rec.requests ?? (rec.tokens > 0 ? 1 : 0),
        byTier: rec.byTier ?? { simple: 0, pro: 0, ultra: 0, other: rec.tokens }
      }
    }
  }
  return normalized
}

export class DailyTokenQuotaGuard {
  private readonly filePath: string
  private state: UsageDiskStateV2 = { version: 2, daily: {}, monthlyArchive: {}, customCaps: {} }

  constructor(
    tenantRoot: string,
    private readonly defaultDailySoftCap = 200_000,
    private readonly defaultMonthlyCompanyQuota: number | null = null
  ) {
    this.filePath = join(resolve(tenantRoot), 'usage_daily.json')
    this.load()
  }

  private load(): void {
    if (!existsSync(this.filePath)) {
      return
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<
        Omit<UsageDiskStateV2, 'daily' | 'version'> & { daily: PersistedDailyUsage }
      >
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: 2,
          daily: normalizeDailyUsage(parsed.daily ?? {}),
          monthlyArchive: parsed.monthlyArchive ?? {},
          customCaps:
            parsed.customCaps && typeof parsed.customCaps === 'object' ? parsed.customCaps : {},
          ...(parsed.monthlyQuotaOverride !== undefined && {
            monthlyQuotaOverride: parsed.monthlyQuotaOverride
          })
        }
      }
    } catch {
      // Ignore corrupt usage file.
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp.${process.pid}.${Date.now()}`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(this.state, null, 2), undefined, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // Best-effort on Windows.
    }
    renameSync(tmp, this.filePath)
  }

  effectiveCapFor(user: Pick<FengshenUserContext, 'userId' | 'isBoss'>): number | null {
    if (user.isBoss) {
      return null
    }
    const key = String(user.userId)
    if (Object.prototype.hasOwnProperty.call(this.state.customCaps, key)) {
      return this.state.customCaps[key]
    }
    return this.defaultDailySoftCap
  }

  effectiveMonthlyCompanyQuota(): number | null {
    const override = this.state.monthlyQuotaOverride
    return override === undefined ? this.defaultMonthlyCompanyQuota : override
  }

  private monthDayKeys(monthKey: string): string[] {
    return Object.keys(this.state.daily).filter((dayKey) => dayKey.startsWith(`${monthKey}-`))
  }

  private companyMonthUsed(monthKey: string): number {
    let used = this.state.monthlyArchive[monthKey]?.tokens ?? 0
    for (const dayKey of this.monthDayKeys(monthKey)) {
      for (const record of Object.values(this.state.daily[dayKey])) {
        used += record.tokens
      }
    }
    return used
  }

  checkCanConsume(
    user: Pick<FengshenUserContext, 'userId' | 'isBoss'>,
    now = new Date()
  ): TokenCapCheckResult {
    const dayKey = toBeijingDateKey(now)
    const usedToday = this.state.daily[dayKey]?.[String(user.userId)]?.tokens ?? 0
    const monthlyQuota = this.effectiveMonthlyCompanyQuota()
    if (monthlyQuota !== null && this.companyMonthUsed(dayKey.slice(0, 7)) >= monthlyQuota) {
      return {
        allowed: false,
        reason: 'company_monthly_quota_exceeded',
        usedToday,
        cap: monthlyQuota,
        message: COMPANY_QUOTA_EXHAUSTED_MESSAGE
      }
    }
    const cap = this.effectiveCapFor(user)
    if (cap !== null && usedToday >= cap) {
      return {
        allowed: false,
        reason: 'daily_token_cap_exceeded',
        usedToday,
        cap,
        message: '您今日参谋对话额度已达上限，请联系企业管理员调整今日额度。'
      }
    }
    return { allowed: true, usedToday, cap }
  }

  compactArchive(now = new Date(), retentionDays = 90): void {
    const monthKey = toBeijingMonthKey(now)
    const cutoffKey = toBeijingDateKey(new Date(now.getTime() - retentionDays * 24 * 60 * 60_000))
    const expiredDays = Object.keys(this.state.daily)
      .filter((dayKey) => dayKey < cutoffKey && dayKey.slice(0, 7) !== monthKey)
      .sort()
    for (const dayKey of expiredDays) {
      const archiveMonthKey = dayKey.slice(0, 7)
      const archive = (this.state.monthlyArchive[archiveMonthKey] ??= {
        ...emptyUsageTotals(),
        users: {}
      })
      for (const [uid, record] of Object.entries(this.state.daily[dayKey])) {
        addUsage(archive, record)
        addUserUsage(archive.users, uid, record)
      }
      delete this.state.daily[dayKey]
    }
  }

  recordUsage(
    user: Pick<FengshenUserContext, 'userId' | 'username'>,
    tokens: number,
    now = new Date(),
    tier: UsageModelTier = 'other'
  ): number {
    const dayKey = toBeijingDateKey(now)
    const uid = String(user.userId)
    if (!Number.isFinite(tokens) || tokens <= 0) {
      return this.state.daily[dayKey]?.[uid]?.tokens ?? 0
    }
    const users = (this.state.daily[dayKey] ??= {})
    const record = (users[uid] ??= { username: user.username, ...emptyUsageTotals() })
    const roundedTokens = Math.round(tokens)
    record.username = user.username
    record.tokens += roundedTokens
    record.requests += 1
    record.byTier[tier] += roundedTokens
    this.compactArchive(now)
    this.persist()
    return record.tokens
  }

  setUserDailyCap(actor: FengshenUserContext, targetUserId: number, newCap: number | null): void {
    if (!canManageTeamUsage(actor)) {
      throw new Error('仅企业管理员（老板）可调整员工每日算力上限。')
    }
    if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
      throw new Error('员工用户 ID 必须为正整数。')
    }
    if (newCap !== null && (!Number.isInteger(newCap) || newCap <= 0)) {
      throw new Error('每日额度上限必须为正整数或 null（不限）。')
    }
    this.state.customCaps[String(targetUserId)] = newCap
    this.persist()
  }

  getUsageSummary(
    actor: FengshenUserContext,
    period: 'today' | 'month' = 'month',
    now = new Date()
  ): UsageQuotaSummaryResult {
    const dateKey = toBeijingDateKey(now)
    const monthKey = toBeijingMonthKey(now)
    const canManageTeam = canManageTeamUsage(actor)
    const actorId = String(actor.userId)
    const todayUsers = this.state.daily[dateKey] ?? {}
    const monthUsers: Record<string, DailyUserUsageRecord> = {}
    const today = emptyUsageTotals()
    const month = emptyUsageTotals()
    const personalMonth = emptyUsageTotals()
    const collectMonthUser = (uid: string, record: DailyUserUsageRecord): void => {
      if (uid === actorId) {
        addUsage(personalMonth, record)
      }
      if (canManageTeam && period === 'month') {
        addUserUsage(monthUsers, uid, record)
      }
    }
    const archived = this.state.monthlyArchive[monthKey]
    if (archived) {
      addUsage(month, archived)
      for (const [uid, record] of Object.entries(archived.users)) {
        collectMonthUser(uid, record)
      }
    }
    for (const dayKey of this.monthDayKeys(monthKey).sort()) {
      for (const [uid, record] of Object.entries(this.state.daily[dayKey])) {
        addUsage(month, record)
        if (dayKey === dateKey) {
          addUsage(today, record)
        }
        collectMonthUser(uid, record)
      }
    }

    const usedToday = todayUsers[actorId]?.tokens ?? 0
    const dailyCap = this.effectiveCapFor(actor)
    const monthlyQuota = this.effectiveMonthlyCompanyQuota()
    const selectedTotals = period === 'today' ? today : month
    const selectedUsers = period === 'today' ? todayUsers : monthUsers
    return {
      period,
      dateKey,
      monthKey,
      canManageTeam,
      personal: {
        usedToday,
        usedMonth: personalMonth.tokens,
        requestsToday: todayUsers[actorId]?.requests ?? 0,
        requestsMonth: personalMonth.requests,
        dailyCap,
        remainingToday: dailyCap === null ? null : Math.max(0, dailyCap - usedToday),
        capExceededToday: dailyCap !== null && usedToday >= dailyCap
      },
      company: {
        monthlyQuota,
        usedToday: today.tokens,
        usedMonth: month.tokens,
        requestsToday: today.requests,
        requestsMonth: month.requests,
        remainingMonth: monthlyQuota === null ? null : Math.max(0, monthlyQuota - month.tokens),
        usagePercent: monthlyQuota === null ? null : (month.tokens / monthlyQuota) * 100,
        quotaExceededMonth: monthlyQuota !== null && month.tokens >= monthlyQuota
      },
      tierBreakdown: canManageTeam ? selectedTotals.byTier : null,
      leaderboard: canManageTeam
        ? Object.entries(selectedUsers)
            .sort(([uidA, a], [uidB, b]) => b.tokens - a.tokens || Number(uidA) - Number(uidB))
            .map(([uid, record], index) => {
              const userId = Number(uid)
              const cap = this.effectiveCapFor({
                userId,
                isBoss: userId === actor.userId && actor.isBoss
              })
              return {
                rank: index + 1,
                userId,
                displayName: record.username,
                requests: record.requests,
                used: record.tokens,
                sharePercent:
                  selectedTotals.tokens > 0
                    ? Math.min(100, Math.round((record.tokens / selectedTotals.tokens) * 1000) / 10)
                    : 0,
                dailyCap: cap,
                isCapExceeded: cap !== null && (todayUsers[uid]?.tokens ?? 0) >= cap
              }
            })
        : null
    }
  }

  getDailyLeaderboard(now = new Date()): Array<{
    userId: number
    username: string
    tokens: number
    cap: number | null
  }> {
    const dayMap = this.state.daily[toBeijingDateKey(now)] ?? {}
    return Object.entries(dayMap)
      .map(([uidStr, rec]) => {
        const uid = Number.parseInt(uidStr, 10)
        const cap = Object.prototype.hasOwnProperty.call(this.state.customCaps, uidStr)
          ? this.state.customCaps[uidStr]
          : this.defaultDailySoftCap
        return { userId: uid, username: rec.username, tokens: rec.tokens, cap }
      })
      .sort((a, b) => b.tokens - a.tokens)
  }
}

export function isUpstreamQuotaExhaustedError(errorOrMessage: unknown): boolean {
  const status =
    errorOrMessage && typeof errorOrMessage === 'object' && 'status' in errorOrMessage
      ? Number((errorOrMessage as { status?: unknown }).status)
      : NaN
  if (status === 402) {
    return true
  }
  const text =
    typeof errorOrMessage === 'string'
      ? errorOrMessage
      : errorOrMessage instanceof Error
        ? errorOrMessage.message
        : JSON.stringify(errorOrMessage ?? '')
  return /\b402\b|quota[_ -]?exceeded|insufficient[_ -]?quota|payment[_ -]?required|\u989d\u5ea6\u5df2\u7528\u5c3d|\u4f59\u989d\u4e0d\u8db3/i.test(
    text
  )
}

export function formatFriendlyQuotaError(errorOrMessage: unknown): string | null {
  return isUpstreamQuotaExhaustedError(errorOrMessage) ? COMPANY_QUOTA_EXHAUSTED_MESSAGE : null
}
