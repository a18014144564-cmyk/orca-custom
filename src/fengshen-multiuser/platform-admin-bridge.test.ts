import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { FengshenMultiUserController } from './hooks'
import { NonceReplayCache, verifyHmacRequest } from './internal-hmac-server'
import {
  PlatformAdminBridgeError,
  createPlatformAdminTenantBossLoopback,
  fetchPlatformAdminOverviewLoopback,
  listPlatformAdminTenantBossesLoopback,
  onboardPlatformAdminTenantLoopback,
  setPlatformAdminTenantQuotaLoopback,
  setPlatformAdminTenantStatusLoopback,
  syncPlatformAdminTenantSeatsLoopback,
  triggerPlatformAdminCollectionLoopback,
  updatePlatformAdminSchedulerConfigLoopback,
  type PlatformAdminCreateTenantBossInput,
  type PlatformAdminLoopbackOptions,
  type PlatformAdminOnboardTenantInput,
  type PlatformAdminSchedulerUpdateInput
} from './platform-admin-bridge'
import { lookupManagedRpcPolicy } from './rpc-policy-whitelist'
import { readMultiUserRuntimeConfig, type FengshenUserContext } from './types'

const tenantId = 'ffb43210-1234-1234-abcd-123456789abc'
const actorTenantId = '88a43210-1234-1234-abcd-123456789abc'
const secret = 'test-platform-signing-secret'
const databaseUrl = 'postgresql://seat:password@localhost/private_db'
const gatewayUrl = 'https://gateway.invalid/v1'
const gatewayKey = 'gateway-test-credential'
const leaked = {
  databaseUrl, password: 'seat-leak', base_url: gatewayUrl, apiKey: gatewayKey, hmacSecret: secret,
  employeeName: '测试员工姓名', employeeId: 'employee-private-id', databaseName: 'private_db',
  chatContent: 'private-chat-content', filePath: '/private/employee.txt'
}
const admin: FengshenUserContext = {
  tenantId: actorTenantId.toUpperCase(),
  tenantSlug: 'platform',
  userId: 101,
  username: '平台 运维+&',
  role: 'platform_admin',
  roleCodes: [],
  isBoss: false,
  isSuperAdmin: true,
  scopeMode: 'unrestricted',
  allowedViews: [],
  scopeHash: ''
}
const gatewayHealth = {
  hasFallback: true,
  activeGateway: 'fallback' as const,
  primaryConsecutiveFailures: 2,
  primaryCooldownRemainingMs: 500,
  failoverSwitchCount: 3,
  primaryRecoveryCount: 1
}
const overview = {
  generated_at: '2026-12-28T09:00:00Z',
  actorTier: 'untrusted-tier',
  tenants: [{
    tenant_id: tenantId,
    slug: 'guanlan',
    name: '观澜企业',
    enabled: true,
    bound_city_count: 9,
    in_guanlan_scheduler: true,
    collection_status: {
      overall_status: 'warning',
      alert_summary: '采集延迟，请关注',
      last_success_at: '2026-12-28T08:15:00+00:00',
      active_alert_kind: 'collection_delayed',
      ...leaked
    },
    quota_usage: {
      monthly_token_quota: 10_000,
      used_today: 600,
      used_month: 3_505,
      requests_month: 12,
      remaining_month: 6_495,
      usage_percent: 35.06,
      warning_level: 'normal',
      ...leaked
    },
    ...leaked
  }],
  quota_summary: {
    quota_configured_tenant_count: 1,
    warning_tenant_count: 0,
    exhausted_tenant_count: 0,
    total_used_today: 600,
    total_used_month: 3_505,
    total_requests_month: 12,
    ...leaked
  },
  scheduler: {
    tenant_ids: [tenantId, databaseUrl],
    browser_pool_enabled: true,
    browser_pool_max_active: 2,
    allow_browser_refresh: true,
    ...leaked
  },
  browser_pool: {
    enabled: true,
    max_active: 2,
    active_count: 1,
    slots: [{
      tenant_id: tenantId,
      slug: 'guanlan',
      active: true,
      viewer_locked: true,
      last_active_at: '2026-12-28T08:45:00Z',
      last_woke_at: '2026-12-28T08:30:00.123456+00:00',
      last_stopped_at: '2026-12-28T08:20:00Z',
      last_reason: 'manual_wake',
      ...leaked
    }],
    ...leaked
  },
  backup: {
    available: true,
    status: 'healthy',
    created_at: '2026-12-28T08:00:00Z',
    databases_ok_count: 3,
    databases_failed_count: 0,
    has_runtime_config: true,
    ...leaked
  },
  aiGatewayHealth: leaked,
  ...leaked
}
const seatSync = {
  ok: true,
  synced_count: 5,
  failed_count: 1,
  ddl_rebuilt_count: 2,
  scope_rows_updated_count: 3,
  details: [leaked],
  ...leaked
}
const baseOptions: PlatformAdminLoopbackOptions = {
  actor: admin,
  authGateUrl: 'http://127.0.0.1:12345',
  hmacSecret: secret
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), init)
}

const tenantPath = `/internal/platform-admin/tenants/${tenantId}`
const wireAdmin = {
  user_id: admin.userId,
  username: admin.username,
  role: admin.role,
  is_superadmin: true,
  ops_readonly: false,
  tenant_id: actorTenantId,
  tenant_slug: admin.tenantSlug
}

const onboardPath = '/internal/platform-admin/tenants/onboard'
const onboardInput = {
  companyName: '观澜新客户', slug: 'guanlan_new', bossUsername: 'Customer.Boss', monthlyQuota: 25_000, agencyId: '0042'
} satisfies PlatformAdminOnboardTenantInput
const tempPassword = 'synthetic-temp-password'
const onboardResponse = {
  ok: true,
  tenant_id: tenantId.toUpperCase(),
  company_name: onboardInput.companyName,
  slug: onboardInput.slug,
  boss_username: onboardInput.bossUsername,
  temp_password: tempPassword,
  monthly_quota: onboardInput.monthlyQuota,
  browser_ready: true,
  scheduler_added: false,
  ...leaked
}

function expectOnboardProjection(result: unknown, overrides: Record<string, unknown> = {}): void {
  const expected = {
    ok: true,
    tenantId,
    companyName: onboardInput.companyName,
    slug: onboardInput.slug,
    bossUsername: onboardInput.bossUsername,
    bossName: '',
    tempPassword,
    monthlyQuota: onboardInput.monthlyQuota,
    browserReady: true,
    schedulerAdded: false,
    ...overrides
  }
  const projected = result as Record<string, unknown>
  expect(Object.keys(projected).sort()).toEqual(Object.keys(expected).sort())
  for (const [key, value] of Object.entries(expected)) {
    expect(projected[key] === value, key).toBe(true)
  }
}

const createBossInput = {
  tenantId, username: 'New.Boss-2', displayName: '王老板'
} satisfies PlatformAdminCreateTenantBossInput
const bossTempPassword = 'synthetic-boss-credential'
const createBossResponse = {
  ok: true,
  tenant_id: tenantId.toUpperCase(),
  user_id: 77,
  username: createBossInput.username,
  display_name: createBossInput.displayName,
  temp_password: bossTempPassword,
  password_generated: true,
  is_active: true,
  access_sync_pending: false,
  ...leaked
}
const createBossExpected = {
  ok: true,
  tenantId,
  userId: 77,
  username: createBossInput.username,
  displayName: createBossInput.displayName,
  tempPassword: bossTempPassword,
  passwordGenerated: true,
  isActive: true,
  accessSyncPending: false
}
const bossProjection = {
  userId: 77,
  username: createBossInput.username,
  displayName: createBossInput.displayName,
  isActive: true,
  createdAt: '2026-12-28T08:00:00Z',
  lastLoginAt: null,
  mustChangePassword: true
}
const bossesListResponse = {
  ok: true,
  bosses: [{
    user_id: 77,
    username: createBossInput.username,
    display_name: createBossInput.displayName,
    is_active: true,
    created_at: '2026-12-28T08:00:00Z',
    last_login_at: null,
    must_change_password: true,
    ...leaked
  }],
  ...leaked
}

it('signs the full query and exact body bytes for all platform admin loopback methods', async () => {
  const quotas = [25_000, 10_000, 1_000_000_000_000, null] as const
  const nonceCache = new NonceReplayCache()
  const seen: { method: string; path: string; body: unknown; verified: boolean }[] = []
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk))
      }
      const bodyBytes = Buffer.concat(chunks)
      const path = req.url ?? ''
      const method = req.method ?? ''
      const { ok } = verifyHmacRequest({ secret, path, method, bodyBytes, headers: req.headers, nonceCache })
      seen.push({ method, path, body: bodyBytes.length ? JSON.parse(bodyBytes.toString('utf8')) : null, verified: ok })
      res.writeHead(ok ? 200 : 403, { 'content-type': 'application/json' })
      if (method === 'GET') {
        res.end(JSON.stringify(path.split('?')[0] === `${tenantPath}/bosses` ? bossesListResponse : overview))
      } else if (path === onboardPath) {
        res.end(JSON.stringify(onboardResponse))
      } else if (path.endsWith('/bosses')) {
        res.end(JSON.stringify(createBossResponse))
      } else if (path.endsWith('/sync-seats')) {
        res.end(JSON.stringify(seatSync))
      } else if (path.endsWith('/scheduler-config')) {
        res.end(JSON.stringify({
          ok: true,
          scheduler: { ...overview.scheduler, browser_pool_max_active: 12, allow_browser_refresh: false }
        }))
      } else if (path.endsWith('/trigger-collection')) {
        res.end(JSON.stringify({
          ok: true,
          queued: true,
          task_keys: ['orders', databaseUrl, 'seat_sync', secret, 'x'.repeat(121), 'bad\n', 1],
          ...leaked
        }))
      } else {
        res.end(JSON.stringify({ ok: true }))
      }
    } catch {
      res.writeHead(500).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('未取得本机测试端口。')
    }
    const options = { ...baseOptions, authGateUrl: `http://127.0.0.1:${address.port}/` }
    const result = await fetchPlatformAdminOverviewLoopback({
      ...options,
      aiGatewayHealth: { ...gatewayHealth, ...leaked } as typeof gatewayHealth
    })
    expect(await triggerPlatformAdminCollectionLoopback({
      ...options, tenantId: tenantId.toUpperCase(), taskKey: 'orders', accountId: 42
    })).toEqual({ ok: true, tenantId, queued: true, taskKeys: ['orders', 'seat_sync'] })
    await setPlatformAdminTenantStatusLoopback({ ...options, tenantId, enabled: false })
    for (const monthlyQuota of quotas) {
      expect(await setPlatformAdminTenantQuotaLoopback({ ...options, tenantId: tenantId.toUpperCase(), monthlyQuota }))
        .toEqual({ ok: true, tenantId, monthlyQuota })
    }
    expect(await updatePlatformAdminSchedulerConfigLoopback({
      ...options,
      config: {
        schedulerTenantIds: [tenantId.toUpperCase()],
        ORCA_BROWSER_POOL_ENABLED: true,
        browserPoolMaxActive: 12,
        allowBrowserRefresh: '0'
      }
    })).toEqual({
      ok: true,
      scheduler: { tenantIds: [tenantId], browserPoolEnabled: true, browserPoolMaxActive: 6, allowBrowserRefresh: false }
    })
    expect(await syncPlatformAdminTenantSeatsLoopback({ ...options, tenantId })).toEqual({
      ok: true,
      syncedCount: 5,
      failedCount: 1,
      ddlRebuiltCount: 2,
      scopeRowsUpdatedCount: 3
    })
    expectOnboardProjection(await onboardPlatformAdminTenantLoopback({
      ...options,
      input: { ...onboardInput, companyName: ` ${onboardInput.companyName} `, agencyId: ' 0042 ' }
    }))
    const bossesResult = await listPlatformAdminTenantBossesLoopback({
      ...options, tenantId: tenantId.toUpperCase()
    })
    expect(bossesResult).toEqual({ ok: true, tenantId, bosses: [bossProjection] })
    expect(await createPlatformAdminTenantBossLoopback({ ...options, input: createBossInput }))
      .toEqual(createBossExpected)
    const query = new URLSearchParams({
      user_id: String(wireAdmin.user_id),
      username: wireAdmin.username,
      role: wireAdmin.role,
      is_superadmin: 'true',
      ops_readonly: 'false',
      tenant_id: wireAdmin.tenant_id
    })
    expect(seen).toEqual([
      { method: 'GET', path: `/internal/platform-admin/overview?${query}`, body: null, verified: true },
      {
        method: 'POST', path: `${tenantPath}/trigger-collection`, verified: true,
        body: { actor: wireAdmin, task_key: 'orders', account_id: 42 }
      },
      {
        method: 'POST', path: `${tenantPath}/status`, verified: true,
        body: { actor: wireAdmin, enabled: false }
      },
      ...quotas.map((monthlyQuota) => ({
        method: 'POST', path: `${tenantPath}/quota`, verified: true,
        body: { actor: wireAdmin, monthly_token_quota: monthlyQuota }
      })),
      {
        method: 'POST', path: '/internal/platform-admin/scheduler-config', verified: true,
        body: {
          actor: wireAdmin,
          config: {
            ORCA_SCHEDULER_TENANT_IDS: tenantId,
            ORCA_BROWSER_POOL_ENABLED: true,
            ORCA_BROWSER_POOL_MAX_ACTIVE: 6,
            ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH: false
          }
        }
      },
      { method: 'POST', path: `${tenantPath}/sync-seats`, body: { actor: wireAdmin }, verified: true },
      {
        method: 'POST', path: onboardPath, verified: true,
        body: {
          actor: wireAdmin,
          company_name: onboardInput.companyName,
          slug: onboardInput.slug,
           boss_username: onboardInput.bossUsername,
           boss_name: '',
           monthly_quota: onboardInput.monthlyQuota,
          agency_id: onboardInput.agencyId
        }
      },
      { method: 'GET', path: `${tenantPath}/bosses?${query}`, body: null, verified: true },
      {
        method: 'POST', path: `${tenantPath}/bosses`, verified: true,
        body: {
          actor: wireAdmin,
          username: createBossInput.username,
          display_name: createBossInput.displayName,
          password: ''
        }
      }
    ])
    expect(result).toEqual({
      generatedAt: overview.generated_at,
      actorTier: 'superadmin',
      tenants: [{
        tenantId,
        slug: 'guanlan',
        name: '观澜企业',
        enabled: true,
        boundCityCount: 9,
        inGuanlanScheduler: true,
        collectionStatus: {
          overallStatus: 'warning',
          alertSummary: '采集延迟，请关注',
          lastSuccessAt: '2026-12-28T08:15:00+00:00',
          activeAlertKind: 'collection_delayed'
        },
        quotaUsage: {
          monthlyQuota: 10_000, usedToday: 600, usedMonth: 3_505, requestsMonth: 12,
          remainingMonth: 6_495, usagePercent: 35.1, warningLevel: 'normal'
        }
      }],
      quotaSummary: {
        quotaConfiguredTenantCount: 1, warningTenantCount: 0, exhaustedTenantCount: 0,
        totalUsedToday: 600, totalUsedMonth: 3_505, totalRequestsMonth: 12
      },
      scheduler: { tenantIds: [tenantId], browserPoolEnabled: true, browserPoolMaxActive: 2, allowBrowserRefresh: true },
      browserPool: {
        enabled: true,
        maxActive: 2,
        activeCount: 1,
        slots: [{
          tenantId,
          slug: 'guanlan',
          active: true,
          viewerLocked: true,
          lastActiveAt: '2026-12-28T08:45:00Z',
          lastWokeAt: '2026-12-28T08:30:00.123456+00:00',
          lastStoppedAt: '2026-12-28T08:20:00Z',
          lastReason: 'manual_wake'
        }]
      },
      backup: {
        available: true,
        status: 'healthy',
        createdAt: '2026-12-28T08:00:00Z',
        databasesOkCount: 3,
        databasesFailedCount: 0,
        hasRuntimeConfig: true
      },
      aiGatewayHealth: gatewayHealth
    })
    const serialized = JSON.stringify(result)
    for (const value of [...Object.keys(leaked), ...Object.values(leaked)]) {
      expect(serialized).not.toContain(value)
    }
    const bossSerialized = JSON.stringify(bossesResult)
    for (const value of Object.values(leaked)) {
      expect(bossSerialized).not.toContain(value)
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
})

it('projects quota warnings, unlimited tenants and missing or malformed counters', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({
    tenants: [
      {
        tenantId,
        quotaUsage: {
          monthlyQuota: 20_000, usedToday: 1_000, usedMonth: 16_000, requestsMonth: 100,
          remainingMonth: -1, usagePercent: -1, warningLevel: leaked.employeeName, ...leaked
        }
      },
      {
        tenantId: actorTenantId,
        quota_usage: { monthly_quota: 10_000, used_month: 12_000, ...leaked }
      },
      {
        tenantId: 'ffb43210-1234-1234-abcd-123456789abd',
        quotaUsage: {
          monthlyQuota: null, usedToday: 30, usedMonth: 300, requestsMonth: 2,
          remainingMonth: 10, usagePercent: 80, warningLevel: 'exhausted', ...leaked
        }
      },
      { tenantId: 'ffb43210-1234-1234-abcd-123456789abe' },
      {
        tenantId: 'ffb43210-1234-1234-abcd-123456789abf',
        quotaUsage: { monthlyQuota: 9_999, usedToday: -1, usedMonth: '25', requestsMonth: 2.5, ...leaked }
      },
      {
        tenantId: 'ffb43210-1234-1234-abcd-123456789ab0',
        quotaUsage: {
          monthlyQuota: 10_000, usedMonth: 1, remainingMonth: 9_000,
          usagePercent: 120, warningLevel: 'warning'
        }
      }
    ],
    quotaSummary: {
      quotaConfiguredTenantCount: 3, warningTenantCount: 2, exhaustedTenantCount: 1,
      totalUsedToday: -1, totalUsedMonth: 28_301, totalRequestsMonth: '102', ...leaked
    }
  }))
  const result = await fetchPlatformAdminOverviewLoopback({ ...baseOptions, fetchImpl })
  const emptyUsage = {
    monthlyQuota: null, usedToday: 0, usedMonth: 0, requestsMonth: 0,
    remainingMonth: null, usagePercent: null, warningLevel: 'normal'
  }
  expect(result.tenants.map(({ quotaUsage }) => quotaUsage)).toEqual([
    {
      monthlyQuota: 20_000, usedToday: 1_000, usedMonth: 16_000, requestsMonth: 100,
      remainingMonth: 4_000, usagePercent: 80, warningLevel: 'warning'
    },
    {
      monthlyQuota: 10_000, usedToday: 0, usedMonth: 12_000, requestsMonth: 0,
      remainingMonth: 0, usagePercent: 100, warningLevel: 'exhausted'
    },
    { ...emptyUsage, usedToday: 30, usedMonth: 300, requestsMonth: 2 },
    emptyUsage,
    emptyUsage,
    {
      monthlyQuota: 10_000, usedToday: 0, usedMonth: 1, requestsMonth: 0,
      remainingMonth: 9_000, usagePercent: 100, warningLevel: 'warning'
    }
  ])
  expect(result.quotaSummary).toEqual({
    quotaConfiguredTenantCount: 3, warningTenantCount: 2, exhaustedTenantCount: 1,
    totalUsedToday: 0, totalUsedMonth: 28_301, totalRequestsMonth: 0
  })
})

it('defaults a missing quota summary to zero counters', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const result = await fetchPlatformAdminOverviewLoopback({ ...baseOptions, fetchImpl })
  expect(result.quotaSummary).toEqual({
    quotaConfiguredTenantCount: 0, warningTenantCount: 0, exhaustedTenantCount: 0,
    totalUsedToday: 0, totalUsedMonth: 0, totalRequestsMonth: 0
  })
})

it('omits invalid actor tenant identifiers and sends readonly flags even for a misflagged admin', async () => {
  const fetchImpl = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse(overview))
  const actor = { ...admin, roleCodes: ['OPS_READONLY'], tenantId: `${actorTenantId}\n` }
  const options = { ...baseOptions, actor, fetchImpl }
  expect(await fetchPlatformAdminOverviewLoopback(options)).toMatchObject({ actorTier: 'ops_readonly' })
  const [overviewUrl, overviewInit] = fetchImpl.mock.calls[0]
  const query = new URL(String(overviewUrl)).searchParams
  expect(query.get('tenant_id')).toBeNull()
  expect(query.get('tenant_slug')).toBeNull()
  expect(query.get('is_superadmin')).toBe('false')
  expect(query.get('ops_readonly')).toBe('true')
  expect(overviewInit).toMatchObject({ redirect: 'error', signal: expect.any(AbortSignal) })
  await triggerPlatformAdminCollectionLoopback({ ...options, tenantId })
  expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual({
    actor: {
      user_id: actor.userId,
      username: actor.username,
      role: actor.role,
      is_superadmin: false,
      ops_readonly: true,
      tenant_slug: actor.tenantSlug
    }
  })
})

it.each([
  { status: 'degraded', available: true, createdAt: overview.backup.created_at, ok: 2, failed: 1, hasConfig: true, max: 0, expectedMax: 1 },
  { status: 'empty', available: false, createdAt: null, ok: 0, failed: 0, hasConfig: false, max: undefined, expectedMax: 4 }
])('projects $status backups and normalizes scheduler capacity', async (example) => {
  const { status, available, createdAt, ok, failed, hasConfig, max, expectedMax } = example
  const fetchImpl = vi.fn(async () => jsonResponse({
    ...overview,
    scheduler: { ...overview.scheduler, browser_pool_max_active: max },
    backup: {
      available,
      status,
      created_at: createdAt,
      databases_ok_count: ok,
      databases_failed_count: failed,
      has_runtime_config: hasConfig
    }
  }))
  const result = await fetchPlatformAdminOverviewLoopback({ ...baseOptions, fetchImpl })
  expect(result.scheduler.browserPoolMaxActive).toBe(expectedMax)
  expect(result.backup).toEqual({
    available, status, createdAt, databasesOkCount: ok, databasesFailedCount: failed, hasRuntimeConfig: hasConfig
  })
})

it('redacts diagnostics in projected collection and browser pool fields', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({
    ...overview,
    tenants: [{
      ...overview.tenants[0],
      collection_status: {
        overall_status: databaseUrl,
        alert_summary: `采集失败：${databaseUrl}`,
        last_success_at: databaseUrl,
        active_alert_kind: secret
      }
    }],
    browser_pool: {
      ...overview.browser_pool,
      slots: [{ ...overview.browser_pool.slots[0], last_stopped_at: null, last_reason: databaseUrl }]
    }
  }))
  const result = await fetchPlatformAdminOverviewLoopback({ ...baseOptions, fetchImpl })
  expect(result.tenants[0].collectionStatus).toEqual({
    overallStatus: 'unknown', alertSummary: '暂无采集摘要', lastSuccessAt: null, activeAlertKind: null
  })
  expect(result.browserPool.slots[0]).toMatchObject({ lastStoppedAt: null, lastReason: null })
})

it('omits blank or overlong POST slugs and task key arrays with no valid identifiers', async () => {
  const fetchImpl = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) =>
    jsonResponse({ ok: true, queued: false, task_keys: [secret, databaseUrl] })
  )
  for (const tenantSlug of [' ', 'x'.repeat(121)]) {
    const actor = { ...admin, tenantSlug }
    expect(await triggerPlatformAdminCollectionLoopback({ ...baseOptions, actor, fetchImpl, tenantId }))
      .toEqual({ ok: true, tenantId, queued: false })
  }
  for (const [, init] of fetchImpl.mock.calls) {
    expect(JSON.parse(String(init?.body)).actor).not.toHaveProperty('tenant_slug')
  }
})

const quotaRpc = ['setTenantQuota', { tenantId, monthlyQuota: 25_000 }] as const
const onboardRpc = ['onboardTenant', onboardInput] as const
const listBossesRpc = ['listTenantBosses', { tenantId }] as const
const createBossRpc = ['createTenantBoss', createBossInput] as const
const rpcCases = [
  ['overview', {}],
  ['triggerCollection', { tenantId }],
  ['setTenantStatus', { tenantId, enabled: true }],
  quotaRpc,
  ['updateSchedulerConfig', { config: { browserPoolMaxActive: 3 } }],
  ['syncTenantSeats', { tenantId }],
  onboardRpc,
  listBossesRpc,
  createBossRpc
] as const

const bridgeCalls = [
  fetchPlatformAdminOverviewLoopback,
  triggerPlatformAdminCollectionLoopback,
  setPlatformAdminTenantStatusLoopback,
  setPlatformAdminTenantQuotaLoopback,
  updatePlatformAdminSchedulerConfigLoopback,
  syncPlatformAdminTenantSeatsLoopback,
  onboardPlatformAdminTenantLoopback,
  listPlatformAdminTenantBossesLoopback,
  createPlatformAdminTenantBossLoopback
] as const

const invalidMonthlyQuotas = [undefined, 9_999, 1_000_000_000_001, -1, 10_000.5, '10000', true, NaN, Infinity]

it('rejects an invalid tenant ID or monthly quota before fetching', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const options = { ...baseOptions, fetchImpl, tenantId }
  await expect(setPlatformAdminTenantQuotaLoopback({
    ...options, tenantId: `${tenantId}\n`, monthlyQuota: 9_999
  })).rejects.toMatchObject({ code: 'invalid_tenant_id' })
  for (const monthlyQuota of invalidMonthlyQuotas) {
    await expect(setPlatformAdminTenantQuotaLoopback({
      ...options, monthlyQuota: monthlyQuota as number
    })).rejects.toMatchObject({
      code: 'invalid_monthly_quota', message: '月额度必须为不限量，或 10000 至 1000000000000 之间的整数。'
    })
  }
  expect(fetchImpl).not.toHaveBeenCalled()
})

const employee = { ...admin, isSuperAdmin: false, role: 'employee' }
const customerBoss = { ...employee, isBoss: true, role: 'boss' }
const readonly = { ...employee, role: ' Ops_ReadOnly ' }
const misflagged = { ...admin, roleCodes: ['Ops_ReadOnly'] }

it('rechecks permissions for direct bridge callers before fetching', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const input = {
    ...baseOptions, fetchImpl, tenantId, enabled: true, config: {}, monthlyQuota: 25_000,
    input: { ...onboardInput, ...createBossInput }
  }
  for (const actor of [employee, customerBoss]) {
    for (const call of bridgeCalls) {
      await expect(call({ ...input, actor })).rejects.toMatchObject({ code: 'platform_admin_forbidden' })
    }
  }
  for (const actor of [readonly, misflagged]) {
    for (const call of bridgeCalls.slice(2)) {
      await expect(call({ ...input, actor })).rejects.toMatchObject({ code: 'platform_admin_superadmin_required' })
    }
  }
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('enforces the role matrix and active-account check at the RPC boundary', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orca-platform-admin-'))
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  try {
    const controller = new FengshenMultiUserController(
      { ...readMultiUserRuntimeConfig(), tenantRoot: root, globalSlotsDir: join(root, 'slots'),
        authGateUrl: baseOptions.authGateUrl, internalHmacSecret: secret },
      { statusFetcher: null, platformAdminFetch: fetchImpl }
    )
    type ActiveResult = Awaited<ReturnType<typeof controller.revalidator.ensureActive>>
    const revalidate = vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({ active: true } as ActiveResult)
    const call = (actor: FengshenUserContext, [method, params]: readonly [string, Record<string, unknown>]) =>
      controller.handleBuiltinRpc(
        { id: 'request', method: `fengshen.platformAdmin.${method}`, params },
        { userContext: actor, deviceId: 'device', boundAt: 0, lastSeenAt: 0 }
      )

    for (const actor of [employee, customerBoss]) {
      for (const rpc of rpcCases) {
        expect(await call(actor, rpc)).toMatchObject({ handled: true, ok: false, code: 'platform_admin_forbidden' })
      }
    }
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(revalidate).not.toHaveBeenCalled()

    for (const actor of [readonly, misflagged]) {
      fetchImpl.mockClear()
      revalidate.mockClear()
      for (const rpc of rpcCases.slice(2)) {
        expect(await call(actor, rpc)).toMatchObject({ handled: true, ok: false, code: 'platform_admin_superadmin_required' })
      }
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(revalidate).not.toHaveBeenCalled()
      for (const rpc of rpcCases.slice(0, 2)) {
        expect(await call(actor, rpc)).toMatchObject({ handled: true, ok: true })
      }
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect(revalidate).toHaveBeenCalledTimes(2)
    }

    fetchImpl.mockClear()
    revalidate.mockClear()
    for (const rpc of rpcCases) {
      if (rpc === onboardRpc) {
        fetchImpl.mockResolvedValueOnce(jsonResponse(onboardResponse))
      } else if (rpc === listBossesRpc) {
        fetchImpl.mockResolvedValueOnce(jsonResponse(bossesListResponse))
      } else if (rpc === createBossRpc) {
        fetchImpl.mockResolvedValueOnce(jsonResponse(createBossResponse))
      }
      const response = await call(admin, rpc)
      if (rpc === onboardRpc) {
        expect(response.handled && response.ok).toBe(true)
        if (response.handled && response.ok) {
          expectOnboardProjection(response.result)
        }
      } else if (rpc === listBossesRpc) {
        expect(response).toEqual({ handled: true, ok: true, result: { ok: true, tenantId, bosses: [bossProjection] } })
      } else if (rpc === createBossRpc) {
        expect(response).toEqual({ handled: true, ok: true, result: createBossExpected })
      } else {
        expect(response).toMatchObject({ handled: true, ok: true })
      }
      if (rpc === quotaRpc) {
        expect(response).toEqual({ handled: true, ok: true, result: { ok: true, ...quotaRpc[1] } })
      }
    }
    expect(fetchImpl).toHaveBeenCalledTimes(rpcCases.length)
    expect(revalidate).toHaveBeenCalledTimes(rpcCases.length)

    fetchImpl.mockClear()
    for (const monthlyQuota of invalidMonthlyQuotas) {
      expect(await call(admin, ['setTenantQuota', { tenantId, monthlyQuota }])).toMatchObject({
        handled: true, ok: false, code: 'invalid_monthly_quota'
      })
    }
    expect(fetchImpl).not.toHaveBeenCalled()

    for (const [status, code, message] of [
      [400, 'invalid_monthly_quota', '月额度设置不合法，请重新输入。'],
      [404, 'tenant_not_found', '未找到对应客户。']
    ] as const) {
      fetchImpl.mockResolvedValueOnce(jsonResponse({ detail: { code, message: databaseUrl, ...leaked } }, { status }))
      expect(await call(admin, quotaRpc)).toEqual({ handled: true, ok: false, code, message })
    }

    fetchImpl.mockResolvedValueOnce(jsonResponse({ detail: { code: 'duplicate_slug', tempPassword, ...leaked } }, { status: 409 }))
    const onboardError = await call(admin, onboardRpc)
    expect(JSON.stringify(onboardError) === JSON.stringify({
      handled: true, ok: false, code: 'duplicate_slug', message: '该专属短码已被占用，请更换后重试。'
    })).toBe(true)

    fetchImpl.mockResolvedValueOnce(jsonResponse({ retry_after_seconds: 19, ...leaked }, { status: 429 }))
    expect(await call(admin, rpcCases[1])).toMatchObject({
      handled: true, ok: false, code: 'platform_admin_rate_limited', retryAfterSeconds: 19
    })

    fetchImpl.mockClear()
    revalidate.mockResolvedValue({ active: false, reason: 'disabled' } as ActiveResult)
    for (const rpc of rpcCases) {
      expect(await call(admin, rpc)).toMatchObject({ handled: true, ok: false, code: 'unauthorized' })
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('registers only the supported platform admin RPCs as custom methods', () => {
  for (const [method] of rpcCases) {
    expect(lookupManagedRpcPolicy(`fengshen.platformAdmin.${method}`)).toEqual({ kind: 'fengshen_custom' })
  }
  expect(lookupManagedRpcPolicy('fengshen.platformAdmin.other')).toBeNull()
})

it('rejects invalid onboarding inputs without making an upstream request', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const invalidInputs = [
    [{ companyName: '企业密码' }, 'invalid_company_name'],
    [{ companyName: '企业\u0000名称' }, 'invalid_company_name'],
    [{ companyName: '企业\u2028名称' }, 'invalid_company_name'],
    [{ companyName: '企业\u2019名称' }, 'invalid_company_name'],
    [{ companyName: ' A ' }, 'invalid_company_name'],
    [{ slug: 'root' }, 'invalid_slug'],
    [{ slug: 'agent_poc' }, 'invalid_slug'],
    [{ slug: 'customer_u12' }, 'invalid_slug'],
    [{ slug: 'customer_u12_other' }, 'invalid_slug'],
    [{ slug: 'bad-code' }, 'invalid_slug'],
    [{ slug: '1abc' }, 'invalid_slug'],
    [{ slug: 123 }, 'invalid_slug'],
    [{ bossUsername: 'ab' }, 'invalid_boss_username'],
    [{ bossUsername: '_boss' }, 'invalid_boss_username'],
    [{ bossUsername: 'boss..name' }, 'invalid_boss_username'],
    [{ bossUsername: '老板账号' }, 'invalid_boss_username'],
    [{ monthlyQuota: 9_999 }, 'invalid_monthly_quota'],
    [{ monthlyQuota: true }, 'invalid_monthly_quota'],
    [{ monthlyQuota: '10000' }, 'invalid_monthly_quota'],
    [{ monthlyQuota: 10_000.5 }, 'invalid_monthly_quota'],
    [{ monthlyQuota: 1_000_000_000_001 }, 'invalid_monthly_quota'],
    [{ agencyId: ' 12x ' }, 'invalid_agency_id'],
    [{ agencyId: 123 }, 'invalid_agency_id']
  ] as const
  for (const [override, code] of invalidInputs) {
    const input = { ...onboardInput, ...override } as PlatformAdminOnboardTenantInput
    await expect(onboardPlatformAdminTenantLoopback({ ...baseOptions, fetchImpl, input }))
      .rejects.toMatchObject({ code })
  }
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('accepts an 11-digit phone number as the boss username and echoes it back', async () => {
  const bossUsername = '13142841002'
  const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse({ ...onboardResponse, boss_username: bossUsername }))
  expectOnboardProjection(await onboardPlatformAdminTenantLoopback({
    ...baseOptions, fetchImpl, input: { ...onboardInput, bossUsername }
  }), { bossUsername })
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).boss_username).toBe(bossUsername)
})

it('sends an empty slug when omitted or blank and returns the backend-generated slug', async () => {
  for (const slug of [undefined, null, '', '   ']) {
    const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse({ ...onboardResponse, slug: undefined, tenant_slug: 'c_ab12cd34' }))
    expectOnboardProjection(await onboardPlatformAdminTenantLoopback({
      ...baseOptions, fetchImpl, input: { ...onboardInput, slug }
    }), { slug: 'c_ab12cd34' })
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).slug).toBe('')
  }
})

it('trims and lowercases manual slugs, including tenantSlug aliases', async () => {
  for (const override of [
    { slug: '  Demo_Co_01  ' },
    { slug: undefined, tenantSlug: ' Demo_Co_01 ' },
    { slug: undefined, tenant_slug: 'DEMO_CO_01' }
  ]) {
    const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse({ ...onboardResponse, slug: 'demo_co_01' }))
    expectOnboardProjection(await onboardPlatformAdminTenantLoopback({
      ...baseOptions, fetchImpl, input: { ...onboardInput, ...override }
    }), { slug: 'demo_co_01' })
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).slug).toBe('demo_co_01')
  }
})

it('rejects illegal or reserved backend slugs when auto-generating', async () => {
  for (const slug of ['root', 'customer_u12', 'Bad_Slug', 'ab', '']) {
    const fetchImpl = vi.fn(async () => jsonResponse({ ...onboardResponse, slug }))
    const error = await onboardPlatformAdminTenantLoopback({
      ...baseOptions, fetchImpl, input: { ...onboardInput, slug: '' }
    }).catch((cause: unknown) => cause)
    expect(error instanceof PlatformAdminBridgeError && error.code === 'platform_admin_unavailable').toBe(true)
  }
})

it('normalizes omitted quota and blank agency and uses the longer onboarding timeout', async () => {
  const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse({
    ok: true,
    tenantId,
    companyName: onboardInput.companyName,
    slug: onboardInput.slug,
    bossUsername: onboardInput.bossUsername,
    tempPassword,
    monthlyQuota: null,
    browserReady: false,
    schedulerAdded: true
  }))
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  try {
    expectOnboardProjection(await onboardPlatformAdminTenantLoopback({
      ...baseOptions, fetchImpl, input: { ...onboardInput, monthlyQuota: undefined, agencyId: ' \t ' }
    }), { monthlyQuota: null, browserReady: false, schedulerAdded: true })
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
      actor: wireAdmin,
      company_name: onboardInput.companyName,
      slug: onboardInput.slug,
      boss_username: onboardInput.bossUsername,
      boss_name: '',
      monthly_quota: null,
      agency_id: null
    })
    expect(timeout).toHaveBeenLastCalledWith(95_000)
    await fetchPlatformAdminOverviewLoopback({ ...baseOptions, fetchImpl })
    expect(timeout).toHaveBeenLastCalledWith(10_000)
  } finally {
    timeout.mockRestore()
  }
})

it('rejects incomplete, mismatched, or unsafe onboarding responses', async () => {
  for (const override of [
    { ok: undefined }, { tenant_id: 'not-a-uuid' }, { slug: 'another_customer' },
    { company_name: '另一家企业' }, { boss_username: 'Other.Boss' },
    { monthly_quota: undefined }, { monthly_quota: '25000' }, { monthly_quota: 30_000 },
    { browser_ready: 'true' }, { scheduler_added: undefined },
    { temp_password: undefined }, { temp_password: 'short' }, { temp_password: 'x'.repeat(129) },
    { temp_password: `${tempPassword}\n` }, { temp_password: `${tempPassword}${secret}` }
  ]) {
    const fetchImpl = vi.fn(async () => jsonResponse({ ...onboardResponse, ...override }))
    const result = await onboardPlatformAdminTenantLoopback({ ...baseOptions, fetchImpl, input: onboardInput })
      .catch((error: unknown) => error)
    expect(result instanceof PlatformAdminBridgeError && result.code === 'platform_admin_unavailable').toBe(true)
  }
})

it.each([
  [409, 'duplicate_slug', '该专属短码已被占用，请更换后重试。'],
  [409, 'duplicate_username', '该老板登录账号已存在，请更换后重试。'],
  [409, 'duplicate_company_name', '该客户名称已存在，请更换后重试。'],
  [503, 'no_free_ports', '服务器可用端口已满，暂无法开通新客户。'],
  [503, 'onboard_unavailable', '开户服务暂不可用，请稍后再试。'],
  [500, 'orca_runtime_failed', '新客户空间开通失败，已自动回滚未生效配置，请稍后重试。'],
  [500, 'rollback_incomplete', '开户未完成且清理异常，请联系技术支持核查。'],
  [400, 'invalid_onboard_input', '开户参数不正确，请检查后重试。'],
  [400, 'invalid_company_name', '客户名称格式不正确，请输入 2 至 60 个常规字符。']
] satisfies [number, string, string][])('sanitizes onboarding errors for HTTP %i %s', async (status, code, message) => {
  const upstreamStack = 'Traceback: private onboarding diagnostic'
  const fetchImpl = vi.fn(async () => jsonResponse({
    detail: { code, message: tempPassword, tempPassword, stack: upstreamStack, ...leaked }
  }, { status }))
  const error = await onboardPlatformAdminTenantLoopback({ ...baseOptions, fetchImpl, input: onboardInput })
    .catch((cause: unknown) => cause)
  expect(error instanceof PlatformAdminBridgeError && error.code === code && error.message === message).toBe(true)
  if (error instanceof PlatformAdminBridgeError) {
    const diagnostics = `${error.message}\n${error.stack}\n${JSON.stringify(error)}`
    expect([tempPassword, secret, upstreamStack, databaseUrl].some((value) => diagnostics.includes(value))).toBe(false)
    expect('cause' in error).toBe(false)
  }
})

it('rejects invalid endpoints, missing secrets, UUIDs and configuration before fetching', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const options = { ...baseOptions, fetchImpl }
  for (const authGateUrl of [
    gatewayUrl, 'http://localhost:12', 'http://127.0.0.1:80/?x=1', 'http://127.0.0.1:65536',
    'http://127.0.0.1:12\n', 'http://127.0.0.1:12@localhost'
  ]) {
    await expect(fetchPlatformAdminOverviewLoopback({ ...options, authGateUrl })).rejects.toMatchObject({
      code: 'invalid_platform_admin_endpoint'
    })
  }
  await expect(fetchPlatformAdminOverviewLoopback({ ...options, hmacSecret: ' ' })).rejects.toMatchObject({
    code: 'platform_admin_unavailable'
  })
  const invalidId = `${tenantId}\n`
  for (const call of [triggerPlatformAdminCollectionLoopback, setPlatformAdminTenantStatusLoopback, syncPlatformAdminTenantSeatsLoopback, listPlatformAdminTenantBossesLoopback]) {
    await expect(call({ ...options, tenantId: invalidId, enabled: true })).rejects.toMatchObject({ code: 'invalid_tenant_id' })
  }
  await expect(createPlatformAdminTenantBossLoopback({
    ...options, input: { ...createBossInput, tenantId: invalidId }
  })).rejects.toMatchObject({ code: 'invalid_tenant_id' })
  await expect(setPlatformAdminTenantStatusLoopback({ ...options, tenantId, enabled: 'true' as unknown as boolean }))
    .rejects.toMatchObject({ code: 'invalid_enabled' })
  for (const config of [{ ORCA_API_KEY: gatewayKey }, JSON.parse('{"__proto__":true}')]) {
    await expect(updatePlatformAdminSchedulerConfigLoopback({ ...options, config })).rejects.toMatchObject({
      code: 'forbidden_config_key'
    })
  }
  const invalidConfigs = [
    {},
    { schedulerTenantIds: [`${tenantId}\nORCA_BROWSER_POOL_ENABLED=true`] },
    { ORCA_SCHEDULER_TENANT_IDS: `${tenantId},not-a-uuid` },
    { browserPoolEnabled: 'true\nORCA_API_KEY=secret' },
    { browserPoolMaxActive: true },
    { browserPoolMaxActive: 2.5 },
    { ORCA_BROWSER_POOL_MAX_ACTIVE: '4\r\n' },
    { browserPoolEnabled: true, ORCA_BROWSER_POOL_ENABLED: false }
  ]
  for (const config of invalidConfigs) {
    await expect(updatePlatformAdminSchedulerConfigLoopback({ ...options, config: config as PlatformAdminSchedulerUpdateInput }))
      .rejects.toMatchObject({ code: 'invalid_config_value' })
  }
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('returns the self-lockout warning and retry hint without upstream diagnostics', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const options = { ...baseOptions, fetchImpl, tenantId }
  fetchImpl.mockResolvedValueOnce(jsonResponse({ detail: { code: 'cannot_disable_own_tenant', ...leaked } }, { status: 409 }))
  await expect(setPlatformAdminTenantStatusLoopback({ ...options, enabled: false })).rejects.toMatchObject({
    code: 'cannot_disable_own_tenant',
    message: '禁止停用当前登录的超管所属企业，以防管理锁死。'
  })
  fetchImpl.mockResolvedValueOnce(jsonResponse({ ...leaked }, { status: 429, headers: { 'Retry-After': '17' } }))
  await expect(triggerPlatformAdminCollectionLoopback(options)).rejects.toMatchObject({
    code: 'platform_admin_rate_limited', retryAfterSeconds: 17, message: '操作太频繁，请稍后再试。'
  })
  fetchImpl.mockResolvedValueOnce(jsonResponse({ code: secret, message: databaseUrl }, { status: 500 }))
  await expect(triggerPlatformAdminCollectionLoopback(options)).rejects.toMatchObject({
    code: 'platform_admin_unavailable', message: '平台运维服务暂不可用，请稍后再试。'
  })
})

it('lists tenant bosses with strict projection, alias support and secret redaction', async () => {
  const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse({
    ok: true,
    bosses: [
      {
        userId: 7, username: '13800000001', displayName: '张老板', isActive: true,
        createdAt: '2026-12-28T08:00:00Z', lastLoginAt: '2026-12-29T09:30:00Z',
        mustChangePassword: false, ...leaked
      },
      {
        user_id: 8, username: 'Old.Boss', display_name: '', is_active: false,
        created_at: null, last_login_at: 'not-a-time', must_change_password: true
      },
      { user_id: 0, username: 'bad.zero', display_name: '', is_active: true, must_change_password: false },
      { user_id: 9, username: `leak${secret}`, display_name: '', is_active: true, must_change_password: false },
      { user_id: 10, username: 'ok.ten', display_name: '姓名', is_active: 'true', must_change_password: false },
      { user_id: 11, username: 'ok.eleven', display_name: `姓名${secret}`, is_active: true, must_change_password: false },
      'not-an-object'
    ],
    ...leaked
  }))
  const result = await listPlatformAdminTenantBossesLoopback({
    ...baseOptions, fetchImpl, tenantId: tenantId.toUpperCase()
  })
  expect(result).toEqual({
    ok: true,
    tenantId,
    bosses: [
      {
        userId: 7, username: '13800000001', displayName: '张老板', isActive: true,
        createdAt: '2026-12-28T08:00:00Z', lastLoginAt: '2026-12-29T09:30:00Z', mustChangePassword: false
      },
      {
        userId: 8, username: 'Old.Boss', displayName: '', isActive: false,
        createdAt: null, lastLoginAt: null, mustChangePassword: true
      }
    ]
  })
  const [url, init] = fetchImpl.mock.calls[0]
  expect(String(url)).toContain(`${tenantPath}/bosses?`)
  const query = new URL(String(url)).searchParams
  expect(query.get('is_superadmin')).toBe('true')
  expect(query.get('ops_readonly')).toBe('false')
  expect(query.get('tenant_id')).toBe(actorTenantId)
  expect(init?.method).toBe('GET')
  for (const value of Object.values(leaked)) {
    expect(JSON.stringify(result)).not.toContain(value)
  }
})

it('creates a tenant boss with an 11-digit phone username and auto-generated password', async () => {
  const username = '13142841002'
  const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) =>
    jsonResponse({ ...createBossResponse, user_id: 88, username, display_name: '' })
  )
  expect(await createPlatformAdminTenantBossLoopback({
    ...baseOptions, fetchImpl, input: { tenantId: tenantId.toUpperCase(), username }
  })).toEqual({ ...createBossExpected, userId: 88, username, displayName: '' })
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    actor: wireAdmin, username, display_name: '', password: ''
  })
})

it('sends a blank password for omitted or whitespace input and passes explicit passwords through', async () => {
  for (const password of [undefined, null, '', ' \t ']) {
    const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) => jsonResponse(createBossResponse))
    await createPlatformAdminTenantBossLoopback({
      ...baseOptions, fetchImpl, input: { ...createBossInput, password }
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).password).toBe('')
  }
  const explicit = 'Abcdef123456'
  const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], _init?: RequestInit) =>
    jsonResponse({ ...createBossResponse, temp_password: explicit, password_generated: false })
  )
  const result = await createPlatformAdminTenantBossLoopback({
    ...baseOptions, fetchImpl, input: { ...createBossInput, password: explicit }
  })
  expect(result.tempPassword).toBe(explicit)
  expect(result.passwordGenerated).toBe(false)
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    actor: wireAdmin,
    username: createBossInput.username,
    display_name: createBossInput.displayName,
    password: explicit
  })
})

it('rejects invalid boss usernames, names and passwords before fetching', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  const invalidCases: { override: Record<string, unknown>; code: string }[] = [
    { override: { username: 'ab' }, code: 'invalid_boss_username' },
    { override: { username: '_boss' }, code: 'invalid_boss_username' },
    { override: { username: 'boss..name' }, code: 'invalid_boss_username' },
    { override: { username: '老板账号' }, code: 'invalid_boss_username' },
    { override: { username: 'x'.repeat(41) }, code: 'invalid_boss_username' },
    { override: { username: 123 }, code: 'invalid_boss_username' },
    { override: { displayName: '张“宁”' }, code: 'invalid_onboard_input' },
    { override: { displayName: '𠮷'.repeat(31) }, code: 'invalid_onboard_input' },
    { override: { displayName: 123 }, code: 'invalid_onboard_input' },
    { override: { password: '12345' }, code: 'invalid_password' },
    { override: { password: 'x'.repeat(129) }, code: 'invalid_password' },
    { override: { password: 'abcdef\n123' }, code: 'invalid_password' },
    { override: { password: 'abcdef\u2028gh' }, code: 'invalid_password' },
    { override: { password: 123456 }, code: 'invalid_password' }
  ]
  for (const { override, code } of invalidCases) {
    const input: PlatformAdminCreateTenantBossInput = Object.assign({}, createBossInput, override)
    await expect(createPlatformAdminTenantBossLoopback({ ...baseOptions, fetchImpl, input }))
      .rejects.toMatchObject({ code })
  }
  expect(fetchImpl).not.toHaveBeenCalled()
})

it.each([
  [409, 'duplicate_username', '该老板登录账号已存在，请更换后重试。'],
  [400, 'invalid_boss_username', '老板登录账号支持 11 位手机号，或 3 至 40 位字母数字开头的账号。'],
  [400, 'invalid_boss_name', '老板姓名格式不正确，请填写 1 至 30 个常规字符。'],
  [400, 'invalid_password', '初始密码长度须为 6～128 位，且不能包含换行或控制字符。'],
  [404, 'tenant_not_found', '未找到对应客户。'],
  [403, 'platform_admin_superadmin_required', '只有平台总管可以执行此操作。']
] satisfies [number, string, string][])('sanitizes boss creation errors for HTTP %i %s', async (status, code, message) => {
  const upstreamStack = 'Traceback: private boss diagnostic'
  const fetchImpl = vi.fn(async () => jsonResponse({
    detail: { code, message: bossTempPassword, tempPassword: bossTempPassword, stack: upstreamStack, ...leaked }
  }, { status }))
  const error = await createPlatformAdminTenantBossLoopback({ ...baseOptions, fetchImpl, input: createBossInput })
    .catch((cause: unknown) => cause)
  expect(error instanceof PlatformAdminBridgeError && error.code === code && error.message === message).toBe(true)
  if (error instanceof PlatformAdminBridgeError) {
    const diagnostics = `${error.message}\n${error.stack}\n${JSON.stringify(error)}`
    expect([bossTempPassword, secret, upstreamStack, databaseUrl].some((value) => diagnostics.includes(value))).toBe(false)
    expect('cause' in error).toBe(false)
  }
})

it('maps missing tenants and readonly callers for the boss list endpoint', async () => {
  const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }))
  fetchImpl.mockResolvedValueOnce(jsonResponse({ detail: { code: 'tenant_not_found', ...leaked } }, { status: 404 }))
  await expect(listPlatformAdminTenantBossesLoopback({ ...baseOptions, fetchImpl, tenantId }))
    .rejects.toMatchObject({ code: 'tenant_not_found', message: '未找到对应客户。' })
  fetchImpl.mockResolvedValueOnce(jsonResponse({ detail: { code: 'platform_admin_superadmin_required' } }, { status: 403 }))
  await expect(listPlatformAdminTenantBossesLoopback({ ...baseOptions, fetchImpl, tenantId }))
    .rejects.toMatchObject({ code: 'platform_admin_superadmin_required' })
})

it('rejects incomplete, mismatched, or unsafe boss creation responses', async () => {
  for (const override of [
    { ok: undefined }, { user_id: 0 }, { user_id: -1 }, { user_id: 1.5 }, { user_id: '77' },
    { username: 'Other.Boss' }, { display_name: '另一姓名' },
    { temp_password: undefined }, { temp_password: 'short' }, { temp_password: 'x'.repeat(129) },
    { temp_password: `${bossTempPassword}\n` }, { temp_password: `${bossTempPassword}${secret}` },
    { password_generated: undefined }, { is_active: 'true' }, { access_sync_pending: undefined }
  ]) {
    const fetchImpl = vi.fn(async () => jsonResponse(Object.assign({}, createBossResponse, override)))
    const result = await createPlatformAdminTenantBossLoopback({ ...baseOptions, fetchImpl, input: createBossInput })
      .catch((error: unknown) => error)
    expect(result instanceof PlatformAdminBridgeError && result.code === 'platform_admin_unavailable').toBe(true)
  }
})
