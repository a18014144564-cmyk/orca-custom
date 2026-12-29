import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildBwrapSpawnSpec } from './bwrap-sandbox'
import { isCollectionTroubleshootingQuery } from './collection-bridge'
import { CollectionSandboxBridgeServer } from './collection-sandbox-bridge'
import {
  SANDBOX_COLLECTION_PORT,
  readMultiUserRuntimeConfig,
  type FengshenUserContext
} from './types'

const CLI_PATH = join(import.meta.dirname, 'guanlan-collection-cli.mjs')

function makeUser(overrides: Partial<FengshenUserContext> = {}): FengshenUserContext {
  return {
    tenantId: 't-1',
    tenantSlug: 'acme',
    userId: 42,
    username: 'staff',
    displayName: '员工',
    role: 'station_master',
    roleCodes: ['station_master'],
    isBoss: false,
    isSuperAdmin: false,
    scopeMode: 'station_scoped',
    allowedViews: [],
    scopeHash: 'hash-42',
    ...overrides
  }
}

const employee = makeUser()
const boss = makeUser({
  userId: 7,
  username: 'boss',
  role: 'owner',
  roleCodes: ['boss'],
  isBoss: true,
  scopeHash: 'hash-7'
})

type UpstreamCall = { url: string; method: string; body: Record<string, unknown> | null }

function makeUpstreamFetch(calls: UpstreamCall[]) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null
    calls.push({ url, method, body })
    let data: Record<string, unknown>
    if (url.includes('/internal/collection/status')) {
      data = { overallStatus: 'normal', mode: 'cloud', tasks: [], accounts: [] }
    } else if (url.includes('/internal/collection/diagnose')) {
      data = { diagnosis: { suggestedAction: 'none', reason: '采集正常。' } }
    } else if (url.includes('/internal/collection/schedule')) {
      data = {
        taskKey: body?.task_key,
        schedule: { scheduleMode: 'interval', intervalMinutes: body?.interval_minutes }
      }
    } else {
      data = { queued: true }
    }
    return new Response(JSON.stringify({ ok: true, data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  })
}

const servers: CollectionSandboxBridgeServer[] = []
const tmpDirs: string[] = []

async function startBridge(options?: {
  user?: FengshenUserContext
  active?: { active: boolean; reason?: string }
}) {
  const calls: UpstreamCall[] = []
  const fetchImpl = makeUpstreamFetch(calls)
  const user = options?.user ?? employee
  const ensureUserActive = vi.fn(async () => options?.active ?? { active: true })
  const server = new CollectionSandboxBridgeServer({
    resolveToken: (token) => (token === 'valid-token' ? { user } : null),
    ensureUserActive,
    authGateUrl: 'http://127.0.0.1:6790',
    hmacSecret: 'unit-test-hmac-secret',
    fetchImpl: fetchImpl as unknown as typeof fetch
  })
  servers.push(server)
  await server.start()
  return { server, calls, fetchImpl, ensureUserActive }
}

async function invoke(
  server: CollectionSandboxBridgeServer,
  body: unknown,
  token: string | null = 'valid-token'
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`
  }
  const res = await fetch(`${server.baseUrl}/v1/collection/invoke`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  })
  return { status: res.status, payload: (await res.json()) as Record<string, unknown> }
}

function cliEnv(server: CollectionSandboxBridgeServer): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ORCA_COLLECTION_BRIDGE_SOCKET
  return {
    ...env,
    ORCA_LOCAL_AI_PROXY_TOKEN: 'valid-token',
    ORCA_COLLECTION_BRIDGE_URL: server.baseUrl
  }
}

function runCliAsync(
  args: string[],
  env: NodeJS.ProcessEnv
): Promise<{ status: number | null; stdout: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let settled = false
    const fail = (error: Error): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.kill('SIGKILL')
      rejectPromise(error)
    }
    const timer = setTimeout(() => fail(new Error('CLI 响应超时')), 20_000)
    child.on('error', (error) => fail(error))
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.on('close', (code) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      resolvePromise({ status: code, stdout })
    })
  })
}

function runMcp(
  env: NodeJS.ProcessEnv,
  messages: Record<string, unknown>[],
  expectedResponses: number
): Promise<Map<unknown, Record<string, unknown>>> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [CLI_PATH, '--mcp'], {
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const responses = new Map<unknown, Record<string, unknown>>()
    let pending = ''
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.kill('SIGKILL')
      if (error) {
        rejectPromise(error)
      } else {
        resolvePromise(responses)
      }
    }
    const timer = setTimeout(() => finish(new Error('MCP stdio 响应超时')), 20_000)
    child.on('error', (error) => finish(error))
    child.stdout.on('data', (chunk: Buffer) => {
      pending += chunk.toString('utf8')
      let newline = pending.indexOf('\n')
      while (newline !== -1) {
        const line = pending.slice(0, newline).trim()
        pending = pending.slice(newline + 1)
        if (line) {
          const message = JSON.parse(line) as Record<string, unknown>
          responses.set(message.id, message)
          if (responses.size >= expectedResponses) {
            finish()
            return
          }
        }
        newline = pending.indexOf('\n')
      }
    })
    for (const message of messages) {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    }
  })
}

afterEach(async () => {
  await Promise.all(servers.map((server) => server.stop()))
  servers.length = 0
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true })
  }
  tmpDirs.length = 0
  vi.restoreAllMocks()
})

describe('CollectionSandboxBridgeServer 受控采集网关', () => {
  it('放行全部 5 个合法动作并透传任务参数', async () => {
    const { server, calls } = await startBridge({ user: boss })

    const status = await invoke(server, { action: 'status' })
    expect(status.status).toBe(200)
    expect(status.payload).toMatchObject({ ok: true, action: 'status' })
    expect(calls[0].method).toBe('GET')
    expect(calls[0].url).toContain('/internal/collection/status')

    const diagnose = await invoke(server, { action: 'diagnose' })
    expect(diagnose.status).toBe(200)
    expect(diagnose.payload).toMatchObject({ ok: true, action: 'diagnose' })
    expect(calls[1].url).toContain('/internal/collection/diagnose')

    const unlock = await invoke(server, {
      action: 'unlock_and_retry',
      params: { taskKey: 'hr' }
    })
    expect(unlock.status).toBe(200)
    expect(unlock.payload).toMatchObject({ ok: true, action: 'unlock_and_retry' })
    expect(calls[2].body).toMatchObject({ action: 'unlock_and_retry', task_key: 'hr' })

    const trigger = await invoke(server, {
      action: 'trigger',
      taskKey: 'ka',
      accountId: 'acct1'
    })
    expect(trigger.status).toBe(200)
    expect(calls[3].body).toMatchObject({
      action: 'trigger',
      task_key: 'ka',
      account_id: 'acct1'
    })

    const schedule = await invoke(server, {
      action: 'update_schedule',
      params: { taskKey: 'realtime', intervalMinutes: 30 }
    })
    expect(schedule.status).toBe(200)
    expect(schedule.payload).toMatchObject({ ok: true, action: 'update_schedule' })
    expect(calls[4].url).toContain('/internal/collection/schedule')
    expect(calls[4].body).toMatchObject({ task_key: 'realtime', interval_minutes: 30 })
  })

  it('unlock_and_retry 不带 taskKey 时不发送 task_key，非法 taskKey 被拒绝', async () => {
    const { server, calls } = await startBridge({ user: boss })
    const plain = await invoke(server, { action: 'unlock_and_retry' })
    expect(plain.status).toBe(200)
    expect(calls[0].body?.task_key).toBeUndefined()

    const invalid = await invoke(server, { action: 'unlock_and_retry', taskKey: '非法任务' })
    expect(invalid.status).toBe(400)
    expect(invalid.payload.code).toBe('invalid_collection_action')
    expect(calls).toHaveLength(1)
  })

  it('拒绝白名单之外的动作且不触发上游调用', async () => {
    const { server, calls } = await startBridge({ user: boss })
    for (const action of ['switch_mode', 'remote_login', 'platform_admin']) {
      const res = await invoke(server, { action })
      expect(res.status).toBe(400)
      expect(res.payload).toMatchObject({
        ok: false,
        code: 'forbidden_collection_action',
        message: '不支持该采集操作。'
      })
    }
    expect(calls).toHaveLength(0)
  })

  it('缺失/无效 Token 与在岗核验失败均拒绝且不触发上游调用', async () => {
    const { server, calls } = await startBridge()
    const missing = await invoke(server, { action: 'status' }, null)
    expect(missing.status).toBe(401)
    expect(missing.payload.code).toBe('unauthorized')
    const invalid = await invoke(server, { action: 'status' }, 'forged-token')
    expect(invalid.status).toBe(401)
    expect(calls).toHaveLength(0)

    const inactive = await startBridge({
      active: { active: false, reason: 'user_deactivated' }
    })
    const res = await invoke(inactive.server, { action: 'status' })
    expect(res.status).toBe(401)
    expect(res.payload.code).toBe('unauthorized')
    expect(inactive.calls).toHaveLength(0)
  })

  it('彻底忽略客户端伪造的身份字段，上游只收到 Token 对应的真实身份', async () => {
    const forged = {
      tenantId: 'evil-tenant',
      tenant_id: 'evil-tenant',
      tenantSlug: 'evil',
      userId: 999,
      user_id: 999,
      username: 'hacker',
      role: 'owner',
      roleCodes: ['boss'],
      isBoss: true,
      actor: { user_id: 999, tenant_id: 'evil-tenant' }
    }
    const { server, calls } = await startBridge()
    const status = await invoke(server, { action: 'status', ...forged })
    expect(status.status).toBe(200)
    expect(calls[0].url).toContain('user_id=42')
    expect(calls[0].url).toContain('tenant_id=t-1')
    expect(calls[0].url).not.toContain('999')
    expect(calls[0].url).not.toContain('evil')

    const bossBridge = await startBridge({ user: boss })
    const trigger = await invoke(bossBridge.server, { action: 'trigger', ...forged })
    expect(trigger.status).toBe(200)
    expect(bossBridge.calls[0].body).toMatchObject({
      tenant_id: 't-1',
      tenant_slug: 'acme',
      actor: { user_id: 7, tenant_id: 't-1', tenant_slug: 'acme' }
    })
    expect(bossBridge.calls[0].body).not.toHaveProperty('user_id')
    expect(bossBridge.calls[0].body).not.toHaveProperty('isBoss')
    expect(bossBridge.calls[0].body).not.toHaveProperty('role')
  })

  it('RBAC：普通站长可查状态/诊断，写操作即便伪造 isBoss 也一律 403', async () => {
    const { server, calls } = await startBridge()
    expect((await invoke(server, { action: 'status' })).status).toBe(200)
    expect((await invoke(server, { action: 'diagnose' })).status).toBe(200)
    const upstreamCount = calls.length
    for (const action of ['unlock_and_retry', 'trigger', 'update_schedule']) {
      const res = await invoke(server, {
        action,
        isBoss: true,
        role: 'owner',
        roleCodes: ['boss'],
        taskKey: 'hr',
        enabled: true
      })
      expect(res.status).toBe(403)
      expect(res.payload).toMatchObject({
        ok: false,
        code: 'collection_manage_forbidden',
        message: '仅企业老板、操盘手或具备采集管理权限的管理员可执行此操作。'
      })
    }
    expect(calls).toHaveLength(upstreamCount)
  })

  it('未知路径 404、非法 JSON 400、超大请求体 413', async () => {
    const { server } = await startBridge()
    const notFound = await fetch(`${server.baseUrl}/v1/collection/other`, { method: 'POST' })
    expect(notFound.status).toBe(404)
    expect(((await notFound.json()) as Record<string, unknown>).code).toBe('not_found')

    const badJson = await fetch(`${server.baseUrl}/v1/collection/invoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token' },
      body: '{oops'
    })
    expect(badJson.status).toBe(400)
    expect(((await badJson.json()) as Record<string, unknown>).code).toBe('invalid_json')

    const tooLarge = await fetch(`${server.baseUrl}/v1/collection/invoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ action: 'status', padding: 'x'.repeat(40 * 1024) })
    })
    expect(tooLarge.status).toBe(413)
    expect(((await tooLarge.json()) as Record<string, unknown>).code).toBe('payload_too_large')
  })
})

describe('guanlan-collection-cli.mjs 真工具', () => {
  it('CLI 模式：status 与 unlock_and_retry --task hr 成功，非法动作退出非 0', async () => {
    const { server, calls } = await startBridge({ user: boss })
    const env = cliEnv(server)

    const status = await runCliAsync(['status'], env)
    expect(status.status).toBe(0)
    expect(JSON.parse(status.stdout)).toMatchObject({ ok: true, action: 'status' })

    const unlock = await runCliAsync(['unlock_and_retry', '--task', 'hr'], env)
    expect(unlock.status).toBe(0)
    expect(JSON.parse(unlock.stdout)).toMatchObject({ ok: true, action: 'unlock_and_retry' })
    expect(calls.at(-1)?.body).toMatchObject({ action: 'unlock_and_retry', task_key: 'hr' })

    const forbidden = await runCliAsync(['switch_mode'], env)
    expect(forbidden.status).not.toBe(0)
    expect(JSON.parse(forbidden.stdout)).toMatchObject({
      ok: false,
      code: 'forbidden_collection_action'
    })
  })

  it('MCP stdio 模式：initialize、tools/list 恰含 5 个工具、tools/call 成功', async () => {
    const { server } = await startBridge({ user: boss })
    const responses = await runMcp(
      cliEnv(server),
      [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '0' }
          }
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'guanlan_collection_status', arguments: {} }
        }
      ],
      3
    )

    const initialize = responses.get(1)
    expect(initialize?.result).toMatchObject({
      capabilities: { tools: {} },
      serverInfo: { name: 'guanlan-collection' }
    })

    const listResult = responses.get(2)?.result as { tools?: { name: string }[] } | undefined
    const tools = listResult?.tools ?? []
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        'guanlan_collection_status',
        'guanlan_collection_diagnose',
        'guanlan_collection_unlock_and_retry',
        'guanlan_collection_trigger',
        'guanlan_collection_update_schedule'
      ].sort()
    )

    const call = responses.get(3)?.result as {
      content: { type: string; text: string }[]
      isError?: boolean
    }
    expect(call.isError).not.toBe(true)
    expect(JSON.parse(call.content[0].text)).toMatchObject({ ok: true, action: 'status' })
  })
})

describe('bwrap 沙箱采集通道', () => {
  it('Linux + unshare-net 下映射 collection.sock 并注入受控环境变量', () => {
    const tenantRoot = mkdtempSync(join(tmpdir(), 'orca-collection-bwrap-'))
    tmpDirs.push(tenantRoot)
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_SANDBOX_COLLECTION_CLI: CLI_PATH
    })
    const spec = buildBwrapSpawnSpec({
      program: '/usr/bin/true',
      programArgs: [],
      baseEnv: {},
      user: employee,
      config,
      seatDatabaseUrl: '',
      platform: 'linux',
      enforceQuota: false,
      proxySocketDir: join(tenantRoot, '.proxy'),
      collectionBridgeUrl: 'http://127.0.0.1:19999',
      pathExists: (p) => !p.replace(/\\/g, '/').endsWith('/workspace/AGENTS.md')
    })
    expect(spec.args).toContain('--unshare-net')
    expect(spec.args).toContain(
      `127.0.0.1:${SANDBOX_COLLECTION_PORT}=/run/orca-proxy/collection.sock`
    )
    expect(spec.env.ORCA_COLLECTION_BRIDGE_URL).toBe(`http://127.0.0.1:${SANDBOX_COLLECTION_PORT}`)
    expect(spec.env.ORCA_COLLECTION_BRIDGE_SOCKET).toBe('/run/orca-proxy/collection.sock')
    expect(spec.env.ORCA_COLLECTION_CLI).toBe(CLI_PATH)
    expect(spec.args.some((arg) => arg.includes('/opt/orca-runtime/orcad'))).toBe(false)
  })
})

describe('isCollectionTroubleshootingQuery 直接问法', () => {
  it('命中常见采集排查问法', () => {
    for (const text of [
      '诊断采集',
      '采集诊断',
      '采集是否正常',
      '采集正常吗',
      '采集状态',
      '采集失败',
      '采集报错',
      '采集异常',
      '采集进度',
      '解锁重试',
      '定时采集'
    ]) {
      expect(isCollectionTroubleshootingQuery(text)).toBe(true)
    }
    expect(isCollectionTroubleshootingQuery('今天天气怎么样')).toBe(false)
  })
})
