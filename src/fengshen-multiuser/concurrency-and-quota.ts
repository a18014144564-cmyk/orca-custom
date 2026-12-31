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
import {
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  estimateComputePointsFromTokens,
  roundComputePoints,
  type FengshenUserContext
} from './types'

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

type UsageTotals = {
  tokens: number
  points: number
  requests: number
  byTier: TierTokenBreakdown
  byTierPoints: TierTokenBreakdown
}
export type DailyUserUsageRecord = UsageTotals & { username: string }
export type MonthlyArchiveEntry = UsageTotals & { users: Record<string, DailyUserUsageRecord> }
export type UsageDiskStateV2 = {
  version: 2
  daily: Record<string, Record<string, DailyUserUsageRecord>>
  monthlyArchive: Record<string, MonthlyArchiveEntry>
  customCaps: Record<string, number | null>
  customCapPoints?: Record<string, number | null>
  monthlyQuotaOverride?: number | null
  monthlyQuotaPointsOverride?: number | null
}

export type UsageQuotaSummaryResult = {
  period: 'today' | 'month'
  dateKey: string
  monthKey: string
  canManageTeam: boolean
  unit?: 'compute_points' | 'tokens'
  personal: {
    usedToday: number
    usedMonth: number
    usedTodayPoints: number
    usedMonthPoints: number
    requestsToday: number
    requestsMonth: number
    dailyCap: number | null
    dailyCapPoints: number | null
    remainingToday: number | null
    remainingTodayPoints: number | null
    capExceededToday: boolean
  }
  company: {
    monthlyQuota: number | null
    monthlyQuotaPoints: number | null
    usedToday: number
    usedMonth: number
    usedTodayPoints: number
    usedMonthPoints: number
    requestsToday: number
    requestsMonth: number
    remainingMonth: number | null
    remainingMonthPoints: number | null
    usagePercent: number | null
    quotaExceededMonth: boolean
  }
  tierBreakdown: TierTokenBreakdown | null
  tierBreakdownPoints: TierTokenBreakdown | null
  leaderboard: Array<{
    rank: number
    userId: number
    displayName: string
    requests: number
    used: number
    usedPoints: number
    sharePercent: number
    dailyCap: number | null
    dailyCapPoints: number | null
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
  return {
    tokens: 0,
    points: 0,
    requests: 0,
    byTier: { simple: 0, pro: 0, ultra: 0, other: 0 },
    byTierPoints: { simple: 0, pro: 0, ultra: 0, other: 0 }
  }
}

function deriveTierPoints(
  byTier: TierTokenBreakdown,
  rawByTierPoints?: Partial<TierTokenBreakdown>
): TierTokenBreakdown {
  if (rawByTierPoints && typeof rawByTierPoints === 'object') {
    const simple = Number(rawByTierPoints.simple)
    const pro = Number(rawByTierPoints.pro)
    const ultra = Number(rawByTierPoints.ultra)
    const other = Number(rawByTierPoints.other)
    if (
      Number.isFinite(simple) &&
      Number.isFinite(pro) &&
      Number.isFinite(ultra) &&
      Number.isFinite(other)
    ) {
      return {
        simple: roundComputePoints(simple),
        pro: roundComputePoints(pro),
        ultra: roundComputePoints(ultra),
        other: roundComputePoints(other)
      }
    }
  }
  return {
    simple: estimateComputePointsFromTokens(byTier.simple, 'simple'),
    pro: estimateComputePointsFromTokens(byTier.pro, 'pro'),
    ultra: estimateComputePointsFromTokens(byTier.ultra, 'ultra'),
    other: estimateComputePointsFromTokens(byTier.other, 'other')
  }
}

function sumTierPoints(byTierPoints: TierTokenBreakdown): number {
  return roundComputePoints(
    byTierPoints.simple + byTierPoints.pro + byTierPoints.ultra + byTierPoints.other
  )
}

function addUsage(target: UsageTotals, source: UsageTotals): void {
  target.tokens += source.tokens
  target.points = roundComputePoints(target.points + source.points)
  target.requests += source.requests
  for (const tier of USAGE_MODEL_TIERS) {
    target.byTier[tier] += source.byTier[tier]
    target.byTierPoints[tier] = roundComputePoints(
      target.byTierPoints[tier] + source.byTierPoints[tier]
    )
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

type PersistedMonthlyArchive = Record<
  string,
  Partial<UsageTotals> & {
    users?: Record<
      string,
      Pick<DailyUserUsageRecord, 'username' | 'tokens'> & Partial<UsageTotals>
    >
  }
>

function normalizeUserRecord(
  rec: Pick<DailyUserUsageRecord, 'username' | 'tokens'> & Partial<UsageTotals>
): DailyUserUsageRecord {
  const byTier: TierTokenBreakdown = rec.byTier ?? {
    simple: 0,
    pro: 0,
    ultra: 0,
    other: rec.tokens
  }
  const byTierPoints = deriveTierPoints(byTier, rec.byTierPoints)
  const points =
    typeof rec.points === 'number' && Number.isFinite(rec.points) && rec.points >= 0
      ? roundComputePoints(rec.points)
      : sumTierPoints(byTierPoints)
  return {
    username: rec.username,
    tokens: rec.tokens,
    points,
    requests: rec.requests ?? (rec.tokens > 0 ? 1 : 0),
    byTier,
    byTierPoints
  }
}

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
      users[uid] = normalizeUserRecord(rec)
    }
  }
  return normalized
}

function normalizeMonthlyArchive(
  archive: PersistedMonthlyArchive | undefined
): UsageDiskStateV2['monthlyArchive'] {
  const normalized: UsageDiskStateV2['monthlyArchive'] = {}
  if (!archive || typeof archive !== 'object') {
    return normalized
  }
  for (const [monthKey, entry] of Object.entries(archive)) {
    if (!/^\d{4}-\d{2}$/.test(monthKey) || !entry || typeof entry !== 'object') {
      continue
    }
    const tokens =
      typeof entry.tokens === 'number' && Number.isFinite(entry.tokens) && entry.tokens >= 0
        ? entry.tokens
        : 0
    const byTier: TierTokenBreakdown = entry.byTier ?? {
      simple: 0,
      pro: 0,
      ultra: 0,
      other: tokens
    }
    const byTierPoints = deriveTierPoints(byTier, entry.byTierPoints)
    const points =
      typeof entry.points === 'number' && Number.isFinite(entry.points) && entry.points >= 0
        ? roundComputePoints(entry.points)
        : sumTierPoints(byTierPoints)
    const users: Record<string, DailyUserUsageRecord> = {}
    if (entry.users && typeof entry.users === 'object') {
      for (const [uid, rec] of Object.entries(entry.users)) {
        if (!/^[1-9]\d*$/.test(uid) || !rec || !Number.isFinite(rec.tokens) || rec.tokens < 0) {
          continue
        }
        users[uid] = normalizeUserRecord(rec)
      }
    }
    normalized[monthKey] = {
      tokens,
      points,
      requests: entry.requests ?? (tokens > 0 ? 1 : 0),
      byTier,
      byTierPoints,
      users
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
    private readonly defaultMonthlyCompanyQuota: number | null = null,
    private readonly defaultDailyComputeSoftCap: number | null = null,
    private readonly defaultMonthlyComputeQuota: number | null = null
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
        Omit<UsageDiskStateV2, 'daily' | 'monthlyArchive' | 'version'> & {
          daily: PersistedDailyUsage
          monthlyArchive: PersistedMonthlyArchive
        }
      >
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: 2,
          daily: normalizeDailyUsage(parsed.daily ?? {}),
          monthlyArchive: normalizeMonthlyArchive(parsed.monthlyArchive),
          customCaps:
            parsed.customCaps && typeof parsed.customCaps === 'object' ? parsed.customCaps : {},
          ...(parsed.customCapPoints && typeof parsed.customCapPoints === 'object'
            ? { customCapPoints: parsed.customCapPoints }
            : {}),
          ...(parsed.monthlyQuotaOverride !== undefined && {
            monthlyQuotaOverride: parsed.monthlyQuotaOverride
          }),
          ...(parsed.monthlyQuotaPointsOverride !== undefined && {
            monthlyQuotaPointsOverride: parsed.monthlyQuotaPointsOverride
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

  effectiveComputeCapFor(user: Pick<FengshenUserContext, 'userId' | 'isBoss'>): number | null {
    if (user.isBoss) {
      return null
    }
    const key = String(user.userId)
    if (
      this.state.customCapPoints &&
      Object.prototype.hasOwnProperty.call(this.state.customCapPoints, key)
    ) {
      return this.state.customCapPoints[key]
    }
    return this.defaultDailyComputeSoftCap
  }

  effectiveMonthlyCompanyQuota(): number | null {
    const override = this.state.monthlyQuotaOverride
    return override === undefined ? this.defaultMonthlyCompanyQuota : override
  }

  effectiveMonthlyComputeQuota(): number | null {
    const override = this.state.monthlyQuotaPointsOverride
    return override === undefined ? this.defaultMonthlyComputeQuota : override
  }

  private isComputeMode(): boolean {
    return (
      this.effectiveMonthlyComputeQuota() !== null ||
      this.defaultDailyComputeSoftCap !== null ||
      Boolean(this.state.customCapPoints && Object.keys(this.state.customCapPoints).length > 0)
    )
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

  private companyMonthUsedPoints(monthKey: string): number {
    let used = this.state.monthlyArchive[monthKey]?.points ?? 0
    for (const dayKey of this.monthDayKeys(monthKey)) {
      for (const record of Object.values(this.state.daily[dayKey])) {
        used += record.points
      }
    }
    return roundComputePoints(used)
  }

  checkCanConsume(
    user: Pick<FengshenUserContext, 'userId' | 'isBoss'>,
    now = new Date()
  ): TokenCapCheckResult {
    const dayKey = toBeijingDateKey(now)
    const monthKey = dayKey.slice(0, 7)
    const todayRec = this.state.daily[dayKey]?.[String(user.userId)]
    const usedTodayTokens = todayRec?.tokens ?? 0
    const usedTodayPoints = todayRec?.points ?? 0

    const monthlyComputeQuota = this.effectiveMonthlyComputeQuota()
    if (monthlyComputeQuota !== null) {
      if (this.companyMonthUsedPoints(monthKey) >= monthlyComputeQuota) {
        return {
          allowed: false,
          reason: 'company_monthly_quota_exceeded',
          usedToday: usedTodayPoints,
          cap: monthlyComputeQuota,
          message: COMPANY_QUOTA_EXHAUSTED_MESSAGE
        }
      }
    } else {
      const monthlyQuota = this.effectiveMonthlyCompanyQuota()
      if (monthlyQuota !== null && this.companyMonthUsed(monthKey) >= monthlyQuota) {
        return {
          allowed: false,
          reason: 'company_monthly_quota_exceeded',
          usedToday: usedTodayTokens,
          cap: monthlyQuota,
          message: COMPANY_QUOTA_EXHAUSTED_MESSAGE
        }
      }
    }

    const computeCap = this.effectiveComputeCapFor(user)
    if (computeCap !== null) {
      if (usedTodayPoints >= computeCap) {
        return {
          allowed: false,
          reason: 'daily_token_cap_exceeded',
          usedToday: usedTodayPoints,
          cap: computeCap,
          message: '您今日观澜算力已达上限，请联系企业管理员调整今日上限。'
        }
      }
      return { allowed: true, usedToday: usedTodayPoints, cap: computeCap }
    }
    if (this.isComputeMode()) {
      return { allowed: true, usedToday: usedTodayPoints, cap: null }
    }

    const cap = this.effectiveCapFor(user)
    if (cap !== null && usedTodayTokens >= cap) {
      return {
        allowed: false,
        reason: 'daily_token_cap_exceeded',
        usedToday: usedTodayTokens,
        cap,
        message: '您今日观澜算力已达上限，请联系企业管理员调整今日上限。'
      }
    }
    return { allowed: true, usedToday: usedTodayTokens, cap }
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
    tier: UsageModelTier = 'other',
    points?: number
  ): number {
    const dayKey = toBeijingDateKey(now)
    const uid = String(user.userId)
    const hasPoints = typeof points === 'number' && Number.isFinite(points) && points > 0
    if ((!Number.isFinite(tokens) || tokens <= 0) && !hasPoints) {
      return this.state.daily[dayKey]?.[uid]?.tokens ?? 0
    }
    const users = (this.state.daily[dayKey] ??= {})
    const record = (users[uid] ??= { username: user.username, ...emptyUsageTotals() })
    const roundedTokens = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0
    const addedPoints = hasPoints
      ? roundComputePoints(points)
      : estimateComputePointsFromTokens(roundedTokens, tier)
    record.username = user.username
    record.tokens += roundedTokens
    record.points = roundComputePoints(record.points + addedPoints)
    record.requests += 1
    record.byTier[tier] += roundedTokens
    record.byTierPoints[tier] = roundComputePoints(record.byTierPoints[tier] + addedPoints)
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
      throw new Error('每日算力上限必须为正整数或 null（不限）。')
    }
    this.state.customCaps[String(targetUserId)] = newCap
    this.persist()
  }

  setUserDailyComputeCap(
    actor: FengshenUserContext,
    targetUserId: number,
    newCapPoints: number | null
  ): void {
    if (!canManageTeamUsage(actor)) {
      throw new Error('仅企业管理员（老板）可调整员工每日算力上限。')
    }
    if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
      throw new Error('员工用户 ID 必须为正整数。')
    }
    if (
      newCapPoints !== null &&
      (!Number.isFinite(newCapPoints) || newCapPoints <= 0 || newCapPoints > 10_000_000)
    ) {
      throw new Error('每日观澜算力上限必须为正数或 null（不限）。')
    }
    const caps = (this.state.customCapPoints ??= {})
    caps[String(targetUserId)] =
      newCapPoints === null ? null : Math.round(newCapPoints * 100) / 100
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
    const usedTodayPoints = todayUsers[actorId]?.points ?? 0
    const dailyCap = this.effectiveCapFor(actor)
    const dailyCapPoints = this.effectiveComputeCapFor(actor)
    const monthlyQuota = this.effectiveMonthlyCompanyQuota()
    const monthlyQuotaPoints = this.effectiveMonthlyComputeQuota()
    const computeMode = this.isComputeMode()
    const selectedTotals = period === 'today' ? today : month
    const selectedUsers = period === 'today' ? todayUsers : monthUsers
    const remainingMonthPoints =
      monthlyQuotaPoints === null ? null : roundComputePoints(Math.max(0, monthlyQuotaPoints - month.points))
    const companyUsagePercent =
      monthlyQuotaPoints !== null
        ? (month.points / monthlyQuotaPoints) * 100
        : monthlyQuota !== null
          ? (month.tokens / monthlyQuota) * 100
          : null
    const companyQuotaExceeded =
      monthlyQuotaPoints !== null
        ? month.points >= monthlyQuotaPoints
        : monthlyQuota !== null && month.tokens >= monthlyQuota
    return {
      period,
      dateKey,
      monthKey,
      canManageTeam,
      unit: computeMode ? 'compute_points' : 'tokens',
      personal: {
        usedToday,
        usedMonth: personalMonth.tokens,
        usedTodayPoints,
        usedMonthPoints: personalMonth.points,
        requestsToday: todayUsers[actorId]?.requests ?? 0,
        requestsMonth: personalMonth.requests,
        dailyCap,
        dailyCapPoints,
        remainingToday: dailyCap === null ? null : Math.max(0, dailyCap - usedToday),
        remainingTodayPoints:
          dailyCapPoints === null
            ? null
            : roundComputePoints(Math.max(0, dailyCapPoints - usedTodayPoints)),
        capExceededToday: computeMode
          ? dailyCapPoints !== null && usedTodayPoints >= dailyCapPoints
          : dailyCap !== null && usedToday >= dailyCap
      },
      company: {
        monthlyQuota,
        monthlyQuotaPoints,
        usedToday: today.tokens,
        usedMonth: month.tokens,
        usedTodayPoints: today.points,
        usedMonthPoints: month.points,
        requestsToday: today.requests,
        requestsMonth: month.requests,
        remainingMonth: monthlyQuota === null ? null : Math.max(0, monthlyQuota - month.tokens),
        remainingMonthPoints,
        usagePercent: companyUsagePercent,
        quotaExceededMonth: companyQuotaExceeded
      },
      tierBreakdown: canManageTeam ? selectedTotals.byTier : null,
      tierBreakdownPoints: canManageTeam ? selectedTotals.byTierPoints : null,
      leaderboard: canManageTeam
        ? Object.entries(selectedUsers)
            .sort(([uidA, a], [uidB, b]) =>
              computeMode
                ? b.points - a.points || b.tokens - a.tokens || Number(uidA) - Number(uidB)
                : b.tokens - a.tokens || Number(uidA) - Number(uidB)
            )
            .map(([uid, record], index) => {
              const userId = Number(uid)
              const targetRef = {
                userId,
                isBoss: userId === actor.userId && actor.isBoss
              }
              const cap = this.effectiveCapFor(targetRef)
              const capPoints = this.effectiveComputeCapFor(targetRef)
              const shareBase = computeMode ? selectedTotals.points : selectedTotals.tokens
              const shareVal = computeMode ? record.points : record.tokens
              return {
                rank: index + 1,
                userId,
                displayName: record.username,
                requests: record.requests,
                used: record.tokens,
                usedPoints: record.points,
                sharePercent:
                  shareBase > 0
                    ? Math.min(100, Math.round((shareVal / shareBase) * 1000) / 10)
                    : 0,
                dailyCap: cap,
                dailyCapPoints: capPoints,
                isCapExceeded: computeMode
                  ? capPoints !== null && (todayUsers[uid]?.points ?? 0) >= capPoints
                  : cap !== null && (todayUsers[uid]?.tokens ?? 0) >= cap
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
