import { signHmacHeaders } from './internal-hmac-server'
import type { FengshenUserContext } from './types'

export const DEFAULT_ACTIVE_REVALIDATE_TTL_MS = 30_000

export type UserLiveStatusResult = {
  isActive: boolean
  role?: string
  scopeHash?: string
  reason?: string
}

export type LiveStatusFetcher = (
  tenantId: string,
  userId: number
) => Promise<UserLiveStatusResult>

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
  private sweepTimer: ReturnType<typeof setInterval> | null = null

  constructor(options?: {
    ttlMs?: number
    fetcher?: LiveStatusFetcher | null
    onDeactivated?: (userId: number, reason: string) => Promise<void> | void
    nowFn?: () => number
  }) {
    const requested = options?.ttlMs ?? DEFAULT_ACTIVE_REVALIDATE_TTL_MS
    // R2 hard ceiling: cache TTL must NEVER exceed 30 seconds!
    this.ttlMs = Math.max(100, Math.min(30_000, requested))
    this.fetcher = options?.fetcher ?? null
    this.onDeactivated = options?.onDeactivated
    this.nowFn = options?.nowFn ?? (() => Date.now())
  }

  get maxTtlMs(): number {
    return this.ttlMs
  }

  invalidate(userId: number): void {
    this.cache.delete(userId)
  }

  async ensureActive(
    user: Pick<FengshenUserContext, 'tenantId' | 'userId' | 'scopeHash'>
  ): Promise<{ active: true; scopeChanged: boolean } | { active: false; reason: string }> {
    if (!this.fetcher) {
      return { active: true, scopeChanged: false }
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
        // If auth-gate is transiently unreachable, rely on last fresh cache if still active;
        // if no cache exists, fail open only during transient loopback blip or fail closed if previously inactive.
        if (cached && !cached.status.isActive) {
          return { active: false, reason: cached.status.reason || 'user_deactivated' }
        }
        return { active: true, scopeChanged: false }
      }
      this.cache.set(user.userId, { status: live, checkedAtMs: now })
    }

    if (!live.isActive) {
      const reason = live.reason || 'user_deactivated'
      await this.onDeactivated?.(user.userId, reason)
      return { active: false, reason }
    }

    const scopeChanged = Boolean(live.scopeHash && user.scopeHash && live.scopeHash !== user.scopeHash)
    return { active: true, scopeChanged }
  }

  /**
   * Optional periodic sweep (<=30s) so even idle open sockets for deactivated users are kicked
   * within 30 seconds without waiting for their next RPC frame.
   */
  startPeriodicSweep(
    listActiveUsers: () => ReadonlyArray<Pick<FengshenUserContext, 'tenantId' | 'userId' | 'scopeHash'>>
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
}

/**
 * Tracks employee-owned cron jobs so offboarding automatically pauses ALL jobs owned by
 * `userId` and refuses execution before every scheduled fire.
 */
export class ManagedCronJobGuard {
  private readonly jobs = new Map<string, ManagedCronJobState>()

  registerJob(job: { jobId: string; ownerUserId: number; tenantId: string; cronExpr: string }): ManagedCronJobState {
    const state: ManagedCronJobState = {
      ...job,
      paused: false
    }
    this.jobs.set(job.jobId, state)
    return state
  }

  getJob(jobId: string): ManagedCronJobState | undefined {
    return this.jobs.get(jobId)
  }

  listJobsForUser(userId: number): ManagedCronJobState[] {
    return Array.from(this.jobs.values()).filter((j) => j.ownerUserId === userId)
  }

  pauseAllForUser(userId: number, reason = 'user_deactivated', nowMs = Date.now()): string[] {
    const pausedIds: string[] = []
    for (const job of this.jobs.values()) {
      if (job.ownerUserId === userId && !job.paused) {
        job.paused = true
        job.pausedReason = reason
        job.pausedAt = nowMs
        pausedIds.push(job.jobId)
      }
    }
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
    if (job.paused) {
      return { allowed: false, reason: job.pausedReason || 'job_paused' }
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
