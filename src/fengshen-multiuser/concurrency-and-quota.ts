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

type DailyUsageDiskState = {
  version: 1
  daily: Record<string, Record<string, { username: string; tokens: number }>>
  customCaps: Record<string, number | null> // null = explicitly unlocked by boss
}

export type TokenCapCheckResult =
  | { allowed: true; usedToday: number; cap: number | null }
  | { allowed: false; usedToday: number; cap: number; message: string }

/**
 * Tracks per-employee daily token usage against the company shared ORCA_TENANT_AI_KEY,
 * enforces a non-owner soft cap (unlockable by boss), and normalizes upstream 402 errors.
 */
export class DailyTokenQuotaGuard {
  private readonly filePath: string
  private state: DailyUsageDiskState = { version: 1, daily: {}, customCaps: {} }

  constructor(
    tenantRoot: string,
    private readonly defaultDailySoftCap = 200_000
  ) {
    this.filePath = join(resolve(tenantRoot), 'usage_daily.json')
    this.load()
  }

  private todayKey(now = new Date()): string {
    return now.toISOString().slice(0, 10)
  }

  private load(): void {
    if (!existsSync(this.filePath)) {
      return
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<DailyUsageDiskState>
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: 1,
          daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {},
          customCaps:
            parsed.customCaps && typeof parsed.customCaps === 'object' ? parsed.customCaps : {}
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

  checkCanConsume(
    user: Pick<FengshenUserContext, 'userId' | 'isBoss'>,
    now = new Date()
  ): TokenCapCheckResult {
    const day = this.todayKey(now)
    const usedToday = this.state.daily[day]?.[String(user.userId)]?.tokens ?? 0
    const cap = this.effectiveCapFor(user)
    if (cap !== null && usedToday >= cap) {
      return {
        allowed: false,
        usedToday,
        cap,
        message: `您今日 AI 对话额度已达防呆上限（${usedToday.toLocaleString()}/${cap.toLocaleString()} Tokens），请联系企业管理员临时调高或解锁今日额度。`
      }
    }
    return { allowed: true, usedToday, cap }
  }

  recordUsage(
    user: Pick<FengshenUserContext, 'userId' | 'username'>,
    tokens: number,
    now = new Date()
  ): number {
    if (!Number.isFinite(tokens) || tokens <= 0) {
      return this.state.daily[this.todayKey(now)]?.[String(user.userId)]?.tokens ?? 0
    }
    const day = this.todayKey(now)
    const dayMap = (this.state.daily[day] ??= {})
    const key = String(user.userId)
    const prev = dayMap[key]?.tokens ?? 0
    const next = prev + Math.round(tokens)
    dayMap[key] = { username: user.username, tokens: next }
    this.persist()
    return next
  }

  setUserDailyCap(actor: FengshenUserContext, targetUserId: number, newCap: number | null): void {
    if (!actor.isBoss) {
      throw new Error('仅企业管理员（老板）可调整员工每日算力上限。')
    }
    if (newCap !== null && (!Number.isInteger(newCap) || newCap <= 0)) {
      throw new Error('每日额度上限必须为正整数或 null（不限）。')
    }
    this.state.customCaps[String(targetUserId)] = newCap
    this.persist()
  }

  getDailyLeaderboard(now = new Date()): Array<{
    userId: number
    username: string
    tokens: number
    cap: number | null
  }> {
    const dayMap = this.state.daily[this.todayKey(now)] ?? {}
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
