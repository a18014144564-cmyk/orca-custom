import fs, { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CollectionBridgeError,
  buildCollectionAdvisorContext,
  fetchCollectionStatusLoopback,
  isCollectionTroubleshootingQuery,
  issueRemoteLoginTicketLoopback,
  performCollectionActionLoopback,
  recheckRemoteLoginLoopback,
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
    for (const method of [...methods, ...remoteMethods.map((entry) => entry.method)]) {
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
