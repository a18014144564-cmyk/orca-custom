import { randomUUID } from 'node:crypto'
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
import { signHmacHeaders } from './internal-hmac-server'
import type { FengshenUserContext } from './types'

export const DEFAULT_ACTIVE_REVALIDATE_TTL_MS = 30_000

export const DEFAULT_TRANSIENT_RETRY_DELAY_MS = 400

export function isTransientRevalidationFailureReason(reason?: string): boolean {
  return reason === 'auth_gate_unreachable' || reason === 'auth_gate_unconfigured'
}

export type UserLiveStatusResult = {
  isActive: boolean
  role?: string
  scopeHash?: string
  reason?: string
}

export type LiveStatusFetcher = (tenantId: string, userId: number) => Promise<UserLiveStatusResult>

type CachedStatusEntry = {
  status: UserLiveStatusResult
  checkedAtMs: number
}

/**
 * R2 <=30s Per-Request / Per-Cron / Per-Proxy Active Status Revalidator.
 *
 * Guarantees that when an employee is deactivated (`is_active = false`), within <=30s:
 *   1. All active WS connections & device bindings are immediately revoked/kicked.
 *   2. All local AI metering proxy tokens are invalidated.
 *   3. All scheduled cron jobs owned by that employee are automatically paused and will not run.
 */
export class UserActiveRevalidator {
  private readonly cache = new Map<number, CachedStatusEntry>()
  private readonly ttlMs: number
  private readonly fetcher: LiveStatusFetcher | null
  private readonly onDeactivated?: (userId: number, reason: string) => Promise<void> | void
  private readonly nowFn: () => number
  private readonly retryDelayMs: number
  private readonly sleepFn: (ms: number) => Promise<void>
  private sweepTimer: ReturnType<typeof setInterval> | null = null

  constructor(options?: {
    ttlMs?: number
    fetcher?: LiveStatusFetcher | null
    onDeactivated?: (userId: number, reason: string) => Promise<void> | void
    nowFn?: () => number
    retryDelayMs?: number
    sleepFn?: (ms: number) => Promise<void>
  }) {
    const requested = options?.ttlMs ?? DEFAULT_ACTIVE_REVALIDATE_TTL_MS
    // R2 hard ceiling: cache TTL must NEVER exceed 30 seconds!
    this.ttlMs = Math.max(100, Math.min(30_000, requested))
    this.fetcher = options?.fetcher ?? null
    this.onDeactivated = options?.onDeactivated
    this.nowFn = options?.nowFn ?? (() => Date.now())
    const requestedRetryDelay = options?.retryDelayMs ?? DEFAULT_TRANSIENT_RETRY_DELAY_MS
    this.retryDelayMs = Math.max(0, Math.min(2_000, requestedRetryDelay))
    this.sleepFn =
      options?.sleepFn ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  get maxTtlMs(): number {
    return this.ttlMs
  }

  get hasFetcher(): boolean {
    return this.fetcher !== null
  }

  invalidate(userId: number): void {
    this.cache.delete(userId)
  }

  async ensureActive(
    user: Pick<FengshenUserContext, 'tenantId' | 'userId' | 'scopeHash'>
  ): Promise<{ active: true; scopeChanged: boolean } | { active: false; reason: string }> {
    if (!this.fetcher) {
      return { active: false, reason: 'auth_gate_unconfigured' }
    }
    const now = this.nowFn()
    const cached = this.cache.get(user.userId)
    let live: UserLiveStatusResult
    if (cached && now - cached.checkedAtMs < this.ttlMs) {
      live = cached.status
    } else {
      try {
        live = await this.fetcher(user.tenantId, user.userId)
      } catch {
        try {
          if (this.retryDelayMs > 0) {
            await this.sleepFn(this.retryDelayMs)
          }
          live = await this.fetcher(user.tenantId, user.userId)
        } catch {
          // Phase 1 (P1-3) Fail-Closed: when auth-gate is unreachable / times out and there is no
          // fresh (<=30s) cache entry, NEVER default to active:true.
          return { active: false, reason: 'auth_gate_unreachable' }
        }
      }
      this.cache.set(user.userId, { status: live, checkedAtMs: now })
    }

    if (!live.isActive) {
      const reason = live.reason || 'user_deactivated'
      await this.onDeactivated?.(user.userId, reason)
      return { active: false, reason }
    }

    const scopeChanged = Boolean(
      live.scopeHash && user.scopeHash && live.scopeHash !== user.scopeHash
    )
    return { active: true, scopeChanged }
  }

  /**
   * Optional periodic sweep (<=30s) so even idle open sockets for deactivated users are kicked
   * within 30 seconds without waiting for their next RPC frame.
   */
  startPeriodicSweep(
    listActiveUsers: () => readonly Pick<FengshenUserContext, 'tenantId' | 'userId' | 'scopeHash'>[]
  ): void {
    if (this.sweepTimer || !this.fetcher) {
      return
    }
    this.sweepTimer = setInterval(() => {
      const seen = new Set<number>()
      for (const user of listActiveUsers()) {
        if (seen.has(user.userId)) {
          continue
        }
        seen.add(user.userId)
        void this.ensureActive(user)
      }
    }, this.ttlMs)
    this.sweepTimer.unref?.()
  }

  stopPeriodicSweep(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer)
      this.sweepTimer = null
    }
  }
}

export function createAuthGateStatusFetcher(options: {
  authGateUrl: string
  hmacSecret: string
  fetchImpl?: typeof fetch
}): LiveStatusFetcher {
  const endpoint = `${options.authGateUrl.replace(/\/+$/, '')}/orca-auth/internal/user-status`
  if (!endpoint.startsWith('http://127.0.0.1:')) {
    throw new Error('auth-gate status revalidation endpoint must be loopback 127.0.0.1')
  }
  const doFetch = options.fetchImpl ?? fetch
  return async (tenantId: string, userId: number): Promise<UserLiveStatusResult> => {
    const bodyBytes = Buffer.from(JSON.stringify({ tenant_id: tenantId, user_id: userId }), 'utf8')
    const path = new URL(endpoint).pathname
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      ...signHmacHeaders(options.hmacSecret, 'POST', path, bodyBytes)
    }
    const resp = await doFetch(endpoint, { method: 'POST', headers, body: bodyBytes })
    if (!resp.ok) {
      throw new Error(`status_check_http_${resp.status}`)
    }
    const parsed = (await resp.json()) as {
      isActive?: boolean
      role?: string
      scopeHash?: string
      reason?: string
    }
    return {
      isActive: parsed.isActive === true,
      role: parsed.role,
      scopeHash: parsed.scopeHash,
      reason: parsed.reason
    }
  }
}

export type ManagedCronJobState = {
  jobId: string
  ownerUserId: number
  tenantId: string
  cronExpr: string
  paused: boolean
  pausedReason?: string
  pausedAt?: number
  broadcastChannelIds?: string[]
}

export { UserActiveRevalidator as ActiveUserRevalidator }

type PausedUserRecord = {
  reason: string
  pausedAt: number
}

type CronGuardDiskState = {
  version: 1
  jobs: Record<string, ManagedCronJobState>
  pausedUsers: Record<string, PausedUserRecord>
}

/**
 * Tracks employee-owned cron jobs with disk persistence so offboarding automatically pauses
 * ALL jobs owned by `userId` and keeps them paused across `orcad` restarts.
 */
export class ManagedCronJobGuard {
  private readonly filePath: string | null
  private readonly jobs = new Map<string, ManagedCronJobState>()
  private readonly pausedUsers = new Map<number, PausedUserRecord>()

  constructor(tenantRoot?: string) {
    this.filePath = tenantRoot ? join(resolve(tenantRoot), 'cron_jobs_state.json') : null
    this.load()
  }

  private load(): void {
    if (!this.filePath || !existsSync(this.filePath)) {
      return
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<CronGuardDiskState>
      if (parsed.jobs && typeof parsed.jobs === 'object') {
        for (const [id, job] of Object.entries(parsed.jobs)) {
          if (job && typeof job === 'object' && typeof job.ownerUserId === 'number') {
            this.jobs.set(id, job)
          }
        }
      }
      if (parsed.pausedUsers && typeof parsed.pausedUsers === 'object') {
        for (const [uidStr, rec] of Object.entries(parsed.pausedUsers)) {
          const uid = Number.parseInt(uidStr, 10)
          if (Number.isInteger(uid) && uid > 0 && rec && typeof rec === 'object') {
            this.pausedUsers.set(uid, {
              reason: String(rec.reason || 'user_deactivated'),
              pausedAt: Number(rec.pausedAt) || Date.now()
            })
          }
        }
      }
    } catch {
      // Ignore corrupt state file on boot.
    }
  }

  private persist(): void {
    if (!this.filePath) {
      return
    }
    mkdirSync(dirname(this.filePath), { recursive: true })
    const payload: CronGuardDiskState = {
      version: 1,
      jobs: Object.fromEntries(this.jobs.entries()),
      pausedUsers: Object.fromEntries(
        Array.from(this.pausedUsers.entries()).map(([uid, rec]) => [String(uid), rec])
      )
    }
    const tmp = `${this.filePath}.tmp.${process.pid}.${randomUUID()}`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(payload, null, 2), undefined, 'utf8')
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

  registerJob(job: {
    jobId: string
    ownerUserId: number
    tenantId: string
    cronExpr: string
    broadcastChannelIds?: string[]
  }): ManagedCronJobState {
    const userPaused = this.pausedUsers.get(job.ownerUserId)
    const normalizedChannelIds = Array.isArray(job.broadcastChannelIds)
      ? Array.from(
          new Set(
            job.broadcastChannelIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter((id) => id.length > 0)
          )
        )
      : undefined
    const state: ManagedCronJobState = {
      jobId: job.jobId,
      ownerUserId: job.ownerUserId,
      tenantId: job.tenantId,
      cronExpr: job.cronExpr,
      paused: Boolean(userPaused),
      ...(userPaused ? { pausedReason: userPaused.reason, pausedAt: userPaused.pausedAt } : {}),
      ...(normalizedChannelIds && normalizedChannelIds.length > 0
        ? { broadcastChannelIds: normalizedChannelIds }
        : {})
    }
    this.jobs.set(job.jobId, state)
    this.persist()
    return state
  }

  getJob(jobId: string): ManagedCronJobState | undefined {
    return this.jobs.get(jobId)
  }

  listJobsForUser(userId: number): ManagedCronJobState[] {
    return Array.from(this.jobs.values()).filter((j) => j.ownerUserId === userId)
  }

  isUserPaused(userId: number): boolean {
    return this.pausedUsers.has(userId)
  }

  pauseUserJobs(userId: number, reason = 'user_deactivated', nowMs = Date.now()): string[] {
    return this.pauseAllForUser(userId, reason, nowMs)
  }

  pauseAllForUser(userId: number, reason = 'user_deactivated', nowMs = Date.now()): string[] {
    this.pausedUsers.set(userId, { reason, pausedAt: nowMs })
    const pausedIds: string[] = []
    for (const job of this.jobs.values()) {
      if (job.ownerUserId === userId && !job.paused) {
        job.paused = true
        job.pausedReason = reason
        job.pausedAt = nowMs
        pausedIds.push(job.jobId)
      }
    }
    this.persist()
    return pausedIds
  }

  async canExecuteJob(
    jobId: string,
    revalidator: UserActiveRevalidator
  ): Promise<{ allowed: true } | { allowed: false; reason: string }> {
    const job = this.jobs.get(jobId)
    if (!job) {
      return { allowed: false, reason: 'job_not_found' }
    }
    const pausedUser = this.pausedUsers.get(job.ownerUserId)
    if (job.paused || pausedUser) {
      return { allowed: false, reason: job.pausedReason || pausedUser?.reason || 'job_paused' }
    }
    const status = await revalidator.ensureActive({
      tenantId: job.tenantId,
      userId: job.ownerUserId,
      scopeHash: ''
    })
    if (!status.active) {
      this.pauseAllForUser(job.ownerUserId, status.reason)
      return { allowed: false, reason: status.reason }
    }
    return { allowed: true }
  }
}
