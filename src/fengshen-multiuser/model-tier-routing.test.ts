import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DailyTokenQuotaGuard } from './concurrency-and-quota'
import { FengshenMultiUserController } from './hooks'
import {
  LocalAiMeteringProxy,
  type UpstreamForwardFn,
  type UpstreamForwardResponse
} from './local-ai-metering-proxy'
import {
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  DEFAULT_MODEL_TIER_ROUTES,
  cloneDefaultModelTierRoutes,
  parseModelTierRoutes,
  readMultiUserRuntimeConfig,
  type FengshenUserContext
} from './types'

type FetchResponse = Awaited<ReturnType<typeof fetch>>

type ForwardCall = {
  upstreamUrl: string
  method: string
  headers: Record<string, string>
  body: Buffer
}

const DEFAULT_SIMPLE_MODELS = [
  'Deepseek-V4.1-Flash-1214',
  'Deepseek-v4.1-flash-1017',
  'Qwen3.8-Flash',
  'Ling-3.1-flash',
  'Ling-3.2-air',
  'TokenSwitch-Standard'
]
const DEFAULT_PRO_MODELS = [
  'Qwen4-Max',
  'Kimi-K3.1-Pro',
  'TokenSwitch-Confidential',
  'MiniMax-M4',
  'Step-5'
]
const DEFAULT_ULTRA_MODELS = ['TokenSwitch-Ultra']

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

function makeTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'orca-model-tier-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function makeUser(): FengshenUserContext {
  return {
    tenantId: 'tenant-1',
    tenantSlug: 'demo-co',
    userId: 101,
    username: 'alice',
    role: 'operator',
    roleCodes: [],
    isBoss: false,
    isSuperAdmin: false,
    scopeMode: 'station_scoped',
    allowedViews: [],
    scopeHash: 'scope-hash'
  }
}

function jsonResponse(status: number, payload: Record<string, unknown>): UpstreamForwardResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: Buffer.from(JSON.stringify(payload), 'utf8')
  }
}

const OK_UPSTREAM = jsonResponse(200, {
  id: 'chatcmpl-test',
  choices: [],
  usage: { total_tokens: 7 }
})

function recordingForward(responses: (UpstreamForwardResponse | Error)[]): {
  calls: ForwardCall[]
  forward: UpstreamForwardFn
} {
  const calls: ForwardCall[] = []
  let index = 0
  const forward: UpstreamForwardFn = async (args) => {
    calls.push({
      upstreamUrl: args.upstreamUrl,
      method: args.method,
      headers: args.headers,
      body: args.body
    })
    const item = responses[Math.min(index, responses.length - 1)]
    index += 1
    if (item instanceof Error) {
      throw item
    }
    if (!item) {
      throw new Error('missing_stub_upstream_response')
    }
    return item
  }
  return { calls, forward }
}

async function startProxy(options: {
  forward: UpstreamForwardFn
  modelTierRoutes?: Record<string, string[]>
}): Promise<{ proxy: LocalAiMeteringProxy; baseUrl: string; token: string }> {
  const tenantRoot = makeTempRoot()
  const quotaGuard = new DailyTokenQuotaGuard(tenantRoot, 1_000_000)
  const proxy = new LocalAiMeteringProxy({
    tenantAiKey: 'sk-company-master',
    upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
    quotaGuard,
    upstreamForward: options.forward,
    ...(options.modelTierRoutes ? { modelTierRoutes: options.modelTierRoutes } : {})
  })
  const info = await proxy.start()
  cleanups.push(() => proxy.stop())
  const token = proxy.mintUserToken(makeUser()).token
  return { proxy, baseUrl: info.baseUrl, token }
}

async function postChat(
  baseUrl: string,
  token: string,
  body: Record<string, unknown>
): Promise<FetchResponse> {
  return fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(body)
  })
}

function toPlainObject(parsed: unknown): Record<string, unknown> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('expected_plain_json_object')
  }
  return Object.fromEntries(Object.entries(parsed))
}

function parseBodyJson(buf: Buffer): Record<string, unknown> {
  const parsed: unknown = JSON.parse(buf.toString('utf8'))
  return toPlainObject(parsed)
}

async function readJsonResponse(res: FetchResponse): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json()
  return toPlainObject(parsed)
}

function callAt(calls: ForwardCall[], index: number): ForwardCall {
  const call = calls[index]
  if (!call) {
    throw new Error(`missing forward call #${index}`)
  }
  return call
}

function forwardedModel(calls: ForwardCall[], index: number): unknown {
  return parseBodyJson(callAt(calls, index).body).model
}

describe('model tier route configuration', () => {
  it('returns default three-tier routes with defensive copies when env is unset', () => {
    const config = readMultiUserRuntimeConfig({})
    expect(config.modelTierRoutes).toEqual({
      'guanlan-simple': DEFAULT_SIMPLE_MODELS,
      'guanlan-pro': DEFAULT_PRO_MODELS,
      'guanlan-ultra': DEFAULT_ULTRA_MODELS
    })
    config.modelTierRoutes['guanlan-simple']?.push('polluted-model')
    expect(DEFAULT_MODEL_TIER_ROUTES['guanlan-simple']).toEqual(DEFAULT_SIMPLE_MODELS)
    expect(DEFAULT_MODEL_TIER_ROUTES['guanlan-simple']).toHaveLength(6)
    expect(DEFAULT_MODEL_TIER_ROUTES['guanlan-pro']).toHaveLength(5)
    expect(DEFAULT_MODEL_TIER_ROUTES['guanlan-ultra']).toEqual(['TokenSwitch-Ultra'])
    const allDefaultModels = Object.values(DEFAULT_MODEL_TIER_ROUTES).flat()
    expect(allDefaultModels).toHaveLength(12)
    for (const disabled of [
      'GLM-5.4',
      'GLM-5.3-Flash',
      'MiniMax-M3.1-Flash',
      'TokenSwitch-Pro',
      'Qwen3.8-Max',
      'DeepSeek-Flash',
      'DeepSeek-V4-Pro'
    ]) {
      expect(allDefaultModels).not.toContain(disabled)
    }
    expect(readMultiUserRuntimeConfig({}).modelTierRoutes['guanlan-simple']).toEqual(
      DEFAULT_SIMPLE_MODELS
    )
    const cloned = cloneDefaultModelTierRoutes()
    cloned['guanlan-pro']?.push('another-pollution')
    expect(DEFAULT_MODEL_TIER_ROUTES['guanlan-pro']).toEqual(DEFAULT_PRO_MODELS)
    expect(cloneDefaultModelTierRoutes()['guanlan-pro']).toEqual(DEFAULT_PRO_MODELS)
  })

  it('applies custom JSON overrides and extends new tiers while keeping uncovered defaults', () => {
    const raw = JSON.stringify({
      'guanlan-pro': ['Custom-Pro-A', 'Custom-Pro-B'],
      'guanlan-extra': ['Extra-Model']
    })
    const routes = parseModelTierRoutes(raw)
    expect(routes['guanlan-pro']).toEqual(['Custom-Pro-A', 'Custom-Pro-B'])
    expect(routes['guanlan-extra']).toEqual(['Extra-Model'])
    expect(routes['guanlan-simple']).toEqual(DEFAULT_SIMPLE_MODELS)
    expect(routes['guanlan-ultra']).toEqual(DEFAULT_ULTRA_MODELS)
    const config = readMultiUserRuntimeConfig({ ORCA_MODEL_TIER_ROUTES: raw })
    expect(config.modelTierRoutes).toEqual(routes)
  })

  it('filters empty arrays, non-string items, blank items and blank keys; dedupes in order', () => {
    const routes = parseModelTierRoutes(
      JSON.stringify({
        'guanlan-simple': ['  Model-A  ', 'Model-A', '', '   ', 42, null, 'Model-B'],
        'guanlan-pro': [],
        'guanlan-ultra': 'not-an-array',
        '   ': ['Ignored-By-Blank-Key']
      })
    )
    expect(routes['guanlan-simple']).toEqual(['Model-A', 'Model-B'])
    expect(routes['guanlan-pro']).toEqual(DEFAULT_PRO_MODELS)
    expect(routes['guanlan-ultra']).toEqual(DEFAULT_ULTRA_MODELS)
    expect(Object.keys(routes).sort()).toEqual(['guanlan-pro', 'guanlan-simple', 'guanlan-ultra'])
  })

  it('falls back to defaults for blank, invalid JSON, array JSON and empty override tables', () => {
    const fallbackInputs: (string | undefined)[] = [
      undefined,
      '',
      '   ',
      'not-json',
      '[1,2]',
      'null',
      '42',
      '"plain-string"',
      '{}',
      '{"guanlan-pro":[]}',
      '{"  ":["X"]}',
      '{"guanlan-simple":[42,null,"  "]}'
    ]
    for (const raw of fallbackInputs) {
      expect(parseModelTierRoutes(raw)).toEqual(cloneDefaultModelTierRoutes())
    }
  })
})

describe('LocalAiMeteringProxy model tier routing', () => {
  it('rewrites all three default tiers and preserves stream_options.include_usage', async () => {
    const { calls, forward } = recordingForward([OK_UPSTREAM])
    const { baseUrl, token } = await startProxy({ forward })
    const tiers: [string, string][] = [
      ['guanlan-simple', 'Deepseek-V4.1-Flash-1214'],
      ['guanlan-pro', 'Qwen4-Max'],
      ['guanlan-ultra', 'TokenSwitch-Ultra']
    ]
    for (const [tier] of tiers) {
      const res = await postChat(baseUrl, token, {
        model: tier,
        stream: true,
        messages: [{ role: 'user', content: 'hello' }]
      })
      expect(res.status).toBe(200)
      await res.text()
    }
    expect(calls).toHaveLength(3)
    for (let i = 0; i < tiers.length; i += 1) {
      const tier = tiers[i]
      if (!tier) {
        throw new Error('missing tier fixture')
      }
      const body = parseBodyJson(callAt(calls, i).body)
      expect(body.model).toBe(tier[1])
      expect(body.stream).toBe(true)
      expect(body.stream_options).toEqual({ include_usage: true })
    }
  })

  it('distributes requests round-robin across candidates per tier', async () => {
    const { calls, forward } = recordingForward([OK_UPSTREAM])
    const { baseUrl, token } = await startProxy({ forward })
    for (let i = 0; i < 4; i += 1) {
      const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
      expect(res.status).toBe(200)
      await res.text()
    }
    for (let i = 0; i < 4; i += 1) {
      const res = await postChat(baseUrl, token, { model: 'guanlan-pro', messages: [] })
      expect(res.status).toBe(200)
      await res.text()
    }
    expect(calls).toHaveLength(8)
    expect([0, 1, 2, 3].map((i) => forwardedModel(calls, i))).toEqual([
      'Deepseek-V4.1-Flash-1214',
      'Deepseek-v4.1-flash-1017',
      'Qwen3.8-Flash',
      'Ling-3.1-flash'
    ])
    expect([4, 5, 6, 7].map((i) => forwardedModel(calls, i))).toEqual([
      'Qwen4-Max',
      'Kimi-K3.1-Pro',
      'TokenSwitch-Confidential',
      'MiniMax-M4'
    ])
  })

  it('auto-switches to the backup model on 429 with at most one attempt per candidate', async () => {
    const { calls, forward } = recordingForward([
      jsonResponse(429, { error: 'rate_limited' }),
      OK_UPSTREAM
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(2)
    expect(forwardedModel(calls, 0)).toBe('Deepseek-V4.1-Flash-1214')
    expect(forwardedModel(calls, 1)).toBe('Deepseek-v4.1-flash-1017')
  })

  it('passes through the last 429 without infinite retries when all candidates are rate limited', async () => {
    const { calls, forward } = recordingForward([jsonResponse(429, { error: 'all_limited' })])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(429)
    expect((await readJsonResponse(res)).error).toBe('all_limited')
    expect(calls).toHaveLength(DEFAULT_SIMPLE_MODELS.length)
  })

  it('auto-switches to the backup model when upstream returns 404 for an unmapped model', async () => {
    const { calls, forward } = recordingForward([
      jsonResponse(404, { error: { message: 'Not Found' } }),
      OK_UPSTREAM
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(2)
    expect(forwardedModel(calls, 0)).toBe(DEFAULT_SIMPLE_MODELS[0])
    expect(forwardedModel(calls, 1)).toBe(DEFAULT_SIMPLE_MODELS[1])
  })

  it('auto-switches to the backup model when upstream wraps MPE-001 provider error in HTTP 400', async () => {
    const { calls, forward } = recordingForward([
      jsonResponse(400, {
        error: {
          message: 'event: error\ndata: {"error":{"message":"模型提供方错误","code":"MPE-001"}}',
          type: 'upstream_error'
        }
      }),
      OK_UPSTREAM
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(2)
    expect(forwardedModel(calls, 0)).toBe(DEFAULT_SIMPLE_MODELS[0])
    expect(forwardedModel(calls, 1)).toBe(DEFAULT_SIMPLE_MODELS[1])
  })

  it('auto-switches to the backup model on 503', async () => {
    const { calls, forward } = recordingForward([
      jsonResponse(503, { error: 'first_down' }),
      OK_UPSTREAM
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(2)
    expect(forwardedModel(calls, 0)).toBe('Deepseek-V4.1-Flash-1214')
    expect(forwardedModel(calls, 1)).toBe('Deepseek-v4.1-flash-1017')
  })

  it('passes through the last 5xx without infinite retries when all candidates fail', async () => {
    const { calls, forward } = recordingForward([
      ...DEFAULT_SIMPLE_MODELS.slice(0, -1).map(() => jsonResponse(503, { error: 'first_down' })),
      jsonResponse(503, { error: 'last_down' })
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(503)
    expect((await readJsonResponse(res)).error).toBe('last_down')
    expect(calls).toHaveLength(DEFAULT_SIMPLE_MODELS.length)
  })

  it('auto-switches to the backup model when the first upstream connection throws', async () => {
    const { calls, forward } = recordingForward([new Error('ECONNREFUSED'), OK_UPSTREAM])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(2)
    expect(forwardedModel(calls, 0)).toBe('Deepseek-V4.1-Flash-1214')
    expect(forwardedModel(calls, 1)).toBe('Deepseek-v4.1-flash-1017')
  })

  it('returns 502 upstream_unreachable when every candidate connection throws', async () => {
    const { calls, forward } = recordingForward([
      new Error('first_connect_failed'),
      new Error('second_connect_failed')
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(502)
    const payload = await readJsonResponse(res)
    expect(payload.code).toBe('upstream_unreachable')
    expect(calls).toHaveLength(DEFAULT_SIMPLE_MODELS.length)
  })

  it('returns the friendly Chinese 402 quota message immediately without retrying', async () => {
    const { calls, forward } = recordingForward([
      jsonResponse(402, { error: 'quota_exhausted' }),
      OK_UPSTREAM
    ])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
    expect(res.status).toBe(402)
    const payload = await readJsonResponse(res)
    expect(payload.code).toBe('company_quota_exhausted')
    expect(payload.error).toBe(COMPANY_QUOTA_EXHAUSTED_MESSAGE)
    expect(calls).toHaveLength(1)
  })

  it('passes through non-429 4xx (400 / 403) immediately without retrying', async () => {
    for (const status of [400, 403]) {
      const { calls, forward } = recordingForward([
        jsonResponse(status, { error: `client_error_${status}` }),
        OK_UPSTREAM
      ])
      const { baseUrl, token } = await startProxy({ forward })
      const res = await postChat(baseUrl, token, { model: 'guanlan-simple', messages: [] })
      expect(res.status).toBe(status)
      expect((await readJsonResponse(res)).error).toBe(`client_error_${status}`)
      expect(calls).toHaveLength(1)
    }
  })

  it('passes through real model names that miss the routing table untouched', async () => {
    const { calls, forward } = recordingForward([OK_UPSTREAM])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await postChat(baseUrl, token, { model: 'GLM-5.4', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(1)
    expect(forwardedModel(calls, 0)).toBe('GLM-5.4')
  })

  it('passes through GET /v1/models with an empty body untouched', async () => {
    const modelsPayload = { data: [{ id: 'Deepseek-V4.1-Flash-1214' }] }
    const { calls, forward } = recordingForward([jsonResponse(200, modelsPayload)])
    const { baseUrl, token } = await startProxy({ forward })
    const res = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(200)
    expect(await readJsonResponse(res)).toEqual(modelsPayload)
    expect(calls).toHaveLength(1)
    expect(callAt(calls, 0).method).toBe('GET')
    expect(callAt(calls, 0).body.length).toBe(0)
  })

  it('honors custom injected routes with round-robin and failover', async () => {
    const { calls, forward } = recordingForward([
      jsonResponse(500, { error: 'custom_first_down' }),
      OK_UPSTREAM
    ])
    const { baseUrl, token } = await startProxy({
      forward,
      modelTierRoutes: { 'guanlan-custom': ['Custom-A', 'Custom-B'] }
    })
    const res = await postChat(baseUrl, token, { model: 'guanlan-custom', messages: [] })
    expect(res.status).toBe(200)
    await res.text()
    expect(calls).toHaveLength(2)
    expect(forwardedModel(calls, 0)).toBe('Custom-A')
    expect(forwardedModel(calls, 1)).toBe('Custom-B')
  })

  it('forwards stable sticky cache key and user id across turns with identical system prefix', async () => {
    const { calls, forward } = recordingForward([OK_UPSTREAM, OK_UPSTREAM])
    const { baseUrl, token } = await startProxy({ forward })
    const staticSystem = '你是观澜经营参谋，请严格遵循企业数据权限边界。'
    for (const userText of ['今天达成怎么样？', '再按站点拆一下超时原因']) {
      const res = await postChat(baseUrl, token, {
        model: 'guanlan-ultra',
        messages: [
          { role: 'system', content: staticSystem },
          { role: 'user', content: userText }
        ]
      })
      expect(res.status).toBe(200)
      await res.text()
    }
    expect(calls).toHaveLength(2)
    const firstBody = parseBodyJson(callAt(calls, 0).body)
    const secondBody = parseBodyJson(callAt(calls, 1).body)
    expect(firstBody.model).toBe('TokenSwitch-Ultra')
    expect(secondBody.model).toBe('TokenSwitch-Ultra')
    expect(firstBody.user).toBe('gl_demo-co_u101')
    expect(secondBody.user).toBe('gl_demo-co_u101')
    expect(typeof firstBody.prompt_cache_key).toBe('string')
    expect(firstBody.prompt_cache_key).toBe(secondBody.prompt_cache_key)
    expect(callAt(calls, 0).headers['X-Session-Id']).toBe(firstBody.prompt_cache_key)
    expect(callAt(calls, 1).headers['X-Session-Id']).toBe(secondBody.prompt_cache_key)
  })

  it('folds /v1/responses instructions into developer input message without stream_options for Ultra cache hits', async () => {
    const { calls, forward } = recordingForward([OK_UPSTREAM, OK_UPSTREAM])
    const { baseUrl, token } = await startProxy({ forward })
    const staticSystem = '你是观澜经营参谋，请严格遵循企业数据权限边界与经营诊断五段式结构。'
    for (const userText of ['今天达成怎么样？', '再按站点拆一下超时原因']) {
      const res = await fetch(`${baseUrl}/v1/responses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Session-Id': 'sess-ultra-42'
        },
        body: JSON.stringify({
          model: 'guanlan-ultra',
          stream: true,
          instructions: staticSystem,
          input: [{ role: 'user', content: userText }]
        })
      })
      expect(res.status).toBe(200)
      await res.text()
    }
    expect(calls).toHaveLength(2)
    const firstBody = parseBodyJson(callAt(calls, 0).body)
    const secondBody = parseBodyJson(callAt(calls, 1).body)
    expect(firstBody.model).toBe('TokenSwitch-Ultra')
    expect(firstBody.instructions).toBeUndefined()
    expect(firstBody.stream_options).toBeUndefined()
    expect(firstBody.user).toBeUndefined()
    expect(Array.isArray(firstBody.input)).toBe(true)
    expect((firstBody.input as Array<Record<string, unknown>>)[0]).toEqual({
      role: 'developer',
      content: staticSystem
    })
    expect(firstBody.prompt_cache_key).toBe('gl_demo-co_u101_sess-ultra-42')
    expect(secondBody.prompt_cache_key).toBe('gl_demo-co_u101_sess-ultra-42')
    expect(callAt(calls, 0).headers['X-Session-Id']).toBe('gl_demo-co_u101_sess-ultra-42')
  })
})

describe('FengshenMultiUserController wiring', () => {
  it('passes default config.modelTierRoutes into aiMeteringProxy', () => {
    const tenantRoot = makeTempRoot()
    const config = readMultiUserRuntimeConfig({
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_GLOBAL_SLOTS_DIR: join(tenantRoot, 'slots'),
      ORCA_TENANT_AI_KEY: 'sk-company-master'
    })
    const controller = new FengshenMultiUserController(config)
    expect(controller.config.modelTierRoutes).toEqual(cloneDefaultModelTierRoutes())
    const proxyRoutes: unknown = Reflect.get(controller.aiMeteringProxy, 'modelTierRoutes')
    expect(proxyRoutes).toEqual(cloneDefaultModelTierRoutes())
  })

  it('passes ORCA_MODEL_TIER_ROUTES custom overrides into aiMeteringProxy', () => {
    const tenantRoot = makeTempRoot()
    const config = readMultiUserRuntimeConfig({
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_GLOBAL_SLOTS_DIR: join(tenantRoot, 'slots'),
      ORCA_TENANT_AI_KEY: 'sk-company-master',
      ORCA_MODEL_TIER_ROUTES: JSON.stringify({
        'guanlan-pro': ['Custom-Pro-1', 'Custom-Pro-2'],
        'guanlan-extra': ['Extra-1']
      })
    })
    const controller = new FengshenMultiUserController(config)
    expect(config.modelTierRoutes['guanlan-pro']).toEqual(['Custom-Pro-1', 'Custom-Pro-2'])
    expect(config.modelTierRoutes['guanlan-extra']).toEqual(['Extra-1'])
    expect(config.modelTierRoutes['guanlan-simple']).toEqual(DEFAULT_SIMPLE_MODELS)
    const proxyRoutes: unknown = Reflect.get(controller.aiMeteringProxy, 'modelTierRoutes')
    expect(proxyRoutes).toEqual(config.modelTierRoutes)
  })
})
