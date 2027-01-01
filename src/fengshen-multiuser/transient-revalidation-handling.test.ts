import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TRANSIENT_RETRY_DELAY_MS,
  UserActiveRevalidator,
  createAuthGateStatusFetcher
} from './active-user-revalidator'
import type { DailyTokenQuotaGuard } from './concurrency-and-quota'
import { LocalAiMeteringProxy } from './local-ai-metering-proxy'
import type { FengshenUserContext } from './types'

function makeUser(userId = 7): FengshenUserContext {
  return {
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    userId,
    scopeHash: 'scope-1'
  } as unknown as FengshenUserContext
}

function makeQuotaGuard(): DailyTokenQuotaGuard {
  return {
    checkCanConsume: () => ({ allowed: true }),
    recordUsage: vi.fn()
  } as unknown as DailyTokenQuotaGuard
}

function makeUpstreamForward() {
  return vi.fn(async () => ({
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: Buffer.from(
      JSON.stringify({
        ok: true,
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }),
      'utf8'
    )
  }))
}

async function postChat(
  baseUrl: string,
  token: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] })
  })
  return { status: resp.status, body: (await resp.json()) as Record<string, unknown> }
}

describe('transient revalidation handling', () => {
  it('recovers silently after one transient fetcher failure with a single backoff retry', async () => {
    expect(DEFAULT_TRANSIENT_RETRY_DELAY_MS).toBe(400)
    const user = makeUser()
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('status_check_http_503'))
      .mockResolvedValueOnce({ isActive: true })
    const onDeactivated = vi.fn()
    const sleepFn = vi.fn(async () => {})
    const revalidator = new UserActiveRevalidator({
      fetcher,
      onDeactivated,
      sleepFn,
      retryDelayMs: 5
    })

    const result = await revalidator.ensureActive(user)

    expect(result).toEqual({ active: true, scopeChanged: false })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(sleepFn).toHaveBeenCalledTimes(1)
    expect(sleepFn).toHaveBeenCalledWith(5)
    expect(onDeactivated).not.toHaveBeenCalled()

    const cachedResult = await revalidator.ensureActive(user)
    expect(cachedResult).toEqual({ active: true, scopeChanged: false })
    expect(fetcher).toHaveBeenCalledTimes(2)

    const defaultDelaySleepFn = vi.fn(async () => {})
    const defaultDelayRevalidator = new UserActiveRevalidator({
      fetcher: vi
        .fn()
        .mockRejectedValueOnce(new Error('ECONNREFUSED'))
        .mockResolvedValueOnce({ isActive: true }),
      sleepFn: defaultDelaySleepFn
    })
    await expect(defaultDelayRevalidator.ensureActive(user)).resolves.toEqual({
      active: true,
      scopeChanged: false
    })
    expect(defaultDelaySleepFn).toHaveBeenCalledWith(DEFAULT_TRANSIENT_RETRY_DELAY_MS)
  })

  it('stays fail-closed without deactivation or caching when both fetcher attempts throw', async () => {
    const user = makeUser()
    const fetcher = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))
    const onDeactivated = vi.fn()
    const sleepFn = vi.fn(async () => {})
    const revalidator = new UserActiveRevalidator({
      fetcher,
      onDeactivated,
      sleepFn,
      retryDelayMs: 1
    })

    const result = await revalidator.ensureActive(user)

    expect(result).toEqual({ active: false, reason: 'auth_gate_unreachable' })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(onDeactivated).not.toHaveBeenCalled()

    const secondResult = await revalidator.ensureActive(user)
    expect(secondResult).toEqual({ active: false, reason: 'auth_gate_unreachable' })
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(onDeactivated).not.toHaveBeenCalled()
  })

  it('does not retry a genuine deactivation and fires onDeactivated immediately', async () => {
    const user = makeUser()
    const fetcher = vi.fn().mockResolvedValue({ isActive: false, reason: 'user_deactivated' })
    const onDeactivated = vi.fn()
    const sleepFn = vi.fn(async () => {})
    const revalidator = new UserActiveRevalidator({
      fetcher,
      onDeactivated,
      sleepFn,
      retryDelayMs: 1
    })

    const result = await revalidator.ensureActive(user)

    expect(result).toEqual({ active: false, reason: 'user_deactivated' })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()
    expect(onDeactivated).toHaveBeenCalledTimes(1)
    expect(onDeactivated).toHaveBeenCalledWith(user.userId, 'user_deactivated')
  })

  it('createAuthGateStatusFetcher retries once after HTTP 503 and passes on HTTP 200', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ isActive: true })
      })
    const fetcher = createAuthGateStatusFetcher({
      authGateUrl: 'http://127.0.0.1:3999',
      hmacSecret: 'test-hmac-secret',
      fetchImpl: fetchImpl as unknown as typeof fetch
    })
    const onDeactivated = vi.fn()
    const revalidator = new UserActiveRevalidator({
      fetcher,
      onDeactivated,
      sleepFn: async () => {},
      retryDelayMs: 1
    })

    const result = await revalidator.ensureActive(makeUser())

    expect(result).toEqual({ active: true, scopeChanged: false })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(onDeactivated).not.toHaveBeenCalled()
  })

  it('proxy returns 503 without revoking the token on transient revalidation failures', async () => {
    for (const reason of ['auth_gate_unreachable', 'auth_gate_unconfigured']) {
      const checkUserActive = vi
        .fn()
        .mockResolvedValueOnce({ active: false, reason })
        .mockResolvedValue({ active: true })
      const proxy = new LocalAiMeteringProxy({
        tenantAiKey: 'master-key',
        upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
        quotaGuard: makeQuotaGuard(),
        checkUserActive,
        upstreamForward: makeUpstreamForward()
      })
      await proxy.start()
      try {
        const rec = proxy.mintUserToken(makeUser())

        const first = await postChat(proxy.baseUrl, rec.token)
        expect(first.status).toBe(503)
        expect(first.body.ok).toBe(false)
        expect(first.body.code).toBe('service_unavailable')
        expect(first.body.reason).toBe(reason)
        expect(first.body.error).toBe('身份状态核验服务短暂不可用，请稍后重试。')
        expect(String(first.body.error)).not.toContain('已停用')

        const second = await postChat(proxy.baseUrl, rec.token)
        expect(second.status).toBe(200)
        expect(checkUserActive).toHaveBeenCalledTimes(2)
      } finally {
        await proxy.stop()
      }
    }
  })

  it('proxy still returns 403 and revokes the token on genuine deactivation', async () => {
    for (const reason of ['user_deactivated', 'user_or_tenant_inactive']) {
      const checkUserActive = vi.fn().mockResolvedValue({ active: false, reason })
      const proxy = new LocalAiMeteringProxy({
        tenantAiKey: 'master-key',
        upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
        quotaGuard: makeQuotaGuard(),
        checkUserActive,
        upstreamForward: makeUpstreamForward()
      })
      await proxy.start()
      try {
        const rec = proxy.mintUserToken(makeUser())

        const first = await postChat(proxy.baseUrl, rec.token)
        expect(first.status).toBe(403)
        expect(first.body.ok).toBe(false)
        expect(first.body.code).toBe('user_deactivated')
        expect(String(first.body.error)).toContain('该员工账号已停用')

        const second = await postChat(proxy.baseUrl, rec.token)
        expect(second.status).toBe(401)
        expect(second.body.code).toBe('invalid_local_token')
      } finally {
        await proxy.stop()
      }
    }
  })
})