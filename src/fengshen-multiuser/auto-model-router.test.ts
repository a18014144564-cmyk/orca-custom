import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  GUANLAN_AUTO_MODEL_ID,
  GUANLAN_RESOLVED_TIER_HEADER,
  isGuanlanAutoModel,
  resolveGuanlanAutoModel,
  tierToModelKey,
  type GuanlanResolvedTier
} from './auto-model-router'
import { DailyTokenQuotaGuard } from './concurrency-and-quota'
import { LocalAiMeteringProxy, type UpstreamForwardFn } from './local-ai-metering-proxy'
import { cloneDefaultModelComputeRates, computeUsagePoints, type FengshenUserContext } from './types'

const imageUrl = 'https://example.invalid/image.png'
const chatImage = { type: 'image_url', image_url: { url: imageUrl } }
const chat = (content: unknown) => ({ messages: [{ role: 'user', content }] })
const deepRequest = '请做一次全盘经营体检和深度复盘'

describe('resolveGuanlanAutoModel', () => {
  it('keeps regex literals and RegExp patterns ASCII-only', () => {
    const source = readFileSync(new URL('./auto-model-router.ts', import.meta.url), 'utf8')
    const regexLines = source.split(/\r?\n/).filter((line) => /^\s*\/|=\s*\/|\bRegExp\s*\(/.test(line))
    expect(regexLines.some((line) => line.includes('\\u'))).toBe(true)
    expect([...source].every((character) => character.charCodeAt(0) < 128)).toBe(true)
  })

  it('recognizes canonical and tenant-prefixed IDs without recognizing manual tiers', () => {
    expect(isGuanlanAutoModel(' Guanlan-AUTO ')).toBe(true)
    expect(isGuanlanAutoModel(' TENANT/GUANLAN-AUTO ')).toBe(true)
    expect(isGuanlanAutoModel('guanlan-pro')).toBe(false)
    expect(isGuanlanAutoModel('other/guanlan-auto')).toBe(false)
    expect(isGuanlanAutoModel(undefined)).toBe(false)
  })

  it.each([
    chat([{ type: 'text', text: '这是什么？' }, chatImage]),
    { input: [{ role: 'user', content: [{ type: 'input_text', text: '这是什么？' }, { type: 'input_image', image_url: imageUrl }] }] },
    chat([{ type: 'text', text: '这是什么？' }, { type: 'image' }]),
    chat([{ image: imageUrl }]),
    chat([{ image_url: { url: imageUrl } }]),
    chat([{ url: 'data:image/png;base64,AA==' }]),
    { input: '帮我做视觉验收' },
    { input: '请分析图片' },
    { messages: [...chat('本轮检查图片').messages, { role: 'tool', content: [chatImage] }] },
    { messages: [...chat('继续').messages, { role: 'tool', content: [chatImage] }, { role: 'tool', content: 'ok' }] }
  ])('routes visual requests to pro: %j', (body) => {
    expect(resolveGuanlanAutoModel(body)).toEqual({
      tier: 'pro', targetModelKey: 'guanlan-pro', reason: 'multimodal_requires_pro', hasMultimodal: true
    })
  })

  it('ignores images from older history, previous turns, and tool results older than the last two', () => {
    expect(
      resolveGuanlanAutoModel({
        messages: [...chat([chatImage]).messages, ...chat('你好').messages]
      })
    ).toEqual({
      tier: 'simple', targetModelKey: 'guanlan-simple', reason: 'default_simple', hasMultimodal: false
    })
    expect(
      resolveGuanlanAutoModel({
        messages: [
          ...chat('上一轮体检').messages,
          { role: 'tool', content: [chatImage] },
          ...chat('展开风控专题').messages
        ]
      })
    ).toEqual({
      tier: 'simple', targetModelKey: 'guanlan-simple', reason: 'default_simple', hasMultimodal: false
    })
    expect(
      resolveGuanlanAutoModel({
        messages: [
          ...chat('上一轮体检').messages,
          { role: 'tool', content: [chatImage] },
          ...chat('展开风控专题').messages,
          { role: 'tool', content: 'step1' }
        ]
      })
    ).toEqual({
      tier: 'simple', targetModelKey: 'guanlan-simple', reason: 'default_simple', hasMultimodal: false
    })
    expect(
      resolveGuanlanAutoModel({
        messages: [
          ...chat('上一轮体检').messages,
          { role: 'tool', content: [chatImage] },
          ...chat('展开风控专题').messages,
          { role: 'tool', content: 'step1' },
          { role: 'tool', content: 'step2' }
        ]
      })
    ).toEqual({
      tier: 'pro', targetModelKey: 'guanlan-pro', reason: 'pro_tool_chain', hasMultimodal: false
    })
    expect(
      resolveGuanlanAutoModel({
        messages: [
          ...chat('本轮').messages,
          { role: 'tool', content: [chatImage] },
          { role: 'tool', content: 'step2' },
          { role: 'tool', content: 'step3' }
        ]
      })
    ).toEqual({
      tier: 'pro', targetModelKey: 'guanlan-pro', reason: 'pro_tool_chain', hasMultimodal: false
    })
    expect(
      resolveGuanlanAutoModel({
        messages: [
          { role: 'assistant', content: [chatImage] },
          ...chat('你好').messages
        ]
      })
    ).toEqual({
      tier: 'simple', targetModelKey: 'guanlan-simple', reason: 'default_simple', hasMultimodal: false
    })
  })

  it('prioritizes deep analysis over multimodal and combines the latest user text blocks', () => {
    const body = chat([{ type: 'text', text: '全盘经营' }, chatImage, { type: 'text', text: '体检' }])
    expect(resolveGuanlanAutoModel(body)).toEqual({
      tier: 'ultra', targetModelKey: 'guanlan-ultra', reason: 'multimodal_ultra_deep_analysis', hasMultimodal: true
    })
  })

  it.each([
    deepRequest,
    '做跨月深度盈亏复盘',
    '生成多模块图文报告',
    '给出复杂战略决策',
    '长'.repeat(600),
    `${'长'.repeat(256)}深度分析`
  ])('routes deep analysis to ultra: %.20s', (input) => {
    expect(resolveGuanlanAutoModel({ input })).toMatchObject({
      tier: 'ultra', targetModelKey: 'guanlan-ultra', reason: 'ultra_deep_analysis', hasMultimodal: false
    })
  })

  it.each([
    '多表对比分析', '异常归因排查', '正式汇报方案撰稿', '写个脚本', '写一个 TypeScript', 'SQL优化'
  ])('routes analysis and authoring to pro: %s', (input) => {
    expect(resolveGuanlanAutoModel({ input })).toMatchObject({
      tier: 'pro', targetModelKey: 'guanlan-pro', hasMultimodal: false
    })
  })

  it.each(['messages', 'input'] as const)('requires three tool results in %s', (field) => {
    const result = field === 'messages' ? { role: 'tool' } : { type: 'function_call_output' }
    const base = [...chat('继续').messages, result, { type: 'function_call' }, result]
    expect(resolveGuanlanAutoModel({ [field]: base }).tier).toBe('simple')
    expect(resolveGuanlanAutoModel({ [field]: [...base, result] })).toMatchObject({
      tier: 'pro', reason: 'pro_tool_chain', hasMultimodal: false
    })
  })

  it.each(['今天有多少单？', '采集任务运行了吗？', '你好', `${'长'.repeat(255)}深度分析`, '长'.repeat(599)])(
    'routes routine requests to simple: %.20s',
    (text) => {
      const messages = [
        ...chat(deepRequest).messages,
        ...chat(text).messages,
        { role: 'assistant', content: '季度复盘' }
      ]
      expect(resolveGuanlanAutoModel({ messages })).toEqual({
        tier: 'simple', targetModelKey: 'guanlan-simple', reason: 'default_simple', hasMultimodal: false
      })
    }
  )
})

const user = {
  userId: 42,
  tenantSlug: 'test-company',
  username: 'staff',
  displayName: 'Staff',
  role: 'employee',
  roleCodes: ['employee'],
  isBoss: false
} as FengshenUserContext
const now = Date.UTC(2026, 4, 12, 12)
const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
const models = { simple: 'upstream-simple', pro: 'upstream-pro', ultra: 'upstream-ultra' }
const modelTierRoutes = {
  'guanlan-simple': [models.simple],
  'guanlan-pro': [models.pro],
  'guanlan-ultra': [models.ultra]
}

async function withProxy(
  upstreamForward: UpstreamForwardFn,
  run: (context: {
    proxy: LocalAiMeteringProxy
    quotaGuard: DailyTokenQuotaGuard
    tenantRoot: string
    request: (body: Record<string, unknown>, path?: string) => Promise<Response>
  }) => Promise<void>,
  routes = modelTierRoutes
): Promise<void> {
  const tenantRoot = mkdtempSync(join(tmpdir(), 'guanlan-auto-'))
  const quotaGuard = new DailyTokenQuotaGuard(tenantRoot, 1_000_000, null, 1_000_000, null)
  const proxy = new LocalAiMeteringProxy({
    tenantAiKey: 'test-key',
    upstreamBaseUrl: 'http://upstream.invalid/v1',
    upstreamForward,
    quotaGuard,
    modelTierRoutes: routes,
    nowFn: () => now
  })
  try {
    const { baseUrl } = await proxy.start()
    const { token } = proxy.mintUserToken(user)
    await run({
      proxy,
      quotaGuard,
      tenantRoot,
      request: (body, path = '/v1/chat/completions') => fetch(baseUrl + path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify(body)
      })
    })
  } finally {
    try {
      await proxy.stop()
    } finally {
      rmSync(tenantRoot, { recursive: true, force: true })
    }
  }
}

function upstreamReply(status: number, stream = false): Awaited<ReturnType<UpstreamForwardFn>> {
  const data = JSON.stringify(status === 200 ? { usage } : { error: 'unavailable' })
  return {
    status,
    headers: { 'content-type': stream ? 'text/event-stream' : 'application/json' },
    body: stream ? (async function* () {
      yield Buffer.from(`data: ${data}\n\n`)
      yield Buffer.from('data: [DONE]\n\n')
    })() : Buffer.from(data)
  }
}

function readUsageLedger(root: string): unknown {
  const ledger = readdirSync(root, { recursive: true, encoding: 'utf8' }).find((file) => basename(file) === 'usage_daily.json')
  if (!ledger) {
    throw new Error('usage_daily.json was not written')
  }
  return JSON.parse(readFileSync(join(root, ledger), 'utf8')) as unknown
}

function readTierEntries(value: unknown, path: string[] = []): [string[], unknown][] {
  if (!value || typeof value !== 'object') {
    return []
  }
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const childPath = [...path, key]
    return ['simple', 'pro', 'ultra', 'auto'].includes(key)
      ? [[childPath, child] as [string[], unknown]]
      : readTierEntries(child, childPath)
  })
}

describe('LocalAiMeteringProxy model routing', () => {
  it.each(['simple', 'pro', 'ultra'] as const)('keeps the manual %s lock on success and failure', async (tier) => {
    const attempted: string[] = []
    let failLockedModel = false
    await withProxy(async ({ body }) => {
      const { model } = JSON.parse(body.toString()) as { model: string }
      attempted.push(model)
      return upstreamReply(failLockedModel && model === models[tier] ? 503 : 200)
    }, async ({ proxy, request }) => {
      const body = { model: tierToModelKey(tier), ...chat([deepRequest, chatImage]) }
      const success = await request(body)
      expect(await success.json()).toEqual({ usage })
      expect(success.status).toBe(200)
      expect(success.headers.get(GUANLAN_RESOLVED_TIER_HEADER)).toBe(tier)
      failLockedModel = true
      const failure = await request(body)
      expect(await failure.json()).toEqual({ error: 'unavailable' })
      expect(failure.status).toBe(503)
      expect(failure.headers.get(GUANLAN_RESOLVED_TIER_HEADER)).toBeNull()
      expect(attempted).toEqual([models[tier], models[tier]])
      expect(proxy.getLastAutoRouteForUser(user.userId)).toBeNull()
    })
  })

  it.each<{ landed: GuanlanResolvedTier; failedStatuses: number[]; stream: boolean }>([
    { landed: 'ultra', failedStatuses: [], stream: false },
    { landed: 'pro', failedStatuses: [503], stream: false },
    { landed: 'pro', failedStatuses: [429], stream: true },
    { landed: 'simple', failedStatuses: [503, 429], stream: true }
  ])('bills the actual $landed tier after $failedStatuses (stream: $stream)', async ({ landed, failedStatuses, stream }) => {
    const attempted: string[] = []
    await withProxy(async ({ body }) => {
      const { model } = JSON.parse(body.toString()) as { model: string }
      const status = failedStatuses[attempted.length] ?? 200
      attempted.push(model)
      return upstreamReply(status, status === 200 && stream)
    }, async ({ proxy, quotaGuard, tenantRoot, request }) => {
      const recordUsage = vi.spyOn(quotaGuard, 'recordUsage')
      const response = await request({ model: GUANLAN_AUTO_MODEL_ID, stream, ...chat(deepRequest) })
      const responseBody = await response.text()
      expect(response.status).toBe(200)
      expect(response.headers.get(GUANLAN_RESOLVED_TIER_HEADER)).toBe(landed)
      if (stream) {
        expect(response.headers.get('content-type')).toContain('text/event-stream')
        expect(responseBody).toContain(`data: ${JSON.stringify({ usage })}\n\n`)
        expect(responseBody).toContain('data: [DONE]')
      } else {
        expect(JSON.parse(responseBody)).toEqual({ usage })
      }
      expect(attempted).toEqual([models.ultra, models.pro, models.simple].slice(0, failedStatuses.length + 1))
      const points = computeUsagePoints({
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        cachedTokens: 0,
        tier: landed,
        model: models[landed],
        rates: cloneDefaultModelComputeRates()
      })
      expect(recordUsage).toHaveBeenCalledTimes(1)
      expect(recordUsage).toHaveBeenCalledWith(user, usage.total_tokens, new Date(now), landed, points)

      const expectedRoot = mkdtempSync(join(tmpdir(), 'guanlan-expected-'))
      try {
        const expectedGuard = new DailyTokenQuotaGuard(expectedRoot, 1_000_000, null, 1_000_000, null)
        expectedGuard.recordUsage(user, usage.total_tokens, new Date(now), landed, points)
        const actualTiers = readTierEntries(readUsageLedger(tenantRoot))
        expect(actualTiers.some(([path]) => path.at(-1) === landed)).toBe(true)
        expect(actualTiers.some(([path]) => path.at(-1) === 'auto')).toBe(false)
        expect(actualTiers).toEqual(readTierEntries(readUsageLedger(expectedRoot)))
      } finally {
        rmSync(expectedRoot, { recursive: true, force: true })
      }

      const record = proxy.getLastAutoRouteForUser(user.userId)
      expect(record).toEqual({ tier: landed, model: models[landed], requestedAt: now })
      expect(proxy.getLastAutoRouteForUser(user.userId)).not.toBe(record)
      expect(proxy.getLastAutoRouteForUser(user.userId + 1)).toBeNull()
      proxy.revokeUserTokens(user.userId)
      expect(proxy.getLastAutoRouteForUser(user.userId)).toBeNull()
    })
  })

  it('logs landed tier and route reason without logging request body text', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      await withProxy(async ({ body }) => {
        const { model } = JSON.parse(body.toString()) as { model: string }
        return upstreamReply(model === models.ultra ? 503 : 200)
      }, async ({ request }) => {
        const secretPrompt = 'CONFIDENTIAL_PROMPT_BODY_SHOULD_NOT_LOG'
        const res = await request({ model: GUANLAN_AUTO_MODEL_ID, ...chat(`${deepRequest} ${secretPrompt}`) })
        expect(res.status).toBe(200)
        await res.text()
        const line = infoSpy.mock.calls.flat().join(' ')
        expect(line).toContain('[guanlan-route]')
        expect(line).toContain('tier=pro')
        expect(line).toContain('reason=ultra_deep_analysis')
        expect(line).toContain('resolved=ultra')
        expect(line).not.toContain(secretPrompt)
      })
    } finally {
      infoSpy.mockRestore()
    }
  })

  it('deduplicates models across tiers and scopes explicit cache keys by target tier', async () => {
    const attempted: { model: string; key: string; session: string }[] = []
    await withProxy(async ({ body, headers }) => {
      const { model, prompt_cache_key: key } = JSON.parse(body.toString()) as { model: string; prompt_cache_key: string }
      attempted.push({ model, key, session: headers['X-Session-Id'] ?? '' })
      return upstreamReply(model === models.ultra ? 503 : 200)
    }, async ({ request, proxy }) => {
      for (const input of [deepRequest, '帮我看图', deepRequest]) {
        const response = await request({ model: ' TENANT/GUANLAN-AUTO ', input, prompt_cache_key: 'same-session' }, '/v1/responses')
        expect(response.headers.get(GUANLAN_RESOLVED_TIER_HEADER)).toBe('pro')
        await response.text()
      }
      expect(attempted.map(({ model }) => model)).toEqual([models.ultra, models.pro, models.pro, models.ultra, models.pro])
      const [ultraKey, fallbackKey, proKey, repeatedKey, repeatedFallbackKey] = attempted.map(({ key }) => key)
      expect(ultraKey).toBeTruthy()
      expect(proKey).toBeTruthy()
      expect(fallbackKey).toBe(ultraKey)
      expect(proKey).not.toBe(ultraKey)
      expect(repeatedKey).toBe(ultraKey)
      expect(repeatedFallbackKey).toBe(ultraKey)
      expect(attempted.every(({ key, session }) => key === session)).toBe(true)
      expect(proxy.getLastAutoRouteForUser(user.userId)?.tier).toBe('pro')
    }, { ...modelTierRoutes, 'guanlan-pro': [models.ultra, models.pro] })
  })
})
