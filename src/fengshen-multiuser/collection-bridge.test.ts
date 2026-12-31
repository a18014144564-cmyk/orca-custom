import fs, { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CollectionBridgeError,
  buildCollectionAdvisorContext,
  canManageCollectionUser,
  diagnoseCollectionLoopback,
  fetchCollectionStatusLoopback,
  isCollectionTroubleshootingQuery,
  issueRemoteLoginTicketLoopback,
  performCollectionActionLoopback,
  recheckRemoteLoginLoopback,
  syncUserCollectionAdvisorContextFile,
  updateCollectionScheduleLoopback,
  type CollectionStatusPayload
} from './collection-bridge'
import { FengshenMultiUserController } from './hooks'
import * as internalHmac from './internal-hmac-server'
import { ensureUserDirectories } from './tenant-directory-router'
import {
  readMultiUserRuntimeConfig,
  type FengshenUserContext,
  type PersistedDeviceBinding
} from './types'

const actor: FengshenUserContext = {
  userId: 17,
  username: 'employee',
  tenantId: 'tenant-1',
  tenantSlug: 'tenant-a',
  isBoss: false,
  role: 'employee',
  roleCodes: ['employee'],
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: [],
  scopeHash: 'scope-1'
}
const authorizedActor = { user_id: 17, tenant_id: 'tenant-1', tenant_slug: 'tenant-a' }
const authGateUrl = 'http://127.0.0.1:8765'
const hmacSecret = 'collection-test-secret'
const options = { actor, authGateUrl, hmacSecret }
const remoteTicket = { ticket: 'fake_remote_login_Once123', wsPath: '/orca-auth/remote-viewer/ws' }
const remoteMethods = [
  {
    method: 'fengshen.collection.remoteLoginTicket',
    path: '/internal/collection/remote-login/ticket',
    call: issueRemoteLoginTicketLoopback,
    payload: { ok: true, ...remoteTicket }
  },
  {
    method: 'fengshen.collection.remoteLoginRecheck',
    path: '/internal/collection/remote-login/recheck',
    call: recheckRemoteLoginLoopback,
    payload: { ok: true, diagnosis: { code: 'normal', message: '采集已恢复。' } }
  }
]
const adminDenied = { code: 'admin_required', message: '只有企业管理员可以操作远程登录。' }
const status: CollectionStatusPayload = {
  overallStatus: 'paused_login_expired',
  mode: 'cloud',
  lastSuccessAt: null,
  canManage: false,
  diagnosis: {
    reason: 'WebSocket error /private/path',
    suggestion: 'HMAC secret',
    suggestedAction: 'relogin_required'
  },
  tasks: [
    {
      taskKey: 'attendance',
      name: '实时考勤',
      status: 'failed',
      lastSuccessAt: null,
      failureSummary: 'SQL error'
    }
  ]
}

const multiCityStatus = {
  ...status,
  overallStatus: 'normal',
  accounts: [
    {
      accountId: 'hangzhou-1',
      agencyName: '杭州代理商',
      status: 'normal',
      statusLabel: '运行正常',
      lastSuccessAt: '2026-05-03T01:00:00Z',
      enabledTaskCount: 2,
      succeededTaskCount: 2,
      attentionTaskCount: 0,
      tasks: [
        { task_key: 'roster', task_label: '人员名单', status: 'success', status_label: '已同步', last_success_at: '2026-05-03T01:00:00Z' },
        { taskKey: 'ka', taskLabel: 'KA门店达标', status: 'success', statusLabel: '已同步' },
        { taskKey: '../other', taskLabel: '需要过滤' }
      ]
    },
    {
      account_id: 'private_city-2',
      agency_name: 'Cookie：/private/path',
      status: 'needs_attention',
      status_label: '数据库堆栈',
      last_success_at: 'noVNC bad date',
      enabled_task_count: 1.5,
      succeeded_task_count: Number.MAX_SAFE_INTEGER + 1,
      attention_task_count: -1,
      tasks: [{ taskKey: 'realtime', taskLabel: 'HMAC令牌', status: 'failed', statusLabel: '接口报错' }]
    },
    { accountId: '../other', agencyName: '不能显示的城市' },
    { accountId: 'a'.repeat(33) },
    { accountId: 'no spaces' }
  ],
  tasks: [
    { taskKey: 'realtime', taskLabel: '实时经营', status: 'success', statusLabel: '已同步', enabled: true, scheduleMode: 'interval', intervalMinutes: 10 },
    { task_key: 'attendance', task_label: '考勤', status: 'pending', enabled: false, schedule_mode: 'times', interval_minutes: null, scheduled_times: ['18:00', '09:00', '09:00'] },
    { taskKey: 'schedule', taskLabel: 'SQL 排班', enabled: 'false', statusLabel: '数据库故障', scheduleMode: 'cron', intervalMinutes: 29, scheduledTimes: ['24:00'] }
  ]
}

const roots: string[] = []

function tenantRoot(): string {
  const path = mkdtempSync(join(tmpdir(), 'collection-bridge-'))
  roots.push(path)
  return path
}

function jsonResponse(body: unknown, statusCode = 200): Response {
  return new Response(JSON.stringify(body), { status: statusCode })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('collection loopback', () => {
  it.each([
    'http://localhost:8765',
    'http://127.0.0.2:8765',
    'http://2130706433:8765',
    'https://127.0.0.1:8765',
    'http://127.0.0.1:8765@external.invalid',
    'http://127.0.0.1:8765/other',
    'http://127.0.0.1:65536'
  ])('rejects non-loopback origins or invalid endpoints: %s', async (url) => {
    const fetchImpl = vi.fn<typeof fetch>()
    await expect(
      fetchCollectionStatusLoopback({ ...options, authGateUrl: url, fetchImpl })
    ).rejects.toMatchObject({
      code: 'invalid_collection_endpoint'
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('signs the status path with its query string and empty body without following redirects', async () => {
    const signer = vi.spyOn(internalHmac, 'signHmacHeaders')
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(status))
    const result = await fetchCollectionStatusLoopback({ ...options, fetchImpl })
    const [url, request] = fetchImpl.mock.calls[0]!
    const statusPath =
      '/internal/collection/status?tenant_id=tenant-1&tenant_slug=tenant-a&user_id=17'
    expect(url).toBe(`${authGateUrl}${statusPath}`)
    expect(signer).toHaveBeenCalledWith(hmacSecret, 'GET', statusPath, Buffer.alloc(0))
    expect(request).toMatchObject({
      method: 'GET',
      headers: signer.mock.results[0]?.value,
      redirect: 'error'
    })
    expect(request?.body).toBeUndefined()
    expect(result.diagnosis.reason).toBeNull()
    expect(result.tasks[0]?.failureSummary).toBeNull()
    expect(result.accounts).toEqual([])
  })

  it('normalizes city and task status without returning unsafe account IDs or labels', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ data: multiCityStatus }))
    const result = await fetchCollectionStatusLoopback({ ...options, fetchImpl })
    expect(result.accounts).toEqual([
      {
        accountId: 'hangzhou-1', agencyName: '杭州代理商', status: 'normal', statusLabel: '运行正常',
        lastSuccessAt: '2026-05-03T09:00:00+08:00', enabledTaskCount: 2, succeededTaskCount: 2, attentionTaskCount: 0,
        tasks: [
          { taskKey: 'roster', taskLabel: '人员名单', status: 'success', statusLabel: '已同步', lastSuccessAt: '2026-05-03T09:00:00+08:00' },
          { taskKey: 'ka', taskLabel: '门店达标', status: 'success', statusLabel: '已同步', lastSuccessAt: null }
        ]
      },
      {
        accountId: 'private_city-2', agencyName: '', status: 'needs_attention', statusLabel: '',
        lastSuccessAt: null, enabledTaskCount: 0, succeededTaskCount: 0, attentionTaskCount: 0,
        tasks: [{ taskKey: 'realtime', taskLabel: '', status: 'failed', statusLabel: '', lastSuccessAt: null }]
      }
    ])
    expect(result.tasks).toMatchObject([
      { taskKey: 'realtime', name: '实时经营', enabled: true, statusLabel: '已同步', scheduleMode: 'interval', intervalMinutes: 10 },
      { taskKey: 'attendance', name: '考勤', enabled: false, scheduleMode: 'times', intervalMinutes: null, scheduledTimes: ['09:00', '18:00'] },
      { taskKey: 'schedule', name: '' }
    ])
    expect(Object.keys(result.tasks[2]!)).toEqual(['taskKey', 'name', 'status', 'lastSuccessAt', 'failureSummary'])
  })

  it('formats UTC, +08:00, and naive timestamps consistently as Asia/Shanghai +08:00 ISO strings', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        data: {
          overallStatus: 'normal',
          mode: 'cloud',
          lastSuccessAt: '2026-12-31T14:05:00.000Z',
          canManage: true,
          diagnosis: { reason: null, suggestion: null, suggestedAction: 'none' },
          tasks: [
            { taskKey: 'realtime', name: '实时运营', status: 'success', lastSuccessAt: '2026-12-31T16:30:00Z' },
            { taskKey: 'attendance', name: '实时考勤', status: 'success', lastSuccessAt: '2026-12-31T22:01:00+08:00' },
            { taskKey: 'schedule', name: '排班计划', status: 'success', lastSuccessAt: '2026-12-31 17:30:00' }
          ]
        }
      })
    )
    const result = await fetchCollectionStatusLoopback({ ...options, fetchImpl })
    expect(result.lastSuccessAt).toBe('2026-12-31T22:05:00+08:00')
    expect(result.tasks.map((task) => task.lastSuccessAt)).toEqual([
      '2027-01-01T00:30:00+08:00',
      '2026-12-31T22:01:00+08:00',
      '2026-12-31T17:30:00+08:00'
    ])
  })

  it('preserves legacy diagnosis fields and sanitizes optional city and task details', async () => {
    const diagnosis = { reason: '登录已过期。', suggestion: '请重新登录。', suggestedAction: 'relogin_required' }
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ diagnosis }))
      .mockResolvedValueOnce(jsonResponse({ ...multiCityStatus, diagnosis }))
    await expect(diagnoseCollectionLoopback({ ...options, fetchImpl })).resolves.toEqual(diagnosis)
    const detailed = await diagnoseCollectionLoopback({ ...options, fetchImpl })
    expect(detailed).toMatchObject(diagnosis)
    expect(detailed.accounts?.map((account) => account.accountId)).toEqual(['hangzhou-1', 'private_city-2'])
    expect(detailed.tasks?.[1]?.scheduledTimes).toEqual(['09:00', '18:00'])
    expect(JSON.stringify(detailed)).not.toMatch(/HMAC|Cookie|数据库|SQL|private\/path/)
  })

  it.each([
    ['reauth_required', 'cloud_managed', 'paused_login_expired', 'cloud'],
    ['enterprise_mismatch', 'computer_sync', 'paused_company_mismatch', 'local_extension']
  ])(
    'maps auth-gate status %s and mode %s',
    async (overallStatus, collectionMode, uiStatus, uiMode) => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          overallStatus,
          collectionMode,
          tasks: [{ taskKey: 'operations', taskLabel: '实时运营', status: overallStatus }]
        })
      )
      await expect(fetchCollectionStatusLoopback({ ...options, fetchImpl })).resolves.toMatchObject(
        {
          overallStatus: uiStatus,
          mode: uiMode,
          tasks: [{ taskKey: 'operations', name: '实时运营', status: 'paused' }]
        }
      )
    }
  )

  it('signs the exact action body with the bound employee identity', async () => {
    const signer = vi.spyOn(internalHmac, 'signHmacHeaders')
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }))
    await expect(
      performCollectionActionLoopback({
        ...options,
        input: {
          action: 'trigger',
          taskKey: 'attendance',
          tenant_id: 999,
          actor: { user_id: 999, role: 'owner' }
        },
        fetchImpl
      })
    ).resolves.toEqual({ ok: true })
    const [url, request] = fetchImpl.mock.calls[0]!
    expect(url).toBe(`${authGateUrl}/internal/collection/action`)
    expect(JSON.parse(String(request?.body))).toEqual({
      action: 'trigger',
      task_key: 'attendance',
      tenant_id: 'tenant-1',
      tenant_slug: 'tenant-a',
      actor: authorizedActor
    })
    expect(signer).toHaveBeenCalledWith(
      hmacSecret,
      'POST',
      '/internal/collection/action',
      Buffer.from(String(request?.body))
    )
    const signedHeaders = signer.mock.results[0]?.value
    expect(Object.keys(signedHeaders)).not.toHaveLength(0)
    expect(request).toMatchObject({
      method: 'POST',
      headers: { ...signedHeaders, 'Content-Type': 'application/json' }
    })
  })

  it.each(['accountId', 'account_id'])('targets one city with %s', async (field) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ data: {
        queued: true, account_id: 'city_1', account_ids: ['city_1', '../other'],
        task_keys: ['attendance', '../other'], message: '已安排补采。', debug: 'SQL error'
      } })
    )
    await expect(performCollectionActionLoopback({
      ...options, fetchImpl, input: { action: 'trigger', [field]: 'city_1' }
    })).resolves.toEqual({
      ok: true, queued: true, accountId: 'city_1', accountIds: ['city_1'],
      taskKeys: ['attendance'], message: '已安排补采。'
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      action: 'trigger', account_id: 'city_1', tenant_id: 'tenant-1', tenant_slug: 'tenant-a',
      actor: authorizedActor
    })
  })

  it.each([undefined, null, ''])('omits the city when the target is %s', async (accountId) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }))
    await performCollectionActionLoopback({ ...options, fetchImpl, input: { action: 'trigger', accountId } })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).not.toHaveProperty('account_id')
  })

  it.each(['../other', 'city one', 'a'.repeat(33), 'city\n', 7, false])(
    'rejects invalid city targets without contacting upstream: %j',
    async (accountId) => {
      const fetchImpl = vi.fn<typeof fetch>()
      for (const field of ['accountId', 'account_id']) {
        await expect(performCollectionActionLoopback({
          ...options, fetchImpl, input: { action: 'trigger', [field]: accountId }
        })).rejects.toMatchObject({ code: 'invalid_account_id', message: '指定的城市企业账号格式无效。' })
      }
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['cloud', 'cloud_managed'],
    ['cloud_managed', 'cloud_managed'],
    ['local_extension', 'computer_sync'],
    ['computer_sync', 'computer_sync']
  ])('sends switch_mode %s to auth-gate as %s', async (mode, upstreamMode) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }))
    await expect(
      performCollectionActionLoopback({
        ...options,
        input: { action: 'switch_mode', mode },
        fetchImpl
      })
    ).resolves.toEqual({ ok: true })
    const [url, request] = fetchImpl.mock.calls[0]!
    expect(url).toBe(`${authGateUrl}/internal/collection/action`)
    expect(JSON.parse(String(request?.body))).toMatchObject({
      action: 'switch_mode',
      mode: upstreamMode
    })
  })

  it.each([
    { action: 'remote_login' },
    { action: 'trigger', taskKey: '../other' },
    { action: 'switch_mode', mode: 'other' }
  ])('rejects unsupported actions or parameters: %j', async (input) => {
    const fetchImpl = vi.fn<typeof fetch>()
    await expect(
      performCollectionActionLoopback({ ...options, input, fetchImpl })
    ).rejects.toMatchObject({
      code: 'invalid_collection_action'
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([400, 409, 429])(
    'preserves business codes and replaces unsafe messages (%s)',
    async (statusCode) => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          jsonResponse({ code: 'cannot_trigger', message: 'Django SQL error' }, statusCode)
        )
      await expect(
        performCollectionActionLoopback({ ...options, input: { action: 'trigger' }, fetchImpl })
      ).rejects.toMatchObject({
        code: 'cannot_trigger',
        message: expect.not.stringMatching(/Django|SQL/)
      })
    }
  )
})

describe('collection schedule loopback', () => {
  it.each([
    { taskKey: 'realtime', intervalMinutes: 10 },
    { taskKey: 'attendance', intervalMinutes: 30 },
    { taskKey: 'schedule', intervalMinutes: 1440 }
  ])('updates $taskKey at $intervalMinutes minutes', async ({ taskKey, intervalMinutes }) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true,
      data: {
        task_key: taskKey, account_id: null,
        schedule: { schedule_mode: 'interval', interval_minutes: intervalMinutes }
      }
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey, intervalMinutes }
    })).resolves.toEqual({
      ok: true, action: 'update_schedule', taskKey, accountId: null,
      schedule: { scheduleMode: 'interval', intervalMinutes }
    })
    const [url, request] = fetchImpl.mock.calls[0]!
    expect(url).toBe(`${authGateUrl}/internal/collection/schedule`)
    expect(JSON.parse(String(request?.body))).toEqual({
      task_key: taskKey, interval_minutes: intervalMinutes, tenant_id: 'tenant-1',
      tenant_slug: 'tenant-a', actor: authorizedActor
    })
  })

  it('signs canonical fixed times and only the bound actor for a city schedule', async () => {
    const signer = vi.spyOn(internalHmac, 'signHmacHeaders')
    const scheduledTimes = ['00:00', '06:30', '09:00', '18:00', '23:59']
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      message: '采集时间已调整。',
      retry_after_seconds: 15,
      result: {
        accountId: 'city_1', taskLabel: 'KA门店达标',
        schedule: { enabled: true, scheduleMode: 'times', scheduledTimes }
      }
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl,
      input: {
        task_key: 'ka', accountId: 'city_1', scheduled_times: ['23:59', ...scheduledTimes],
        tenant_id: 'wrong', tenantSlug: 'wrong', user_id: 99, actor: { user_id: 99 },
        role: 'owner', isBoss: true, roleCodes: ['boss'], isSuperAdmin: true
      }
    })).resolves.toEqual({
      ok: true, action: 'update_schedule', taskKey: 'ka', taskLabel: '门店达标', accountId: 'city_1',
      message: '采集时间已调整。', retryAfterSeconds: 15,
      schedule: { scheduleMode: 'times', enabled: true, scheduledTimes }
    })
    const [url, request] = fetchImpl.mock.calls[0]!
    const path = '/internal/collection/schedule'
    expect(url).toBe(`${authGateUrl}${path}`)
    const body = String(request?.body)
    expect(JSON.parse(body)).toEqual({
      task_key: 'ka', account_id: 'city_1', scheduled_times: scheduledTimes, tenant_id: 'tenant-1',
      tenant_slug: 'tenant-a', actor: authorizedActor
    })
    expect(signer).toHaveBeenCalledWith(hmacSecret, 'POST', path, Buffer.from(body))
    expect(request).toMatchObject({
      method: 'POST', redirect: 'error',
      headers: { ...signer.mock.results[0]?.value, 'Content-Type': 'application/json' }
    })
  })

  it.each([undefined, null, ''])('updates only the switch with no target (%s)', async (account_id) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      schedule: { enabled: false, schedule_mode: null }, task_label: 'SQL 调试信息'
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey: 'roster', account_id, enabled: false, interval_minutes: null, scheduled_times: null }
    })).resolves.toEqual({
      ok: true, action: 'update_schedule', taskKey: 'roster', accountId: null,
      schedule: { enabled: false, scheduleMode: null }
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      task_key: 'roster', enabled: false, tenant_id: 'tenant-1', tenant_slug: 'tenant-a', actor: authorizedActor
    })
  })

  it('allows clearing fixed times while setting an interval', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }))
    await updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey: 't1', intervalMinutes: 30, scheduledTimes: [] }
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({
      task_key: 't1', interval_minutes: 30, scheduled_times: []
    })
  })

  it.each([
    { fields: { scheduleMode: 'times', enabled: true }, code: 'unknown_schedule_fields' },
    { fields: { task_key: 'operations', enabled: true }, code: 'invalid_task_key' },
    { fields: { task_key: null, enabled: false }, code: 'invalid_task_key' },
    { fields: { accountId: 'city one', enabled: true }, code: 'invalid_account_id' },
    { fields: { account_id: 12, enabled: true }, code: 'invalid_account_id' },
    { fields: { enabled: 'false' }, code: 'invalid_enabled' },
    { fields: { enabled: null }, code: 'invalid_enabled' },
    { fields: { task_key: 'realtime', interval_minutes: 9 }, code: 'invalid_interval_minutes' },
    { fields: { intervalMinutes: 29 }, code: 'invalid_interval_minutes' },
    { fields: { intervalMinutes: 1441 }, code: 'invalid_interval_minutes' },
    { fields: { intervalMinutes: 30.5 }, code: 'invalid_interval_minutes' },
    { fields: { intervalMinutes: '30' }, code: 'invalid_interval_minutes' },
    { fields: { scheduledTimes: ['9:00'] }, code: 'invalid_scheduled_times' },
    { fields: { scheduledTimes: ['24:00'] }, code: 'invalid_scheduled_times' },
    { fields: { scheduledTimes: ['09:60'] }, code: 'invalid_scheduled_times' },
    { fields: { scheduledTimes: ['09:00\n'] }, code: 'invalid_scheduled_times' },
    { fields: { scheduledTimes: '09:00' }, code: 'invalid_scheduled_times' },
    { fields: { scheduledTimes: Array(7).fill('09:00') }, code: 'invalid_scheduled_times' },
    { fields: { intervalMinutes: 30, scheduledTimes: ['09:00'] }, code: 'conflicting_schedule_mode' },
    { fields: {}, code: 'empty_schedule_update' },
    { fields: { intervalMinutes: null, scheduledTimes: null }, code: 'empty_schedule_update' }
  ])('rejects $code without contacting upstream: $fields', async ({ fields, code }) => {
    const fetchImpl = vi.fn<typeof fetch>()
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { task_key: 'attendance', ...fields }
    })).rejects.toMatchObject({ code, message: expect.stringMatching(/^[^a-zA-Z]+$/) })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    { statusCode: 400, code: 'invalid_collection_request', message: '这项采集操作无法执行，请检查选项后重试。' },
    { statusCode: 403, code: 'forbidden', message: '只有企业管理员可以执行这项采集操作。' },
    { statusCode: 409, code: 'collection_conflict', message: '当前状态不适合执行此操作，请刷新状态后重试。' },
    { statusCode: 503, code: 'collection_unavailable', message: '采集服务暂不可用，请稍后重试。' }
  ])('uses a friendly fallback for $statusCode when cloud details are unsafe', async ({ statusCode, code, message }) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ error: 'SQL /private' }, statusCode))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey: 'attendance', enabled: true }
    })).rejects.toMatchObject({ code, message })
  })

  it.each([
    { statusCode: 403, error: { code: 'admin_required', message: '只有企业管理员可以调整采集计划。' } },
    { statusCode: 409, error: { code: 'schedule_conflict', message: '正在采集，请稍后再调整。' } }
  ])('preserves safe business errors for $statusCode', async ({ statusCode, error }) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ error }, statusCode))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey: 'realtime', enabled: true }
    })).rejects.toMatchObject(error)
  })

  it('keeps 429 cooldown seconds without leaking the upstream message', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'schedule_cooldown', message: 'HMAC /private', retry_after_seconds: 42 } }, 429))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '17' } }))
    const input = { taskKey: 'attendance', enabled: true }
    await expect(updateCollectionScheduleLoopback({ ...options, fetchImpl, input })).rejects.toMatchObject({
      code: 'schedule_cooldown', message: '操作太频繁，请稍等片刻再试。', retryAfterSeconds: 42
    })
    await expect(updateCollectionScheduleLoopback({ ...options, fetchImpl, input })).rejects.toMatchObject({
      code: 'collection_rate_limited', retryAfterSeconds: 17
    })
  })
})

describe('low-frequency schedule tasks', () => {
  const intervalNotSupportedMessage =
    '商站点评价、人事与保险、骑手薪资、骑手超时、申诉与安全和罗盘与月度规则为每日整表同步，仅支持设置固定时间点，不支持按间隔轮采。'

  it.each(['evaluation', 'hr', 'salary', 'timeouts', 'risk', 'compass'])('allows %s to toggle the switch', async (taskKey) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true,
      data: { schedule: { enabled: false, schedule_mode: 'times', scheduled_times: ['06:00'] } }
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey, enabled: false }
    })).resolves.toEqual({
      ok: true, action: 'update_schedule', taskKey, accountId: null,
      schedule: { scheduleMode: 'times', enabled: false, scheduledTimes: ['06:00'] }
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      task_key: taskKey, enabled: false, tenant_id: 'tenant-1', tenant_slug: 'tenant-a',
      actor: authorizedActor
    })
  })

  it.each([
    ['evaluation', 'scheduledTimes'],
    ['evaluation', 'scheduled_times'],
    ['hr', 'scheduledTimes'],
    ['hr', 'scheduled_times'],
    ['salary', 'scheduledTimes'],
    ['salary', 'scheduled_times'],
    ['timeouts', 'scheduledTimes'],
    ['timeouts', 'scheduled_times'],
    ['risk', 'scheduledTimes'],
    ['risk', 'scheduled_times'],
    ['compass', 'scheduledTimes'],
    ['compass', 'scheduled_times']
  ])('allows %s to set non-empty fixed times via %s', async (taskKey, field) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true,
      data: { schedule: { schedule_mode: 'times', scheduled_times: ['06:00', '18:00'] } }
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey, [field]: ['18:00', '06:00'] }
    })).resolves.toMatchObject({
      ok: true, action: 'update_schedule', taskKey, accountId: null,
      schedule: { scheduleMode: 'times', scheduledTimes: ['06:00', '18:00'] }
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      task_key: taskKey, scheduled_times: ['06:00', '18:00'], tenant_id: 'tenant-1',
      tenant_slug: 'tenant-a', actor: authorizedActor
    })
  })

  it.each(['evaluation', 'hr', 'salary', 'timeouts', 'risk', 'compass'])('allows a single %s trigger', async (taskKey) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true, queued: true }))
    await expect(performCollectionActionLoopback({
      ...options, fetchImpl, input: { action: 'trigger', taskKey }
    })).resolves.toEqual({ ok: true, queued: true })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      action: 'trigger', task_key: taskKey, tenant_id: 'tenant-1', tenant_slug: 'tenant-a',
      actor: authorizedActor
    })
  })

  it.each(['evaluation', 'hr', 'salary', 'timeouts', 'risk', 'compass'])(
    'rejects intervals or empty fixed times for %s locally with a plain Chinese message',
    async (taskKey) => {
      const fetchImpl = vi.fn<typeof fetch>()
      for (const fields of [
        { intervalMinutes: 30 },
        { intervalMinutes: 1440 },
        { interval_minutes: 60 },
        { intervalMinutes: 29 },
        { interval_minutes: 0 },
        { intervalMinutes: 30.5 },
        { intervalMinutes: '30' },
        { interval_minutes: 1441 },
        { scheduledTimes: [] },
        { scheduled_times: [] },
        { enabled: true, intervalMinutes: 60 },
        { enabled: false, scheduledTimes: [] }
      ]) {
        const rejection = updateCollectionScheduleLoopback({
          ...options, fetchImpl, input: { taskKey, ...fields }
        })
        await expect(rejection).rejects.toBeInstanceOf(CollectionBridgeError)
        await expect(rejection).rejects.toMatchObject({
          code: 'interval_not_supported',
          message: intervalNotSupportedMessage
        })
        await expect(rejection).rejects.toMatchObject({
          message: expect.stringMatching(/^[^a-zA-Z]+$/)
        })
      }
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  )

  it('whitelists the risk task key with its Chinese label and blocks interval updates with a message mentioning it', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true,
      data: {
        task_label: '申诉与安全',
        schedule: { schedule_mode: 'times', scheduled_times: ['07:30'] }
      }
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey: 'risk', scheduledTimes: ['07:30'] }
    })).resolves.toEqual({
      ok: true, action: 'update_schedule', taskKey: 'risk', taskLabel: '申诉与安全', accountId: null,
      schedule: { scheduleMode: 'times', scheduledTimes: ['07:30'] }
    })
    const blocked = vi.fn<typeof fetch>()
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl: blocked, input: { taskKey: 'risk', intervalMinutes: 60 }
    })).rejects.toMatchObject({
      code: 'interval_not_supported',
      message: expect.stringContaining('申诉与安全')
    })
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl: blocked, input: { taskKey: 'risk', scheduledTimes: [] }
    })).rejects.toMatchObject({ code: 'interval_not_supported' })
    expect(blocked).not.toHaveBeenCalled()
  })

  it('whitelists the compass task key with its Chinese label and blocks interval updates with a message mentioning it', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true,
      data: {
        task_label: '罗盘与月度规则',
        schedule: { schedule_mode: 'times', scheduled_times: ['07:30'] }
      }
    }))
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl, input: { taskKey: 'compass', scheduledTimes: ['07:30'] }
    })).resolves.toEqual({
      ok: true, action: 'update_schedule', taskKey: 'compass', taskLabel: '罗盘与月度规则', accountId: null,
      schedule: { scheduleMode: 'times', scheduledTimes: ['07:30'] }
    })
    const blocked = vi.fn<typeof fetch>()
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl: blocked, input: { taskKey: 'compass', intervalMinutes: 60 }
    })).rejects.toMatchObject({
      code: 'interval_not_supported',
      message: expect.stringContaining('罗盘与月度规则')
    })
    await expect(updateCollectionScheduleLoopback({
      ...options, fetchImpl: blocked, input: { taskKey: 'compass', scheduledTimes: [] }
    })).rejects.toMatchObject({ code: 'interval_not_supported' })
    expect(blocked).not.toHaveBeenCalled()
  })
})

describe('remote login loopback', () => {
  it.each(remoteMethods)(
    'validates the origin and signs the exact actor body for $method',
    async ({ path, call, payload }) => {
      const signer = vi.spyOn(internalHmac, 'signHmacHeaders')
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(payload))
      for (const url of ['https://127.0.0.1:8765', 'http://localhost:8765', 'http://127.0.0.1:0']) {
        await expect(call({ ...options, authGateUrl: url, fetchImpl })).rejects.toMatchObject({
          code: 'invalid_collection_endpoint'
        })
      }
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(signer).not.toHaveBeenCalled()
      await call({ ...options, fetchImpl })
      const body = JSON.stringify({
        tenant_id: 'tenant-1',
        tenant_slug: 'tenant-a',
        actor: authorizedActor
      })
      expect(signer).toHaveBeenCalledOnce()
      expect(signer).toHaveBeenCalledWith(hmacSecret, 'POST', path, Buffer.from(body))
      expect(fetchImpl).toHaveBeenCalledOnce()
      expect(fetchImpl).toHaveBeenCalledWith(
        `${authGateUrl}${path}`,
        expect.objectContaining({
          method: 'POST',
          body,
          headers: { ...signer.mock.results[0]?.value, 'Content-Type': 'application/json' },
          redirect: 'error'
        })
      )
    }
  )

  it.each(remoteMethods)('preserves safe 403 and 503 messages for $method', async ({ call }) => {
    const outage = { code: 'remote_unavailable', message: '远程登录暂时不可用。' }
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(adminDenied, 403))
      .mockResolvedValueOnce(jsonResponse({ error: outage }, 503))
      .mockResolvedValueOnce(jsonResponse({ code: outage.code, message: '服务中断：4403' }, 503))
    const first = call({ ...options, fetchImpl })
    await expect(first).rejects.toBeInstanceOf(CollectionBridgeError)
    await expect(first).rejects.toMatchObject(adminDenied)
    await expect(call({ ...options, fetchImpl })).rejects.toMatchObject(outage)
    await expect(call({ ...options, fetchImpl })).rejects.toMatchObject({
      code: outage.code,
      message: '远程登录服务暂不可用，请稍后重试。'
    })
  })

  it.each([
    'wss://external.invalid/orca-auth/remote-viewer/ws',
    '//external.invalid/orca-auth/remote-viewer/ws',
    '/orca-auth/../orca-auth/remote-viewer/ws',
    '/orca-auth/remote-viewer/ws?x=1'
  ])('rejects any other viewer path: %s', async (wsPath) => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ ...remoteTicket, wsPath }))
    await expect(issueRemoteLoginTicketLoopback({ ...options, fetchImpl })).rejects.toBeInstanceOf(
      CollectionBridgeError
    )
  })

  it.each([
    { ticket: '' },
    { ticket: 'too-short' },
    { ticket: `${remoteTicket.ticket}\n` },
    { ticket: 'a'.repeat(257) },
    { expiresInSeconds: 0 },
    { expiresInSeconds: -1 },
    { expiresInSeconds: 1.5 },
    { expiresInSeconds: '60' },
    { expiresInSeconds: null }
  ])('rejects invalid ticket fields: %j', async (fields) => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ ...remoteTicket, ...fields }))
    await expect(issueRemoteLoginTicketLoopback({ ...options, fetchImpl })).rejects.toMatchObject({
      code: 'collection_unavailable'
    })
  })

  it.each([
    ['normal', false, 'recovered'],
    ['collecting', true, 'recovered'],
    ['waiting', false, 'rechecking'],
    ['login_expired', true, 'rechecking'],
    ['company_mismatch', false, 'needs_attention']
  ])('classifies %s with recheckTriggered=%s as %s', async (code, recheckTriggered, outcome) => {
    const message = '请查看最新采集状态。'
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ok: true,
        diagnosis: { code, message },
        recheckTriggered,
        readOnlyGrace: true
      })
    )
    await expect(recheckRemoteLoginLoopback({ ...options, fetchImpl })).resolves.toEqual({
      outcome,
      message,
      recheckTriggered,
      readOnlyGrace: true,
      diagnosis: { code, reason: message, suggestion: null, suggestedAction: 'none' }
    })
  })

  it.each(['WebSocket', 'noVNC', 'RFB', '4403', '4409', 'ticket', 'HMAC'])(
    'filters %s out of every recheck message',
    async (term) => {
      const dirty = `登录画面异常：${term}`
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          ok: true,
          message: dirty,
          diagnosis: { code: 'login_expired', message: dirty, reason: dirty, suggestion: dirty }
        })
      )
      await expect(recheckRemoteLoginLoopback({ ...options, fetchImpl })).resolves.toMatchObject({
        outcome: 'needs_attention',
        message: '采集尚未恢复，请查看下方的处理建议。',
        diagnosis: { reason: null, suggestion: null }
      })
    }
  )
})

describe('managed collection endpoints', () => {
  const readMethods = ['status', 'diagnose', 'advisorContext'].map(
    (name) => `fengshen.collection.${name}`
  )
  const managementRequests = [
    { method: 'fengshen.collection.action', route: 'action', params: { action: 'trigger', accountId: 'city_1' }, body: { action: 'trigger', account_id: 'city_1' } },
    { method: 'fengshen.collection.schedule', route: 'schedule', params: { taskKey: 'attendance', enabled: true }, body: { task_key: 'attendance', enabled: true } }
  ]
  const forgedIdentity = {
    actor: { user_id: 999 }, tenant_id: 'wrong', tenantSlug: 'wrong', userId: 999,
    role: 'owner', role_codes: ['boss'], isBoss: true, is_super_admin: true
  }

  function setUp(overrides: Partial<FengshenUserContext> = {}) {
    const root = tenantRoot()
    const controller = new FengshenMultiUserController(
      {
        ...readMultiUserRuntimeConfig(),
        enabled: true,
        tenantRoot: root,
        globalSlotsDir: join(root, 'slots'),
        authGateUrl,
        internalHmacSecret: hmacSecret
      },
      { statusFetcher: null }
    )
    const user = { ...actor, ...overrides }
    const binding = {
      deviceId: 'employee-device',
      userContext: user,
      seatDatabaseUrl: ''
    } as PersistedDeviceBinding
    vi.spyOn(controller.deviceStore, 'resolve').mockReturnValue(binding)
    return { controller, binding, user }
  }

  it('allows employees to read status, diagnosis and advisor context as themselves', async () => {
    const { controller, binding, user } = setUp()
    const ensureActive = vi
      .spyOn(controller.revalidator, 'ensureActive')
      .mockResolvedValue({ active: true, scopeChanged: false })
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(status))
      .mockResolvedValueOnce(
        jsonResponse({ diagnosis: { reason: '登录已过期。', suggestedAction: 'relogin_required' } })
      )
      .mockResolvedValueOnce(jsonResponse(status))
    vi.stubGlobal('fetch', fetchImpl)
    for (const method of readMethods) {
      const params = forgedIdentity
      expect(controller.guardRpcRequest({ deviceId: binding.deviceId, method, params })).toEqual({ ok: true, binding })
      await expect(controller.handleBuiltinRpc({ id: method, method, params }, binding)).resolves.toMatchObject({ handled: true, ok: true })
      expect(ensureActive).toHaveBeenLastCalledWith(user)
    }
    expect(ensureActive).toHaveBeenCalledTimes(3)
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/internal/collection/status', '/internal/collection/diagnose', '/internal/collection/status'
    ])
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toEqual({
      tenant_id: 'tenant-1', tenant_slug: 'tenant-a', actor: authorizedActor
    })
    for (const index of [0, 2]) {
      expect(Object.fromEntries(new URL(String(fetchImpl.mock.calls[index]?.[0])).searchParams)).toEqual({
        tenant_id: 'tenant-1', tenant_slug: 'tenant-a', user_id: '17'
      })
    }
    for (const method of ['fengshen.collection.remoteLogin', 'fengshen.collection.scheduleAnything']) {
      expect(controller.guardRpcRequest({ deviceId: binding.deviceId, method, params: {} })).toMatchObject({ ok: false })
    }
  })

  it.each(managementRequests)('whitelists $method but denies employees locally even with forged roles', async ({ method, params }) => {
    const { controller, binding, user } = setUp()
    const fetchImpl = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchImpl)
    const ensureActive = vi.spyOn(controller.revalidator, 'ensureActive')
      .mockResolvedValue({ active: true, scopeChanged: false })
    const input = { ...params, ...forgedIdentity }
    expect(controller.guardRpcRequest({ deviceId: binding.deviceId, method, params: input })).toEqual({ ok: true, binding })
    await expect(controller.handleBuiltinRpc({ id: method, method, params: input }, binding)).resolves.toEqual({
      handled: true, ok: false, code: 'collection_manage_forbidden',
      message: '仅企业老板、操盘手或具备采集管理权限的管理员可执行此操作。'
    })
    expect(canManageCollectionUser(user)).toBe(false)
    expect(ensureActive).toHaveBeenCalledOnce()
    expect(ensureActive).toHaveBeenCalledWith(user)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  const managers: { label: string; overrides: Partial<FengshenUserContext> }[] = [
    { label: 'boss flag', overrides: { isBoss: true } },
    { label: 'super admin flag', overrides: { isSuperAdmin: true } },
    { label: 'owner role', overrides: { role: 'owner' } },
    { label: 'admin role', overrides: { role: 'admin' } },
    { label: 'caopan role', overrides: { role: 'caopan' } },
    { label: 'boss role code', overrides: { roleCodes: ['employee', 'boss'] } },
    { label: 'caopan role code', overrides: { roleCodes: ['caopan'] } },
    { label: 'admin role code', overrides: { roleCodes: ['admin'] } }
  ]

  it.each(managers)('allows $label to manage via signed loopback without trusting request identities', async ({ overrides }) => {
    const { controller, binding, user } = setUp(overrides)
    const signer = vi.spyOn(internalHmac, 'signHmacHeaders')
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse({ ok: true }))
    vi.stubGlobal('fetch', fetchImpl)
    const ensureActive = vi.spyOn(controller.revalidator, 'ensureActive')
      .mockResolvedValue({ active: true, scopeChanged: false })
    expect(canManageCollectionUser(user)).toBe(true)
    for (const [index, { method, route, params, body }] of managementRequests.entries()) {
      await expect(controller.handleBuiltinRpc({ id: method, method, params: { ...params, ...forgedIdentity } }, binding)).resolves.toMatchObject({ handled: true, ok: true })
      expect(ensureActive).toHaveBeenNthCalledWith(index + 1, user)
      const path = `/internal/collection/${route}`
      const [url, request] = fetchImpl.mock.calls[index]!
      expect(url).toBe(`${authGateUrl}${path}`)
      expect(JSON.parse(String(request?.body))).toEqual({
        ...body, tenant_id: 'tenant-1', tenant_slug: 'tenant-a', actor: authorizedActor
      })
      expect(signer).toHaveBeenNthCalledWith(index + 1, hmacSecret, 'POST', path, Buffer.from(String(request?.body)))
      expect(request).toMatchObject({
        redirect: 'error', headers: { ...signer.mock.results[index]?.value, 'Content-Type': 'application/json' }
      })
    }
    expect(fetchImpl).toHaveBeenCalledTimes(managementRequests.length)
  })

  it.each(remoteMethods)(
    'checks the bound employee and forwards 403 for $method',
    async ({ method, path }) => {
      const { controller, binding, user } = setUp()
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(adminDenied, 403))
      const ensureActive = vi
        .spyOn(controller.revalidator, 'ensureActive')
        .mockImplementation(async () => {
          expect(fetchImpl).not.toHaveBeenCalled()
          return { active: true, scopeChanged: false }
        })
      vi.stubGlobal('fetch', fetchImpl)
      const params = { actor: { user_id: 999 }, tenant_id: 'wrong', isBoss: true }
      expect(controller.guardRpcRequest({ deviceId: binding.deviceId, method, params })).toEqual({
        ok: true,
        binding
      })
      await expect(
        controller.handleBuiltinRpc({ id: method, method, params }, binding)
      ).resolves.toEqual({
        handled: true,
        ok: false,
        ...adminDenied
      })
      expect(ensureActive).toHaveBeenCalledOnce()
      expect(ensureActive).toHaveBeenCalledWith(user)
      const [url, request] = fetchImpl.mock.calls[0]!
      expect(url).toBe(`${authGateUrl}${path}`)
      expect(JSON.parse(String(request?.body))).toEqual({
        tenant_id: 'tenant-1',
        tenant_slug: 'tenant-a',
        actor: authorizedActor
      })
    }
  )

  it('returns a one-time ticket in memory only, with a default lifetime', async () => {
    const { controller, binding } = setUp()
    const workspace = ensureUserDirectories(controller.config.tenantRoot, actor.userId).workspaceDir
    const existingFile = join(workspace, 'existing.txt')
    fs.writeFileSync(existingFile, 'unchanged')
    const workspaceBefore = readdirSync(workspace, { recursive: true }).sort()
    const writeFile = vi.spyOn(fs, 'writeFileSync')
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({
      active: true,
      scopeChanged: false
    })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(remoteTicket)))
    await expect(
      controller.handleBuiltinRpc(
        { id: 'remote-login', method: 'fengshen.collection.remoteLoginTicket' },
        binding
      )
    ).resolves.toEqual({
      handled: true,
      ok: true,
      result: { ...remoteTicket, expiresInSeconds: 60 }
    })
    expect(writeFile).not.toHaveBeenCalled()
    expect(readdirSync(workspace, { recursive: true }).sort()).toEqual(workspaceBefore)
    expect(readFileSync(existingFile, 'utf8')).toBe('unchanged')
    expect(JSON.stringify([...log.mock.calls, ...error.mock.calls])).not.toContain(
      remoteTicket.ticket
    )
  })

  it.each([
    ['agentSession.send', '数据怎么没更新？'],
    ['agentSession.sendRecorded', '各城市采集进度'],
    ['agentSession.send', '帮我补采杭州考勤'],
    ['agentSession.sendRecorded', '调整采集定时']
  ])('starts background refresh for %s without modifying the chat request: %s', async (method, text) => {
    const { controller, binding, user } = setUp()
    controller.ownershipStore.bindCreatedSession('employee-session', user)
    const advisor = vi
      .spyOn(controller, 'getAdvisorCollectionContext')
      .mockRejectedValue(new Error('collection service unavailable'))
    const params = {
      sessionId: 'employee-session',
      body: { blocks: [{ type: 'text', text }] }
    }
    const original = JSON.stringify(params)
    expect(controller.guardRpcRequest({ deviceId: binding.deviceId, method, params })).toEqual({
      ok: true,
      binding
    })
    expect(JSON.stringify(params)).toBe(original)
    expect(advisor).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(advisor).toHaveBeenCalledOnce()
    expect(advisor).toHaveBeenCalledWith(user)
  })

  it('does not reach the collection service for an inactive employee', async () => {
    const { controller, binding } = setUp()
    vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({
      active: false,
      reason: 'user_deactivated'
    })
    const fetchImpl = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchImpl)
    const protectedMethods = [...managementRequests, ...remoteMethods].map(({ method }) => method)
    for (const method of [...readMethods, ...protectedMethods]) {
      await expect(
        controller.handleBuiltinRpc({ id: method, method }, binding)
      ).resolves.toMatchObject({ handled: true, ok: false, code: 'unauthorized' })
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('read-only advisor collection context', () => {
  it.each([
    '数据怎么没更新',
    '采集为什么停了',
    '同步失败',
    '数据没刷新',
    '采集状态',
    '为什么没有更新报表？',
    '各城市采集进度',
    '全国采集状态',
    '杭州城市的同步情况',
    '帮我补采杭州考勤',
    '调整采集定时',
    '采集频率',
    '定时采集'
  ])('detects %s', (text) => {
    expect(isCollectionTroubleshootingQuery(text)).toBe(true)
  })

  it.each(['请汇总上周经营数据', '数据已更新，帮我看看今天的完单量', '查看考勤报表'])(
    'ignores %s',
    (text) => {
      expect(isCollectionTroubleshootingQuery(text)).toBe(false)
    }
  )

  it('writes only a plain-language snapshot inside the current employee workspace', () => {
    const root = tenantRoot()
    const workspace = ensureUserDirectories(root, actor.userId).workspaceDir
    const otherWorkspace = ensureUserDirectories(root, 18).workspaceDir
    const context = buildCollectionAdvisorContext(status)
    expect(context).toMatchObject({
      summary: expect.stringContaining('登录过期暂停'),
      reason: expect.stringContaining('需要重新登录'),
      guidance: expect.stringContaining('请联系企业管理员')
    })
    expect(context.guidance).toContain('左侧「数据采集」')
    expect(buildCollectionAdvisorContext({ ...status, canManage: true }).guidance).toContain(
      '可重新登录风神'
    )
    syncUserCollectionAdvisorContextFile(root, actor.userId, context)
    const markdown = readFileSync(join(workspace, '.guanlan-collection-status.md'), 'utf8')
    expect(markdown).toContain(context.summary)
    expect(markdown).not.toMatch(
      /noVNC|WebSocket|Django|Cron|0-Token|HMAC|PostgreSQL|RPC|SQL|\/private/i
    )
    expect(existsSync(join(otherWorkspace, '.guanlan-collection-status.md'))).toBe(false)
  })

  it('writes sanitized city progress and schedule sections only for the current employee', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(multiCityStatus))
    const context = buildCollectionAdvisorContext(await fetchCollectionStatusLoopback({ ...options, fetchImpl }))
    expect(context.accountsSummary).toContain('共2个城市，正常1个，需关注1个。')
    expect(context.accountsSummary).toContain('杭州代理商：运行正常，最近成功同步于2026年5月3日')
    expect(context.accountsSummary).toContain('已绑定城市2：需关注，暂未查到成功同步的时间。')
    expect(context.scheduleSummary).toContain('实时经营：已开启，每隔10分钟采集一次。')
    expect(context.scheduleSummary).toContain('考勤：已关闭，每天09:00、18:00采集。')
    const root = tenantRoot()
    const filename = '.guanlan-collection-status.md'
    const workspace = ensureUserDirectories(root, actor.userId).workspaceDir
    const otherWorkspace = ensureUserDirectories(root, 18).workspaceDir
    const target = join(workspace, filename)
    expect(existsSync(join(otherWorkspace, filename))).toBe(false)
    syncUserCollectionAdvisorContextFile(root, actor.userId, context)
    const markdown = readFileSync(target, 'utf8')
    expect(markdown).toContain('## 各城市采集进度')
    expect(markdown).toContain('## 采集计划')
    for (const line of `${context.accountsSummary}\n${context.scheduleSummary}`.split('\n')) {
      expect(markdown).toContain(line)
    }
    expect(markdown).not.toMatch(/[a-zA-Z]|数据库|堆栈|令牌|路径|不能显示的城市|\/private/)
    expect(existsSync(join(otherWorkspace, filename))).toBe(false)
    expect(readdirSync(workspace).filter((name) => name.startsWith(filename))).toEqual([filename])
    if (process.platform !== 'win32') {
      expect(fs.statSync(target).mode & 0o777).toBe(0o444)
    }
  })

  it('keeps regex literals pure ASCII for the orcad bundle check', () => {
    const source = readFileSync(new URL('./collection-bridge.ts', import.meta.url), 'utf8')
    const regexLiterals =
      source.match(/\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/[dgimsuvy]*/g) ?? []
    expect(regexLiterals.length).toBeGreaterThan(0)
    for (const literal of regexLiterals) {
      expect(literal).not.toMatch(/[^\x00-\x7F]/)
    }
  })

  it('preserves Chinese message filtering, task-name normalization and troubleshooting detection', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        overallStatus: 'normal',
        tasks: [{ taskKey: 'ka_goal', name: 'ka  门店达标', status: 'success' }]
      })
    )
    const result = await fetchCollectionStatusLoopback({ ...options, fetchImpl })
    expect(result.tasks[0]?.name).toBe('KA门店达标')
    expect(isCollectionTroubleshootingQuery('数据怎么没更新？')).toBe(true)
    expect(isCollectionTroubleshootingQuery('为什么没有更新报表？')).toBe(true)
    expect(isCollectionTroubleshootingQuery('请汇总上周经营数据')).toBe(false)
  })
})
