import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DailyTokenQuotaGuard,
  toBeijingDateKey,
  toBeijingMonthKey,
  type UsageDiskStateV2
} from './concurrency-and-quota'
import { FengshenMultiUserController } from './hooks'
import { LocalAiMeteringProxy, type UpstreamForwardFn } from './local-ai-metering-proxy'
import { lookupManagedRpcPolicy } from './rpc-policy-whitelist'
import {
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  computeUsagePoints,
  parseModelComputeRates,
  readMultiUserRuntimeConfig,
  type FengshenUserContext
} from './types'

const NOW = new Date('2026-12-28T16:30:00Z')
const PREVIOUS_DAY = new Date('2026-12-28T15:59:59Z')
const EMPLOYEE: FengshenUserContext = {
  tenantId: '1',
  tenantSlug: 'test-tenant',
  userId: 1,
  username: 'employee',
  role: 'operator',
  roleCodes: [],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: [],
  scopeHash: 'test'
}
const BOSS: FengshenUserContext = {
  ...EMPLOYEE,
  userId: 2,
  username: 'boss',
  role: 'owner',
  isBoss: true,
  scopeMode: 'unrestricted'
}
const ADMIN: FengshenUserContext = { ...EMPLOYEE, userId: 3, username: 'admin', role: 'admin' }
const SUMMARY_RPC = 'fengshen.usage.summary'
const SET_CAP_RPC = 'fengshen.usage.setEmployeeDailyCap'

let tenantRoot: string
let ledgerPath: string

beforeEach(() => {
  tenantRoot = mkdtempSync(join(tmpdir(), 'orca-usage-quota-'))
  ledgerPath = join(tenantRoot, 'usage_daily.json')
})

afterEach(() => {
  rmSync(tenantRoot, { force: true, recursive: true })
})

function readLedger(): UsageDiskStateV2 {
  return JSON.parse(readFileSync(ledgerPath, 'utf8')) as UsageDiskStateV2
}

function callRpc(
  controller: FengshenMultiUserController,
  user: FengshenUserContext,
  method: string,
  params?: unknown
) {
  return controller.handleBuiltinRpc(
    { id: 'quota-test', method, params },
    {
      deviceId: `device-${user.userId}`,
      userContext: user,
      boundAt: NOW.getTime(),
      lastSeenAt: NOW.getTime()
    }
  )
}

async function postInference(proxy: LocalAiMeteringProxy, user: FengshenUserContext, model: string) {
  const socket = new Socket()
  try {
    const req = new IncomingMessage(socket)
    req.method = 'POST'
    req.url = '/v1/chat/completions'
    req.headers = {
      authorization: `Bearer ${proxy.mintUserToken(user).token}`,
      'content-type': 'application/json'
    }
    req.push(Buffer.from(JSON.stringify({ model, messages: [] })))
    req.push(null)
    const res = new ServerResponse(req)
    const end = vi.spyOn(res, 'end')
    await proxy['handleRequest'](req, res, true)
    const body = end.mock.calls[0]?.[0]
    return {
      status: res.statusCode,
      body: Buffer.isBuffer(body) ? (JSON.parse(body.toString('utf8')) as unknown) : undefined
    }
  } finally {
    socket.destroy()
  }
}

describe('monthly company quota configuration', () => {
  const cases: [string | undefined, number | null][] = [
    [undefined, null],
    ['', null],
    ['0', null],
    [' 52000 ', 52_000],
    ['1', 10_000],
    ['1000000000001', 1_000_000_000_000],
    ['bad', null],
    ['123abc', null],
    ['10.5', null],
    ['-5', null]
  ]

  it.each(cases)('parses ORCA_MONTHLY_TOKEN_QUOTA=%s as %s', (raw, expected) => {
    const env: NodeJS.ProcessEnv = { ORCA_TENANT_ROOT: tenantRoot }
    if (raw !== undefined) {
      env.ORCA_MONTHLY_TOKEN_QUOTA = raw
    }
    expect(readMultiUserRuntimeConfig(env).monthlyTokenQuota).toBe(expected)
  })
})

describe('usage ledger v2', () => {
  it('migrates v1 usage and preserves historical tokens and daily caps across reloads', () => {
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 1,
        daily: {
          '2026-12-28': {
            '1': { username: EMPLOYEE.username, tokens: 40 },
            '2': { username: BOSS.username, tokens: 0 }
          }
        },
        customCaps: { '1': 150, '3': null }
      })
    )
    const quota = new DailyTokenQuotaGuard(tenantRoot)
    expect(quota.getUsageSummary(EMPLOYEE, 'month', NOW).personal).toMatchObject({
      usedMonth: 40,
      requestsMonth: 1,
      dailyCap: 150
    })
    quota.recordUsage(EMPLOYEE, 10.6, NOW, 'pro')
    expect(readLedger()).toMatchObject({
      version: 2,
      daily: {
        '2026-12-28': {
          '1': {
            username: EMPLOYEE.username,
            tokens: 40,
            requests: 1,
            byTier: { simple: 0, pro: 0, ultra: 0, other: 40 }
          },
          '2': {
            username: BOSS.username,
            tokens: 0,
            points: 0,
            requests: 0,
            byTier: { simple: 0, pro: 0, ultra: 0, other: 0 }
          }
        },
        '2026-12-29': {
          '1': {
            username: EMPLOYEE.username,
            tokens: 11,
            requests: 1,
            byTier: { simple: 0, pro: 11, ultra: 0, other: 0 }
          }
        }
      },
      monthlyArchive: {},
      customCaps: { '1': 150, '3': null }
    })
    const reloaded = new DailyTokenQuotaGuard(tenantRoot)
    expect(reloaded.getUsageSummary(BOSS, 'month', NOW)).toMatchObject({
      company: { usedMonth: 51, requestsMonth: 2 },
      tierBreakdown: { simple: 0, pro: 11, ultra: 0, other: 40 }
    })
    expect(reloaded.effectiveCapFor(ADMIN)).toBeNull()
  })

  it('cuts over both daily and monthly accounting at midnight Beijing time', () => {
    expect(toBeijingDateKey(PREVIOUS_DAY)).toBe('2026-12-28')
    expect(toBeijingDateKey(NOW)).toBe('2026-12-29')
    const monthStart = new Date('2026-12-31T16:00:00Z')
    expect(toBeijingMonthKey(monthStart)).toBe('2027-01')
    const quota = new DailyTokenQuotaGuard(tenantRoot, 50, 100)
    quota.recordUsage(EMPLOYEE, 50, PREVIOUS_DAY)
    expect(quota.checkCanConsume(EMPLOYEE, PREVIOUS_DAY)).toMatchObject({
      allowed: false, reason: 'daily_token_cap_exceeded', usedToday: 50, cap: 50
    })
    expect(quota.checkCanConsume(EMPLOYEE, NOW)).toEqual({ allowed: true, usedToday: 0, cap: 50 })
    quota.recordUsage(EMPLOYEE, 50, NOW)
    expect(quota.checkCanConsume(EMPLOYEE, NOW)).toEqual({
      allowed: false,
      reason: 'company_monthly_quota_exceeded',
      usedToday: 50,
      cap: 100,
      message: COMPANY_QUOTA_EXHAUSTED_MESSAGE
    })
    expect(quota.checkCanConsume(BOSS, NOW)).toMatchObject({
      allowed: false, reason: 'company_monthly_quota_exceeded'
    })
    expect(quota.checkCanConsume(EMPLOYEE, monthStart)).toEqual({ allowed: true, usedToday: 0, cap: 50 })
  })

  it('folds records older than 90 Beijing days into their month without double counting', () => {
    const quota = new DailyTokenQuotaGuard(tenantRoot, 200_000, 85)
    const retainedDay = new Date('2026-09-30T00:00:00Z')
    quota.recordUsage(EMPLOYEE, 30, new Date('2026-09-01T00:00:00Z'), 'simple')
    quota.recordUsage(EMPLOYEE, 20, new Date('2026-09-29T00:00:00Z'), 'pro')
    quota.recordUsage(BOSS, 15, new Date('2026-09-29T00:00:00Z'), 'ultra')
    quota.recordUsage(EMPLOYEE, 20, retainedDay, 'other')
    quota.recordUsage(EMPLOYEE, 5, PREVIOUS_DAY, 'pro')
    quota.recordUsage(EMPLOYEE, 5, NOW, 'pro')
    quota.recordUsage(BOSS, 5, NOW, 'ultra')

    const state = readLedger()
    expect(Object.keys(state.daily).sort()).toEqual(['2026-09-30', '2026-12-28', '2026-12-29'])
    expect(state.monthlyArchive).toMatchObject({
      '2026-09': {
        tokens: 65,
        requests: 3,
        byTier: { simple: 30, pro: 20, ultra: 15, other: 0 },
        users: {
          '1': {
            username: EMPLOYEE.username,
            tokens: 50,
            requests: 2,
            byTier: { simple: 30, pro: 20, ultra: 0, other: 0 }
          },
          '2': {
            username: BOSS.username,
            tokens: 15,
            requests: 1,
            byTier: { simple: 0, pro: 0, ultra: 15, other: 0 }
          }
        }
      }
    })
    const reloaded = new DailyTokenQuotaGuard(tenantRoot, 200_000, 85)
    expect(reloaded.getUsageSummary(EMPLOYEE, 'month', retainedDay)).toMatchObject({
      personal: { usedToday: 20, usedMonth: 70, requestsMonth: 3 },
      company: { usedToday: 20, usedMonth: 85, requestsMonth: 4, quotaExceededMonth: true }
    })
    expect(reloaded.getUsageSummary(BOSS, 'month', retainedDay)).toMatchObject({
      tierBreakdown: { simple: 30, pro: 20, ultra: 15, other: 20 },
      leaderboard: [
        { userId: 1, used: 70, sharePercent: 82.4 },
        { userId: 2, used: 15, sharePercent: 17.6 }
      ]
    })
    expect(reloaded.checkCanConsume(BOSS, retainedDay)).toMatchObject({
      allowed: false,
      reason: 'company_monthly_quota_exceeded'
    })
    reloaded.compactArchive(NOW, 0)
    reloaded.recordUsage(EMPLOYEE, 1, NOW)
    expect(Object.keys(readLedger().daily).sort()).toEqual(['2026-12-28', '2026-12-29'])
  })

  it.each([50, null])('honors the persisted monthly quota override %s', (override) => {
    writeFileSync(
      ledgerPath,
      JSON.stringify({ version: 2, daily: {}, monthlyArchive: {}, customCaps: {}, monthlyQuotaOverride: override })
    )
    const quota = new DailyTokenQuotaGuard(tenantRoot, 200_000, 10)
    quota.recordUsage(EMPLOYEE, 20, NOW)
    expect(quota.effectiveMonthlyCompanyQuota()).toBe(override)
    expect(quota.checkCanConsume(EMPLOYEE, NOW).allowed).toBe(true)
    expect(readLedger().monthlyQuotaOverride).toBe(override)
  })

  it('disallows cap changes from station managers and validates target IDs', () => {
    const quota = new DailyTokenQuotaGuard(tenantRoot)
    expect(() => quota.setUserDailyCap({ ...EMPLOYEE, role: 'station_mgr' }, 4, 10)).toThrow()
    expect(() => quota.setUserDailyCap(BOSS, 0, 10)).toThrow()
    expect(() => quota.setUserDailyCap(BOSS, 4, 0.5)).toThrow()
  })
})

describe('LocalAiMeteringProxy quota metering', () => {
  it('records one request and the correct model tier for each successful inference', async () => {
    const quotaGuard = new DailyTokenQuotaGuard(tenantRoot)
    const tokensByModel: Record<string, number> = { flash: 10, max: 20, ultra: 30 }
    const forward = vi.fn(async ({ body }: Parameters<UpstreamForwardFn>[0]) => {
      const { model } = JSON.parse(body.toString('utf8')) as { model: string }
      const tokens = tokensByModel[model] ?? 0
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from(JSON.stringify({ model, usage: { total_tokens: tokens } }))
      }
    })
    const proxy = new LocalAiMeteringProxy({
      quotaGuard,
      tenantAiKey: 'test-ai-key',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      upstreamForward: forward,
      nowFn: () => NOW.getTime(),
      modelTierRoutes: { 'guanlan-simple': ['flash'], 'guanlan-pro': ['max'], 'guanlan-ultra': ['ultra'] }
    })
    for (const [requested, routed] of [
      ['guanlan-simple', 'flash'],
      ['guanlan-pro', 'max'],
      ['guanlan-ultra', 'ultra'],
      ['flash', 'flash']
    ]) {
      expect(await postInference(proxy, EMPLOYEE, requested)).toMatchObject({
        status: 200, body: { model: routed }
      })
    }
    expect(forward).toHaveBeenCalledTimes(4)
    expect(readLedger().daily['2026-12-29']['1']).toMatchObject({
      username: EMPLOYEE.username,
      tokens: 70,
      requests: 4,
      byTier: { simple: 20, pro: 20, ultra: 30, other: 0 }
    })
  })

  it('computes exact New API compute points with cached_tokens for OpenAI and Anthropic formats', async () => {
    const expectedUltraUncached = computeUsagePoints({
      promptTokens: 6190,
      cachedTokens: 0,
      completionTokens: 7,
      tier: 'ultra',
      model: 'TokenSwitch-Ultra'
    })
    // (6190 + 7 * 3) * 26 / 500_000 = 161_486 / 500_000 = 0.322972 -> 0.323
    expect(expectedUltraUncached).toBe(0.323)

    const expectedUltraCached = computeUsagePoints({
      promptTokens: 6190,
      cachedTokens: 6144,
      completionTokens: 7,
      tier: 'ultra',
      model: 'TokenSwitch-Ultra'
    })
    // ((6190 - 6144) + 6144 * 0.0333 + 7 * 3) * 26 / 500_000 = 0.0141
    expect(expectedUltraCached).toBe(0.0141)

    const customRates = parseModelComputeRates(
      JSON.stringify({
        tiers: { pro: { modelRatio: 16, completionRatio: 3, cacheRatio: 0.02 } }
      })
    )
    expect(
      computeUsagePoints({
        promptTokens: 10_000,
        cachedTokens: 5_000,
        completionTokens: 1_000,
        tier: 'pro',
        rates: customRates
      })
    ).toBe(0.2592)

    const quotaGuard = new DailyTokenQuotaGuard(tenantRoot, 200_000, null, 100, 500)
    const forward = vi.fn(async () => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(
        JSON.stringify({
          model: 'gpt-6.2-sol',
          usage: {
            prompt_tokens: 6190,
            completion_tokens: 7,
            total_tokens: 6197,
            prompt_tokens_details: { cached_tokens: 6144 }
          }
        })
      )
    }))
    const proxy = new LocalAiMeteringProxy({
      quotaGuard,
      tenantAiKey: 'test-ai-key',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      upstreamForward: forward,
      nowFn: () => NOW.getTime()
    })
    expect((await postInference(proxy, EMPLOYEE, 'guanlan-ultra')).status).toBe(200)
    expect(readLedger().daily['2026-12-29']['1']).toMatchObject({
      tokens: 6197,
      points: 0.0141,
      byTierPoints: { simple: 0, pro: 0, ultra: 0.0141, other: 0 }
    })
    expect(quotaGuard.getUsageSummary(BOSS, 'month', NOW)).toMatchObject({
      unit: 'compute_points',
      company: {
        monthlyQuotaPoints: 500,
        usedMonthPoints: 0.0141,
        remainingMonthPoints: 499.9859
      }
    })
  })

  it('returns 402 at the company limit without calling the upstream, even for the boss', async () => {
    const quotaGuard = new DailyTokenQuotaGuard(tenantRoot, 100, 100)
    quotaGuard.recordUsage(EMPLOYEE, 100, NOW, 'simple')
    const forward = vi.fn(async () => {
      throw new Error('unexpected upstream call')
    })
    const proxy = new LocalAiMeteringProxy({
      quotaGuard,
      tenantAiKey: 'test-ai-key',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      upstreamForward: forward,
      nowFn: () => NOW.getTime()
    })
    expect(await postInference(proxy, BOSS, 'guanlan-pro')).toEqual({
      status: 402,
      body: { ok: false, code: 'company_quota_exhausted', error: COMPANY_QUOTA_EXHAUSTED_MESSAGE }
    })
    expect(forward).not.toHaveBeenCalled()
  })

  it('preserves the two-argument record call for unknown models and the employee 429', async () => {
    const quotaGuard = new DailyTokenQuotaGuard(tenantRoot, 17)
    const record = vi.spyOn(quotaGuard, 'recordUsage')
    const forward = vi.fn(async () => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(JSON.stringify({ usage: { total_tokens: 17 } }))
    }))
    const proxy = new LocalAiMeteringProxy({
      quotaGuard,
      tenantAiKey: 'test-ai-key',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      upstreamForward: forward,
      nowFn: () => NOW.getTime()
    })
    expect((await postInference(proxy, EMPLOYEE, 'test-model')).status).toBe(200)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0]?.slice(0, 2)).toEqual([EMPLOYEE, 17])
    quotaGuard.recordUsage(EMPLOYEE, 17, NOW)
    expect(await postInference(proxy, EMPLOYEE, 'test-model')).toMatchObject({
      status: 429,
      body: { ok: false, code: 'daily_token_cap_exceeded' }
    })
    expect(forward).toHaveBeenCalledTimes(1)
  })
})

describe('managed usage RPCs', () => {
  function makeController(active = true): FengshenMultiUserController {
    return new FengshenMultiUserController(
      readMultiUserRuntimeConfig({
        ORCA_TENANT_ROOT: tenantRoot,
        ORCA_GLOBAL_SLOTS_DIR: join(tenantRoot, 'slots'),
        ORCA_MANAGED_MULTI_USER: '1',
        ORCA_MONTHLY_TOKEN_QUOTA: '10000',
        ORCA_DAILY_TOKEN_SOFT_CAP: '1000'
      }),
      {
        nowFn: () => NOW.getTime(),
        statusFetcher: async () =>
          active ? { isActive: true } : { isActive: false, reason: 'user_deactivated' }
      }
    )
  }

  function seedUsage(controller: FengshenMultiUserController): void {
    controller.quotaGuard.recordUsage(EMPLOYEE, 50, PREVIOUS_DAY, 'pro')
    controller.quotaGuard.recordUsage(EMPLOYEE, 20, NOW, 'simple')
    controller.quotaGuard.recordUsage(BOSS, 30, NOW, 'ultra')
  }

  it('allows employees to see personal and company totals but not team details or cap writes', async () => {
    const controller = makeController()
    seedUsage(controller)
    expect(await callRpc(controller, EMPLOYEE, SUMMARY_RPC)).toMatchObject({
      handled: true,
      ok: true,
      result: {
        period: 'month',
        dateKey: '2026-12-29',
        monthKey: '2026-12',
        canManageTeam: false,
        personal: {
          usedToday: 20,
          usedMonth: 70,
          requestsToday: 1,
          requestsMonth: 2,
          dailyCap: 1000,
          remainingToday: 980,
          capExceededToday: false
        },
        company: {
          monthlyQuota: 10_000,
          usedToday: 50,
          usedMonth: 100,
          requestsToday: 2,
          requestsMonth: 3,
          remainingMonth: 9_900,
          usagePercent: 1,
          quotaExceededMonth: false
        },
        leaderboard: null,
        tierBreakdown: null
      }
    })
    expect(await callRpc(controller, EMPLOYEE, SET_CAP_RPC, { targetUserId: 1, dailyCap: null }))
      .toMatchObject({ handled: true, ok: false, code: 'usage_manage_forbidden' })
  })

  it('returns ranked team details and persists the daily cap and explicit unlimited setting', async () => {
    const controller = makeController()
    seedUsage(controller)
    expect(await callRpc(controller, BOSS, SUMMARY_RPC, { period: 'today' })).toMatchObject({
      handled: true,
      ok: true,
      result: {
        period: 'today',
        canManageTeam: true,
        tierBreakdown: { simple: 20, pro: 0, ultra: 30, other: 0 },
        leaderboard: [
          { rank: 1, userId: 2, displayName: 'boss', used: 30, requests: 1, sharePercent: 60, dailyCap: null },
          { rank: 2, userId: 1, displayName: 'employee', used: 20, requests: 1, sharePercent: 40, dailyCap: 1000 }
        ]
      }
    })
    expect(await callRpc(controller, ADMIN, SET_CAP_RPC, { targetUserId: 1, dailyCap: 20 })).toEqual({
      handled: true, ok: true, result: { ok: true, targetUserId: 1, dailyCap: 20 }
    })
    expect(new DailyTokenQuotaGuard(tenantRoot).effectiveCapFor(EMPLOYEE)).toBe(20)
    expect(await callRpc(controller, ADMIN, SUMMARY_RPC, { period: 'month' })).toMatchObject({
      handled: true,
      ok: true,
      result: {
        period: 'month',
        canManageTeam: true,
        tierBreakdown: { simple: 20, pro: 50, ultra: 30, other: 0 },
        leaderboard: [
          { rank: 1, userId: 1, used: 70, requests: 2, sharePercent: 70, dailyCap: 20, isCapExceeded: true },
          { rank: 2, userId: 2, used: 30, requests: 1, sharePercent: 30 }
        ]
      }
    })
    expect(await callRpc(controller, BOSS, SET_CAP_RPC, { targetUserId: 1, dailyCap: null })).toEqual({
      handled: true, ok: true, result: { ok: true, targetUserId: 1, dailyCap: null }
    })
    expect(new DailyTokenQuotaGuard(tenantRoot).effectiveCapFor(EMPLOYEE)).toBeNull()
    expect(controller.quotaGuard.checkCanConsume(EMPLOYEE, NOW)).toMatchObject({ allowed: true, cap: null })
  })

  it('denies ops roles even when their account also has administrator privileges', async () => {
    const controller = makeController()
    const opsUser = { ...BOSS, roleCodes: ['ops_readonly', 'admin'], isSuperAdmin: true }
    for (const method of [SUMMARY_RPC, SET_CAP_RPC]) {
      expect(await callRpc(controller, opsUser, method, { targetUserId: 1, dailyCap: 1 }))
        .toMatchObject({ handled: true, ok: false, code: 'ops_readonly_forbidden' })
    }
  })

  it('revalidates active status before authorizing either RPC', async () => {
    const controller = makeController(false)
    expect(await callRpc(controller, EMPLOYEE, SUMMARY_RPC)).toMatchObject({
      handled: true, ok: false, code: 'unauthorized'
    })
    expect(await callRpc(controller, BOSS, SET_CAP_RPC, { targetUserId: 1, dailyCap: 1 })).toMatchObject({
      handled: true, ok: false, code: 'unauthorized'
    })
  })

  it('rejects invalid periods, target IDs, and cap values', async () => {
    const controller = makeController()
    expect(await callRpc(controller, EMPLOYEE, SUMMARY_RPC, { period: null })).toMatchObject({
      handled: true, ok: false, code: 'invalid_period'
    })
    for (const [targetUserId, dailyCap] of [
      [0, 1],
      ['1', 1],
      [Number.MAX_SAFE_INTEGER + 1, 1],
      [1, undefined],
      [1, 1.5],
      [1, 100_000_001]
    ]) {
      expect(await callRpc(controller, ADMIN, SET_CAP_RPC, { targetUserId, dailyCap })).toMatchObject({
        handled: true, ok: false, code: 'invalid_params'
      })
    }
  })

  it('whitelists both usage RPCs', () => {
    expect(lookupManagedRpcPolicy(SUMMARY_RPC)).toEqual({ kind: 'fengshen_custom' })
    expect(lookupManagedRpcPolicy(SET_CAP_RPC)).toEqual({ kind: 'fengshen_custom' })
  })
})
