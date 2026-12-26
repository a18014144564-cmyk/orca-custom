import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildCollectionAdvisorContext,
  fetchCollectionStatusLoopback,
  isCollectionTroubleshootingQuery,
  performCollectionActionLoopback,
  syncUserCollectionAdvisorContextFile,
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

describe('managed collection endpoints', () => {
  const methods = ['status', 'diagnose', 'action', 'advisorContext'].map(
    (name) => `fengshen.collection.${name}`
  )

  function setUp() {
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
    const user = { ...actor }
    const binding = {
      deviceId: 'employee-device',
      userContext: user,
      seatDatabaseUrl: ''
    } as PersistedDeviceBinding
    vi.spyOn(controller.deviceStore, 'resolve').mockReturnValue(binding)
    return { controller, binding, user }
  }

  it('allows the four methods and forwards only the authenticated employee identity', async () => {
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
      .mockResolvedValueOnce(
        jsonResponse({ code: 'admin_required', error: '只有管理员可以触发采集。' }, 403)
      )
      .mockResolvedValueOnce(jsonResponse(status))
    vi.stubGlobal('fetch', fetchImpl)
    for (const method of methods) {
      const params = {
        action: 'trigger',
        tenantId: 999,
        tenant_id: 999,
        userId: 999,
        role: 'owner',
        actor: { user_id: 999 }
      }
      const guard = controller.guardRpcRequest({ deviceId: binding.deviceId, method, params })
      expect(guard).toEqual({ ok: true, binding })
      const result = await controller.handleBuiltinRpc({ id: method, method, params }, binding)
      if (method === 'fengshen.collection.action') {
        expect(result).toEqual({
          handled: true,
          ok: false,
          code: 'admin_required',
          message: '只有管理员可以触发采集。'
        })
      } else {
        expect(result).toMatchObject({ handled: true, ok: true })
      }
      expect(ensureActive).toHaveBeenLastCalledWith(user)
    }
    expect(ensureActive).toHaveBeenCalledTimes(4)
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/internal/collection/status',
      '/internal/collection/diagnose',
      '/internal/collection/action',
      '/internal/collection/status'
    ])
    for (const index of [1, 2]) {
      expect(JSON.parse(String(fetchImpl.mock.calls[index]?.[1]?.body))).toEqual({
        tenant_id: 'tenant-1',
        tenant_slug: 'tenant-a',
        actor: authorizedActor,
        ...(index === 2 ? { action: 'trigger' } : {})
      })
    }
    for (const index of [0, 3]) {
      expect(
        Object.fromEntries(new URL(String(fetchImpl.mock.calls[index]?.[0])).searchParams)
      ).toEqual({
        tenant_id: 'tenant-1',
        tenant_slug: 'tenant-a',
        user_id: '17'
      })
    }
    expect(
      controller.guardRpcRequest({
        deviceId: binding.deviceId,
        method: 'fengshen.collection.remoteLogin',
        params: {}
      })
    ).toMatchObject({ ok: false })
  })

  it.each(['agentSession.send', 'agentSession.sendRecorded'])(
    'starts troubleshooting in the background without modifying %s',
    async (method) => {
      const { controller, binding, user } = setUp()
      controller.ownershipStore.bindCreatedSession('employee-session', user)
      const advisor = vi
        .spyOn(controller, 'getAdvisorCollectionContext')
        .mockRejectedValue(new Error('collection service unavailable'))
      const params = {
        sessionId: 'employee-session',
        body: { blocks: [{ type: 'text', text: '数据怎么没更新？' }] }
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
    }
  )

  it('does not reach the collection service for an inactive employee', async () => {
    const { controller, binding } = setUp()
    vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({
      active: false,
      reason: 'user_deactivated'
    })
    const fetchImpl = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchImpl)
    for (const method of methods) {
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
    '为什么没有更新报表？'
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
})
