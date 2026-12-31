import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DailyTokenQuotaGuard } from './concurrency-and-quota'
import { DEFAULT_DINGTALK_EGRESS_ALLOWLIST, evaluateEgressTarget } from './egress-whitelist-proxy'
import {
  LocalAiMeteringProxy,
  type UpstreamForwardFn,
  type UpstreamForwardResponse
} from './local-ai-metering-proxy'
import {
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  DEFAULT_EGRESS_ALLOWLIST_HOSTS,
  readMultiUserRuntimeConfig,
  type FengshenUserContext
} from './types'

const PRIMARY_URL = 'https://primary.invalid/v1'
const FALLBACK_URL = 'https://fallback.invalid/v1/'
const PRIMARY_KEY = 'fake-primary-key'
const FALLBACK_KEY = 'fake-fallback-key'
const INFERENCE_PATH = '/v1/chat/completions'
const USAGE = { usage: { total_tokens: 17 } }
const SSE_USAGE = `data: ${JSON.stringify(USAGE)}\n\n`
const SSE_DONE = 'data: [DONE]\n\n'

const user: FengshenUserContext = {
  tenantId: 'test',
  tenantSlug: 'test',
  userId: 1,
  username: 'test',
  role: 'operator',
  roleCodes: [],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: [],
  scopeHash: 'test'
}

function jsonResponse(status = 200): UpstreamForwardResponse {
  return {
    status,
    headers: { 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify(USAGE))
  }
}

function sseResponse(body: AsyncIterable<Uint8Array>): UpstreamForwardResponse {
  return { status: 200, headers: { 'content-type': 'text/event-stream' }, body }
}

function latch(): { promise: Promise<void>; release: () => void } {
  let release = (): void => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0)) {
    await cleanup()
  }
  vi.restoreAllMocks()
})

async function setup(
  upstreamForward: UpstreamForwardFn,
  overrides: Partial<ConstructorParameters<typeof LocalAiMeteringProxy>[0]> = {}
) {
  const root = mkdtempSync(join(tmpdir(), 'orca-ai-failover-'))
  const quotaGuard = new DailyTokenQuotaGuard(root, 1_000)
  const recordUsage = vi.spyOn(quotaGuard, 'recordUsage')
  const proxy = new LocalAiMeteringProxy({
    tenantAiKey: PRIMARY_KEY,
    upstreamBaseUrl: PRIMARY_URL,
    fallbackUpstreamBaseUrl: FALLBACK_URL,
    quotaGuard,
    upstreamForward,
    ...overrides
  })
  const client = new AbortController()
  cleanups.push(async () => {
    client.abort()
    try {
      await proxy.stop()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  const { baseUrl } = await proxy.start()
  const { token } = proxy.mintUserToken(user)
  const send = (body = { model: 'test-model', stream: false }, signal?: AbortSignal) =>
    fetch(`${baseUrl}${INFERENCE_PATH}?test=1`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Connection: 'close'
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, client.signal]) : client.signal
    })
  return { proxy, send, recordUsage }
}

describe('gateway and egress configuration', () => {
  it('defaults to one gateway and uses the same exact DingTalk allowlist as the proxy', () => {
    expect(readMultiUserRuntimeConfig({})).toMatchObject({
      upstreamAiFallbackBaseUrl: '',
      upstreamAiFallbackApiKey: '',
      upstreamAiFailoverCooldownMs: 60_000,
      upstreamAiConnectTimeoutMs: 15_000,
      egressAllowlist: DEFAULT_DINGTALK_EGRESS_ALLOWLIST
    })
    expect(DEFAULT_EGRESS_ALLOWLIST_HOSTS).toStrictEqual(DEFAULT_DINGTALK_EGRESS_ALLOWLIST)
    expect(DEFAULT_EGRESS_ALLOWLIST_HOSTS).toStrictEqual([
      'api.dingtalk.com',
      'alidocs.dingtalk.com',
      'login.dingtalk.com',
      'gw.dingtalk.com',
      'mcp.dingtalk.com'
    ])
  })

  it.each([
    ['1', '1', 5_000, 2_000],
    ['600001', '120001', 600_000, 120_000],
    ['25000', '3000', 25_000, 3_000],
    ['invalid', 'invalid', 60_000, 15_000]
  ] as const)(
    'parses fallback credentials and clamps cooldown %s and timeout %s',
    (cooldown, timeout, expectedCooldown, expectedTimeout) => {
      expect(
        readMultiUserRuntimeConfig({
          ORCA_UPSTREAM_AI_FALLBACK_BASE_URL: ` ${FALLBACK_URL} `,
          ORCA_UPSTREAM_AI_FALLBACK_API_KEY: ` ${FALLBACK_KEY} `,
          ORCA_UPSTREAM_AI_FAILOVER_COOLDOWN_MS: cooldown,
          ORCA_UPSTREAM_AI_CONNECT_TIMEOUT_MS: timeout
        })
      ).toMatchObject({
        upstreamAiFallbackBaseUrl: FALLBACK_URL,
        upstreamAiFallbackApiKey: FALLBACK_KEY,
        upstreamAiFailoverCooldownMs: expectedCooldown,
        upstreamAiConnectTimeoutMs: expectedTimeout
      })
    }
  )

  it.each([
    ['mcp.dingtalk.com', 80],
    ['mcp.dingtalk.com', 443],
    ['api.dingtalk.com', 80],
    ['api.dingtalk.com', 443]
  ] as const)('permits %s:%s on the default allowlist', (host, port) => {
    expect(evaluateEgressTarget(host, port)).toEqual({
      allowed: true,
      reason: 'dingtalk_allowlist',
      host,
      port
    })
  })

  it.each([80, 443])('blocks oapi.dingtalk.com on port %s by default (P1-4)', (port) => {
    const host = 'oapi.dingtalk.com'
    expect(evaluateEgressTarget(host, port)).toStrictEqual({
      allowed: false,
      reason: 'host_not_in_allowlist',
      host,
      port
    })
  })

  it.each([
    ['api.dingtalk.com.invalid', 443, 'host_not_in_allowlist'],
    ['fake-api.dingtalk.com', 443, 'host_not_in_allowlist'],
    ['unknown.invalid', 443, 'host_not_in_allowlist'],
    ['api.dingtalk.com', 8080, 'port_forbidden'],
    ['mcp.dingtalk.com', 8443, 'port_forbidden'],
    ['127.0.0.1', 443, 'raw_ip_or_local_forbidden'],
    ['169.254.169.254', 80, 'raw_ip_or_local_forbidden'],
    ['10.0.0.1', 443, 'raw_ip_or_local_forbidden'],
    ['blocked.local', 80, 'raw_ip_or_local_forbidden'],
    ['blocked.internal', 443, 'raw_ip_or_local_forbidden']
  ] as const)('blocks %s:%s (%s)', (host, port, reason) => {
    expect(evaluateEgressTarget(host, port)).toStrictEqual({ allowed: false, reason, host, port })
  })
})

describe('AI gateway failover', () => {
  it('retains primary-only tier retries and does not impose a new timeout without fallback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const firstStarted = latch()
    const finishFirst = latch()
    const forward = vi.fn<UpstreamForwardFn>()
      .mockImplementationOnce(async () => {
        firstStarted.release()
        await finishFirst.promise
        return jsonResponse(503)
      })
      .mockResolvedValueOnce(jsonResponse())
    const { send, proxy, recordUsage } = await setup(forward, {
      fallbackUpstreamBaseUrl: '',
      connectTimeoutMs: 2_000,
      modelTierRoutes: { 'test-tier': ['candidate-a', 'candidate-b'] }
    })
    const pending = send({ model: 'test-tier', stream: false })
    await firstStarted.promise
    try {
      await vi.advanceTimersByTimeAsync(4_000)
      expect(forward).toHaveBeenCalledTimes(1)
      expect(forward.mock.calls[0]?.[0].signal?.aborted).toBe(false)
    } finally {
      finishFirst.release()
    }
    const response = await pending
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(USAGE)
    expect(forward.mock.calls.map(([args]) => args.upstreamUrl)).toEqual([
      `${PRIMARY_URL}/chat/completions?test=1`,
      `${PRIMARY_URL}/chat/completions?test=1`
    ])
    expect(forward.mock.calls.map(([args]) => JSON.parse(args.body.toString()).model)).toEqual([
      'candidate-a',
      'candidate-b'
    ])
    expect(recordUsage.mock.calls).toEqual([
      [user, 17, expect.any(Date), 'other', expect.any(Number)]
    ])
    expect(proxy.getUpstreamHealth()).toEqual({
      hasFallback: false,
      activeGateway: 'primary',
      primaryConsecutiveFailures: 0,
      primaryCooldownRemainingMs: 0,
      failoverSwitchCount: 0,
      primaryRecoveryCount: 0
    })
  })

  it.each([FALLBACK_KEY, ''])('replays a network failure with configured fallback key %j', async (key) => {
    const forward = vi.fn<UpstreamForwardFn>()
      .mockRejectedValueOnce(new Error('network failure'))
      .mockResolvedValueOnce(jsonResponse())
    const { send, proxy, recordUsage } = await setup(forward, { fallbackTenantAiKey: key })
    const response = await send()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(USAGE)
    expect(forward).toHaveBeenCalledTimes(2)
    const [primary, fallback] = forward.mock.calls.map(([args]) => args)
    expect(primary).toMatchObject({
      upstreamUrl: `${PRIMARY_URL}/chat/completions?test=1`,
      headers: { Authorization: `Bearer ${PRIMARY_KEY}` }
    })
    expect(fallback).toMatchObject({
      upstreamUrl: `${FALLBACK_URL}chat/completions?test=1`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key || PRIMARY_KEY}`,
        'X-Orca-Tenant-Slug': user.tenantSlug,
        'X-Orca-User-Id': String(user.userId)
      },
      body: primary?.body
    })
    expect(recordUsage.mock.calls).toEqual([
      [user, 17, expect.any(Date), 'other', expect.any(Number)]
    ])
    expect(proxy.getUpstreamHealth()).toMatchObject({
      primaryConsecutiveFailures: 1,
      failoverSwitchCount: 1,
      activeGateway: 'primary'
    })
  })

  it('times out waiting for primary headers without aborting the fallback SSE body', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const primaryStarted = latch()
    const sseStarted = latch()
    const finishSse = latch()
    const forward = vi.fn<UpstreamForwardFn>()
      .mockImplementationOnce(() => {
        primaryStarted.release()
        return new Promise<UpstreamForwardResponse>(() => {})
      })
      .mockImplementationOnce(async ({ signal }) =>
        sseResponse(
          (async function* () {
            sseStarted.release()
            await finishSse.promise
            signal?.throwIfAborted()
            yield Buffer.from(SSE_USAGE + SSE_DONE)
          })()
        )
      )
    const { send, proxy, recordUsage } = await setup(forward, { connectTimeoutMs: 1 })
    const pending = send({ model: 'test-model', stream: true })
    await primaryStarted.promise
    try {
      await vi.advanceTimersByTimeAsync(1_999)
      expect(forward).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await sseStarted.promise
      expect(forward.mock.calls[0]?.[0].signal?.aborted).toBe(true)
      await vi.advanceTimersByTimeAsync(4_000)
      expect(forward.mock.calls[1]?.[0].signal?.aborted).toBe(false)
    } finally {
      finishSse.release()
    }
    const response = await pending
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(await response.text()).toBe(SSE_USAGE + SSE_DONE)
    expect(JSON.parse(forward.mock.calls[1]![0].body.toString())).toMatchObject({
      stream_options: { include_usage: true }
    })
    expect(forward).toHaveBeenCalledTimes(2)
    expect(recordUsage.mock.calls).toEqual([
      [user, 17, expect.any(Date), 'other', expect.any(Number)]
    ])
    expect(proxy.getUpstreamHealth().failoverSwitchCount).toBe(1)
  })

  it.each([502, 503, 504])('drains status %s and replays JSON and SSE requests', async (status) => {
    const drained = vi.fn()
    const forward = vi.fn<UpstreamForwardFn>().mockImplementation(async ({ upstreamUrl, body }) => {
      const { stream } = JSON.parse(body.toString()) as { stream: boolean }
      if (upstreamUrl.startsWith(PRIMARY_URL)) {
        return {
          status,
          headers: { 'content-type': stream ? 'text/event-stream' : 'application/json' },
          body: (async function* () {
            yield Buffer.from(JSON.stringify({ usage: { total_tokens: 99 } }))
            drained()
          })()
        }
      }
      return stream
        ? sseResponse((async function* () { yield Buffer.from(SSE_USAGE + SSE_DONE) })())
        : jsonResponse()
    })
    const { send, recordUsage } = await setup(forward)
    const json = await send()
    expect(json.status).toBe(200)
    expect(await json.json()).toEqual(USAGE)
    const sse = await send({ model: 'test-model', stream: true })
    expect(sse.status).toBe(200)
    expect(await sse.text()).toBe(SSE_USAGE + SSE_DONE)
    expect(drained).toHaveBeenCalledTimes(2)
    expect(forward.mock.calls.map(([args]) => args.upstreamUrl)).toEqual([
      `${PRIMARY_URL}/chat/completions?test=1`,
      `${FALLBACK_URL}chat/completions?test=1`,
      `${PRIMARY_URL}/chat/completions?test=1`,
      `${FALLBACK_URL}chat/completions?test=1`
    ])
    expect(recordUsage.mock.calls).toEqual([
      [user, 17, expect.any(Date), 'other', expect.any(Number)],
      [user, 17, expect.any(Date), 'other', expect.any(Number)]
    ])
  })

  it('returns the original friendly 402 without replaying or charging', async () => {
    const forward = vi.fn<UpstreamForwardFn>().mockResolvedValue(jsonResponse(402))
    const { send, proxy, recordUsage } = await setup(forward)
    const response = await send({ model: 'guanlan-simple', stream: true })
    expect(response.status).toBe(402)
    expect(await response.json()).toEqual({
      ok: false,
      code: 'company_quota_exhausted',
      error: COMPANY_QUOTA_EXHAUSTED_MESSAGE
    })
    expect(forward).toHaveBeenCalledTimes(1)
    expect(recordUsage).not.toHaveBeenCalled()
    expect(proxy.getUpstreamHealth().failoverSwitchCount).toBe(0)
  })

  it.each([429, 500])('does not switch gateways for status %s', async (status) => {
    const forward = vi.fn<UpstreamForwardFn>().mockResolvedValue(jsonResponse(status))
    const { send, proxy } = await setup(forward)
    const response = await send()
    expect(response.status).toBe(status)
    await response.text()
    expect(forward).toHaveBeenCalledTimes(1)
    expect(proxy.getUpstreamHealth().primaryConsecutiveFailures).toBe(0)
  })

  it('does not replay a primary SSE body that breaks after delivering bytes', async () => {
    const breakStream = latch()
    const forward = vi.fn<UpstreamForwardFn>().mockResolvedValue(sseResponse((async function* () {
      yield Buffer.from(SSE_USAGE)
      await breakStream.promise
      throw new Error('stream interrupted')
    })()))
    const { send, proxy, recordUsage } = await setup(forward)
    const response = await send({ model: 'test-model', stream: true })
    const reader = response.body!.getReader()
    try {
      expect(response.status).toBe(200)
      const { value, done } = await reader.read()
      expect(done).toBe(false)
      expect(new TextDecoder().decode(value)).toBe(SSE_USAGE)
    } finally {
      breakStream.release()
    }
    expect(await reader.read()).toEqual({ value: undefined, done: true })
    expect(forward).toHaveBeenCalledTimes(1)
    expect(recordUsage.mock.calls).toEqual([
      [user, 17, expect.any(Date), 'other', expect.any(Number)]
    ])
    expect(proxy.getUpstreamHealth().failoverSwitchCount).toBe(0)
  })

  it('does not replay or count a failure when the client disconnects waiting for headers', async () => {
    const started = latch()
    const aborted = latch()
    const forward = vi.fn<UpstreamForwardFn>().mockImplementation(({ signal }) => {
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          aborted.release()
          reject(new Error('client disconnected'))
        }, { once: true })
        started.release()
      })
    })
    const { send, proxy, recordUsage } = await setup(forward)
    const client = new AbortController()
    const response = send(undefined, client.signal).catch((error: unknown) => error)
    await started.promise
    client.abort()
    expect(await response).toMatchObject({ name: 'AbortError' })
    await aborted.promise
    expect(forward).toHaveBeenCalledTimes(1)
    expect(recordUsage).not.toHaveBeenCalled()
    expect(proxy.getUpstreamHealth()).toMatchObject({
      primaryConsecutiveFailures: 0,
      failoverSwitchCount: 0
    })
  })

  it.each([true, false])('opens after two failures and probes after cooldown (recover: %s)', async (recover) => {
    let now = 100_000
    let primaryHealthy = false
    const forward = vi.fn<UpstreamForwardFn>().mockImplementation(async ({ upstreamUrl }) => {
      if (upstreamUrl.startsWith(PRIMARY_URL) && !primaryHealthy) {
        throw new Error('primary unavailable')
      }
      return jsonResponse()
    })
    const { proxy, send } = await setup(forward, { nowFn: () => now, failoverCooldownMs: 1 })
    const requestOk = async (): Promise<void> => {
      const response = await send()
      expect(response.status).toBe(200)
      await response.text()
    }
    await requestOk()
    expect(proxy.getUpstreamHealth()).toMatchObject({
      activeGateway: 'primary',
      primaryConsecutiveFailures: 1,
      primaryCooldownRemainingMs: 0
    })
    await requestOk()
    expect(proxy.getUpstreamHealth()).toEqual({
      hasFallback: true,
      activeGateway: 'fallback',
      primaryConsecutiveFailures: 2,
      primaryCooldownRemainingMs: 5_000,
      failoverSwitchCount: 2,
      primaryRecoveryCount: 0
    })
    forward.mockClear()
    now += 4_999
    await requestOk()
    expect(forward.mock.calls.map(([args]) => args.upstreamUrl)).toEqual([
      `${FALLBACK_URL}chat/completions?test=1`
    ])
    expect(proxy.getUpstreamHealth().primaryCooldownRemainingMs).toBe(1)
    forward.mockClear()
    now += 2
    primaryHealthy = recover
    expect(proxy.getUpstreamHealth().activeGateway).toBe('primary')
    await requestOk()
    expect(forward.mock.calls.map(([args]) => args.upstreamUrl)).toEqual(
      recover
        ? [`${PRIMARY_URL}/chat/completions?test=1`]
        : [`${PRIMARY_URL}/chat/completions?test=1`, `${FALLBACK_URL}chat/completions?test=1`]
    )
    expect(proxy.getUpstreamHealth()).toMatchObject({
      activeGateway: recover ? 'primary' : 'fallback',
      primaryConsecutiveFailures: recover ? 0 : 3,
      primaryCooldownRemainingMs: recover ? 0 : 5_000,
      failoverSwitchCount: recover ? 2 : 3,
      primaryRecoveryCount: recover ? 1 : 0
    })
  })

  it('exposes only non-sensitive health fields', async () => {
    const credentialedUrl = 'https://fake-user:fake-password@fallback.invalid/v1'
    const { proxy } = await setup(vi.fn<UpstreamForwardFn>(), {
      fallbackTenantAiKey: FALLBACK_KEY,
      fallbackUpstreamBaseUrl: credentialedUrl
    })
    const health = proxy.getUpstreamHealth()
    expect(health).toEqual({
      hasFallback: true,
      activeGateway: 'primary',
      primaryConsecutiveFailures: 0,
      primaryCooldownRemainingMs: 0,
      failoverSwitchCount: 0,
      primaryRecoveryCount: 0
    })
    const serialized = JSON.stringify(health)
    for (const secret of [PRIMARY_KEY, FALLBACK_KEY, PRIMARY_URL, credentialedUrl, 'fake-password']) {
      expect(serialized).not.toContain(secret)
    }
  })
})
