import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import {
  GUANLAN_RESOLVED_TIER_HEADER,
  GUANLAN_TIER_DEGRADATION_ORDER,
  isGuanlanAutoModel,
  resolveGuanlanAutoModel,
  tierToModelKey,
  type GuanlanResolvedTier
} from './auto-model-router'
import { isTransientRevalidationFailureReason } from './active-user-revalidator'
import type { DailyTokenQuotaGuard, UsageModelTier } from './concurrency-and-quota'
import { sanitizeInferencePayloadToolOutputs } from './tool-output-guard'
import {
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  cloneDefaultModelComputeRates,
  cloneDefaultModelTierRoutes,
  computeUsagePoints,
  type FengshenUserContext,
  type ModelComputeRateConfig
} from './types'

type TierCandidateAttempt = { body: Buffer; model?: string; tier: UsageModelTier }

export type LastAutoRouteRecord = {
  tier: GuanlanResolvedTier
  model?: string
  requestedAt: number
}

export type LocalProxyTokenRecord = {
  token: string
  user: FengshenUserContext
  issuedAt: number
  expiresAt: number
}

export type ActiveStatusChecker = (
  user: FengshenUserContext
) => Promise<{ active: boolean; reason?: string }> | { active: boolean; reason?: string }

export type UpstreamForwardResponse = {
  status: number
  headers: Record<string, string>
  body: AsyncIterable<Uint8Array> | Buffer
}

export type UpstreamForwardFn = (args: {
  upstreamUrl: string
  method: string
  headers: Record<string, string>
  body: Buffer
  signal?: AbortSignal
}) => Promise<UpstreamForwardResponse>

export type UpstreamGatewayHealth = {
  hasFallback: boolean
  activeGateway: 'primary' | 'fallback'
  primaryConsecutiveFailures: number
  primaryCooldownRemainingMs: number
  failoverSwitchCount: number
  primaryRecoveryCount: number
}

const DEFAULT_TOKEN_TTL_MS = 2 * 60 * 60_000
const MAX_PROXY_BODY_BYTES = 10 * 1024 * 1024
const GATEWAY_UNAVAILABLE_STATUSES = new Set([502, 503, 504])

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  const n = value ?? fallback
  return Number.isNaN(n) ? fallback : Math.max(min, Math.min(max, Math.trunc(n)))
}

function buildUpstreamUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  return base.endsWith('/v1') && path.startsWith('/v1/') ? `${base}${path.slice(3)}` : `${base}${path}`
}

async function drainFailedGatewayBody(
  body: UpstreamForwardResponse['body'],
  attemptController: AbortController
): Promise<void> {
  if (Buffer.isBuffer(body)) {
    return
  }
  const drain = async (): Promise<void> => {
    let bytes = 0
    for await (const chunk of body) {
      bytes += chunk.byteLength
      if (attemptController.signal.aborted || bytes >= 64 * 1024) {
        attemptController.abort()
        break
      }
    }
  }
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timeout = setTimeout(() => {
      attemptController.abort()
      resolve()
    }, 250)
  })
  try {
    await Promise.race([drain(), deadline])
  } catch {
    attemptController.abort()
  } finally {
    clearTimeout(timeout)
  }
}

async function forwardWithHeadersTimeout(
  forwardFn: UpstreamForwardFn,
  args: Parameters<UpstreamForwardFn>[0] & { signal: AbortSignal },
  attemptController: AbortController,
  timeoutMs: number
): Promise<UpstreamForwardResponse> {
  const { signal } = args
  signal.throwIfAborted()
  let onAbort: (() => void) | undefined
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  const timeout = setTimeout(
    () => attemptController.abort(new Error('upstream_headers_timeout')),
    timeoutMs
  )
  try {
    const response = Promise.resolve()
      .then(() => {
        signal.throwIfAborted()
        return forwardFn(args)
      })
      .then((upstreamResp) => {
        if (signal.aborted) {
          void drainFailedGatewayBody(upstreamResp.body, attemptController)
          signal.throwIfAborted()
        }
        return upstreamResp
      })
    return await Promise.race([response, aborted])
  } catch (error) {
    attemptController.abort()
    throw error
  } finally {
    clearTimeout(timeout)
    if (onAbort) {
      signal.removeEventListener('abort', onAbort)
    }
  }
}

const ALLOWED_AI_ENDPOINTS = new Set([
  'POST /v1/chat/completions',
  'POST /chat/completions',
  'POST /v1/responses',
  'POST /responses',
  'POST /v1/embeddings',
  'POST /embeddings',
  'POST /v1/completions',
  'POST /completions',
  'GET /v1/models',
  'GET /models'
])

/**
 * P1-5: Strictly whitelist inference endpoints only; blocks path traversal (`..`, `%2e`)
 * and prevents leveraging the company master key against New API `/api/*` admin routes.
 */
export function validateAiProxyEndpoint(
  method: string | undefined,
  rawUrl: string | undefined
): { ok: true; normalizedPath: string } | { ok: false; reason: string } {
  const upperMethod = (method || 'POST').toUpperCase()
  const urlStr = String(rawUrl || '')
  if (!urlStr || !urlStr.startsWith('/') || urlStr.includes('\0')) {
    return { ok: false, reason: 'invalid_path' }
  }
  const qIdx = urlStr.indexOf('?')
  const pathOnly = qIdx >= 0 ? urlStr.slice(0, qIdx) : urlStr
  if (pathOnly.includes('..') || /%2e|%2f|\\|\0/i.test(pathOnly)) {
    return { ok: false, reason: 'path_traversal_forbidden' }
  }
  if (!ALLOWED_AI_ENDPOINTS.has(`${upperMethod} ${pathOnly}`)) {
    return { ok: false, reason: 'forbidden_ai_endpoint' }
  }
  return { ok: true, normalizedPath: urlStr }
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_PROXY_BODY_BYTES) {
      throw new Error('payload_too_large')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

function toAsyncIterable(body: AsyncIterable<Uint8Array> | Buffer): AsyncIterable<Uint8Array> {
  if (Buffer.isBuffer(body)) {
    return (async function* () {
      if (body.length > 0) {
        yield body
      }
    })()
  }
  return body
}

async function collectBody(body: AsyncIterable<Uint8Array> | Buffer): Promise<Buffer> {
  if (Buffer.isBuffer(body)) {
    return body
  }
  const chunks: Buffer[] = []
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeModelTierRoutes(
  routes: Record<string, string[]> | undefined
): Record<string, string[]> {
  if (!routes) {
    return cloneDefaultModelTierRoutes()
  }
  const normalized: Record<string, string[]> = {}
  for (const [rawKey, rawValue] of Object.entries(routes)) {
    const key = rawKey.trim()
    if (!key || !Array.isArray(rawValue)) {
      continue
    }
    const seen = new Set<string>()
    const deduped: string[] = []
    for (const item of rawValue) {
      if (typeof item !== 'string') {
        continue
      }
      const trimmed = item.trim()
      if (trimmed.length === 0 || seen.has(trimmed)) {
        continue
      }
      seen.add(trimmed)
      deduped.push(trimmed)
    }
    if (deduped.length > 0) {
      normalized[key] = deduped
    }
  }
  return normalized
}

function classifyUsageModelTier(
  requestedModel: string | undefined,
  modelTierRoutes: Record<string, string[]>
): UsageModelTier {
  const model = requestedModel?.trim()
  if (!model) {
    return 'other'
  }
  const tiers = ['simple', 'pro', 'ultra'] as const
  for (const tier of tiers) {
    if (model === `guanlan-${tier}`) {
      return tier
    }
  }
  return tiers.find((tier) => modelTierRoutes[`guanlan-${tier}`]?.includes(model)) ?? 'other'
}

function isResponsesEndpoint(normalizedPath: string): boolean {
  const qIdx = normalizedPath.indexOf('?')
  const pathOnly = qIdx >= 0 ? normalizedPath.slice(0, qIdx) : normalizedPath
  return pathOnly === '/v1/responses' || pathOnly === '/responses'
}

function injectStreamUsageOption(
  body: Buffer,
  contentType: string | undefined,
  normalizedPath: string
): Buffer {
  if (body.length === 0 || isResponsesEndpoint(normalizedPath)) {
    return body
  }
  if (contentType && !contentType.toLowerCase().includes('json')) {
    return body
  }
  try {
    const parsed = JSON.parse(body.toString('utf8')) as Record<string, unknown>
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.stream === true) {
      const existing =
        parsed.stream_options &&
        typeof parsed.stream_options === 'object' &&
        !Array.isArray(parsed.stream_options)
          ? (parsed.stream_options as Record<string, unknown>)
          : {}
      parsed.stream_options = { ...existing, include_usage: true }
      return Buffer.from(JSON.stringify(parsed), 'utf8')
    }
  } catch {
    // Non-JSON body: pass through untouched.
  }
  return body
}

export type ParsedUpstreamUsage = {
  promptTokens: number
  cachedTokens: number
  completionTokens: number
  totalTokens: number
  responseModel?: string
}

function readNonNegativeNumber(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

export function extractDetailedUsageFromObject(obj: unknown): ParsedUpstreamUsage | null {
  if (!obj || typeof obj !== 'object') {
    return null
  }
  const root = obj as Record<string, unknown>
  const responseObj = isPlainJsonObject(root.response) ? root.response : null
  const messageObj = isPlainJsonObject(root.message) ? root.message : null
  const rawUsage = root.usage ?? responseObj?.usage ?? messageObj?.usage
  if (!isPlainJsonObject(rawUsage)) {
    return null
  }
  const promptTokens = readNonNegativeNumber(rawUsage.prompt_tokens ?? rawUsage.input_tokens)
  const completionTokens = readNonNegativeNumber(
    rawUsage.completion_tokens ?? rawUsage.output_tokens
  )
  const promptDetails = isPlainJsonObject(rawUsage.prompt_tokens_details)
    ? rawUsage.prompt_tokens_details
    : isPlainJsonObject(rawUsage.input_tokens_details)
      ? rawUsage.input_tokens_details
      : null
  const cachedTokens = readNonNegativeNumber(
    promptDetails?.cached_tokens ??
      rawUsage.cache_read_input_tokens ??
      rawUsage.prompt_cache_hit_tokens ??
      rawUsage.cacheReadInputTokensCompatible
  )
  const rawTotal = readNonNegativeNumber(rawUsage.total_tokens)
  const totalTokens = rawTotal > 0 ? rawTotal : promptTokens + completionTokens
  if (totalTokens <= 0 && promptTokens <= 0 && completionTokens <= 0) {
    return null
  }
  const modelVal =
    typeof root.model === 'string'
      ? root.model
      : typeof responseObj?.model === 'string'
        ? responseObj.model
        : typeof messageObj?.model === 'string'
          ? messageObj.model
          : undefined
  return {
    promptTokens: promptTokens > 0 ? promptTokens : completionTokens > 0 ? 0 : totalTokens,
    cachedTokens,
    completionTokens,
    totalTokens,
    ...(modelVal ? { responseModel: modelVal } : {})
  }
}

function mergeDetailedUsage(
  current: ParsedUpstreamUsage | null,
  incoming: ParsedUpstreamUsage | null
): ParsedUpstreamUsage | null {
  if (!incoming) {
    return current
  }
  if (!current) {
    return { ...incoming }
  }
  const promptTokens = incoming.promptTokens > 0 ? incoming.promptTokens : current.promptTokens
  const cachedTokens = incoming.cachedTokens > 0 ? incoming.cachedTokens : current.cachedTokens
  const completionTokens =
    incoming.completionTokens > 0 ? incoming.completionTokens : current.completionTokens
  const totalTokens = Math.max(
    incoming.totalTokens,
    current.totalTokens,
    promptTokens + completionTokens
  )
  return {
    promptTokens,
    cachedTokens,
    completionTokens,
    totalTokens,
    responseModel: incoming.responseModel ?? current.responseModel
  }
}

function extractUsageFromSseFrame(frame: string): ParsedUpstreamUsage | null {
  let found: ParsedUpstreamUsage | null = null
  for (const rawLine of frame.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.startsWith('data:')) {
      continue
    }
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') {
      continue
    }
    try {
      const parsed = JSON.parse(payload) as unknown
      found = mergeDetailedUsage(found, extractDetailedUsageFromObject(parsed))
    } catch {
      // Ignore partial/non-JSON SSE lines.
    }
  }
  return found
}

function sanitizeStickyToken(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32)
}

function extractStaticPrefixForCacheKey(parsed: Record<string, unknown>): string {
  const parts: string[] = []
  if (typeof parsed.instructions === 'string' && parsed.instructions.trim().length > 0) {
    parts.push(parsed.instructions.trim().slice(0, 2048))
  }
  if (Array.isArray(parsed.messages)) {
    for (const msg of parsed.messages) {
      if (!isPlainJsonObject(msg)) {
        continue
      }
      const role = typeof msg.role === 'string' ? msg.role.trim().toLowerCase() : ''
      if (role !== 'system' && role !== 'developer') {
        break
      }
      const content =
        typeof msg.content === 'string'
          ? msg.content
          : Array.isArray(msg.content)
            ? JSON.stringify(msg.content)
            : ''
      if (content) {
        parts.push(`${role}:${content.slice(0, 2048)}`)
      }
    }
  }
  if (Array.isArray(parsed.input)) {
    for (const item of parsed.input) {
      if (!isPlainJsonObject(item)) {
        continue
      }
      const role = typeof item.role === 'string' ? item.role.trim().toLowerCase() : ''
      if (role !== 'system' && role !== 'developer') {
        break
      }
      parts.push(`${role}:${JSON.stringify(item.content ?? '').slice(0, 2048)}`)
    }
  }
  return parts.join('\n')
}

function isCacheStickyEndpoint(normalizedPath: string): boolean {
  const qIdx = normalizedPath.indexOf('?')
  const pathOnly = qIdx >= 0 ? normalizedPath.slice(0, qIdx) : normalizedPath
  return (
    pathOnly === '/v1/chat/completions' ||
    pathOnly === '/chat/completions' ||
    pathOnly === '/v1/responses' ||
    pathOnly === '/responses'
  )
}

function deriveStickySessionKey(args: {
  reqHeaders: IncomingMessage['headers']
  parsedBody: Record<string, unknown> | null
  user: FengshenUserContext
  requestedModel?: string
}): string {
  const slug = sanitizeStickyToken(args.user.tenantSlug) || 't'
  const basePrefix = `gl_${slug}_u${args.user.userId}`
  const headerCandidates = [
    args.reqHeaders['x-session-id'],
    args.reqHeaders['x-conversation-id'],
    args.reqHeaders['x-opencode-session-id'],
    args.reqHeaders['x-request-session-id']
  ]
  for (const raw of headerCandidates) {
    const val = Array.isArray(raw) ? raw[0] : raw
    if (typeof val === 'string' && val.trim().length > 0) {
      const cleaned = sanitizeStickyToken(val.trim())
      if (cleaned) {
        return `${basePrefix}_${cleaned}`.slice(0, 64)
      }
    }
  }
  const body = args.parsedBody
  if (body) {
    if (typeof body.prompt_cache_key === 'string' && body.prompt_cache_key.trim().length > 0) {
      return body.prompt_cache_key.trim().slice(0, 64)
    }
    const meta = isPlainJsonObject(body.metadata) ? body.metadata : null
    const metaSession = meta?.session_id ?? meta?.conversation_id
    if (typeof metaSession === 'string' && metaSession.trim().length > 0) {
      const cleaned = sanitizeStickyToken(metaSession.trim())
      if (cleaned) {
        return `${basePrefix}_${cleaned}`.slice(0, 64)
      }
    }
    const staticPrefix = extractStaticPrefixForCacheKey(body)
    const digest = createHash('sha256')
      .update(`${basePrefix}|${args.requestedModel ?? ''}|${staticPrefix}`, 'utf8')
      .digest('hex')
      .slice(0, 16)
    return `${basePrefix}_${digest}`.slice(0, 64)
  }
  return basePrefix.slice(0, 64)
}

async function defaultUpstreamForward(args: {
  upstreamUrl: string
  method: string
  headers: Record<string, string>
  body: Buffer
  signal?: AbortSignal
}): Promise<UpstreamForwardResponse> {
  const resp = await fetch(args.upstreamUrl, {
    method: args.method,
    headers: args.headers,
    body: args.method === 'GET' || args.method === 'HEAD' ? undefined : new Uint8Array(args.body),
    signal: args.signal
  })
  const outHeaders: Record<string, string> = {}
  const ct = resp.headers.get('content-type')
  if (ct) {
    outHeaders['content-type'] = ct
  }
  const streamBody: AsyncIterable<Uint8Array> = resp.body
    ? (resp.body as unknown as AsyncIterable<Uint8Array>)
    : (async function* () {})()
  return { status: resp.status, headers: outHeaders, body: streamBody }
}

/**
 * R2 Per-User Local AI Metering Proxy inside `orcad`.
 *
 * Security & streaming invariants:
 * - The real company master key (`ORCA_TENANT_AI_KEY`) NEVER enters any Agent child process env.
 * - Child processes only receive a short-lived opaque local token (`fs_local_...`) and this
 *   proxy's local BaseURL / Unix socket path.
 * - Validates token, revalidates active status (<=30s cache), enforces per-user daily token
 *   soft limits, injects the real master key ONLY on the upstream New API request
 *   (default `http://127.0.0.1:3010/v1`), streams SSE chunks token-by-token with
 *   `stream_options.include_usage: true`, and meters usage even on mid-stream client disconnect.
 */
export class LocalAiMeteringProxy {
  private tcpServer: Server | null = null
  private udsServer: Server | null = null
  private boundPort = 0
  private boundSocketPath: string | null = null
  private readonly tokens = new Map<string, LocalProxyTokenRecord>()
  private readonly lastAutoRouteByUser = new Map<number, LastAutoRouteRecord>()
  private readonly modelTierRoutes: Record<string, string[]>
  private readonly modelComputeRates: ModelComputeRateConfig
  private readonly tierRoundRobinIndex = new Map<string, number>()
  private readonly fallbackUpstreamBaseUrl: string
  private readonly failoverCooldownMs: number
  private readonly connectTimeoutMs: number
  private readonly failoverFailureThreshold: number
  private primaryConsecutiveFailures = 0
  private primaryCooldownUntilMs = 0
  private failoverSwitchCount = 0
  private primaryRecoveryCount = 0

  constructor(
    private readonly options: {
      tenantAiKey: string
      upstreamBaseUrl: string
      fallbackUpstreamBaseUrl?: string
      fallbackTenantAiKey?: string
      failoverCooldownMs?: number
      connectTimeoutMs?: number
      failoverFailureThreshold?: number
      quotaGuard: DailyTokenQuotaGuard
      checkUserActive?: ActiveStatusChecker
      upstreamForward?: UpstreamForwardFn
      tokenTtlMs?: number
      nowFn?: () => number
      modelTierRoutes?: Record<string, string[]>
      modelComputeRates?: ModelComputeRateConfig
    }
  ) {
    this.modelTierRoutes = normalizeModelTierRoutes(options.modelTierRoutes)
    this.modelComputeRates = options.modelComputeRates ?? cloneDefaultModelComputeRates()
    this.fallbackUpstreamBaseUrl = options.fallbackUpstreamBaseUrl?.trim() ?? ''
    this.failoverCooldownMs = clampInteger(options.failoverCooldownMs, 60_000, 5_000, 600_000)
    this.connectTimeoutMs = clampInteger(options.connectTimeoutMs, 15_000, 2_000, 120_000)
    this.failoverFailureThreshold = clampInteger(
      options.failoverFailureThreshold,
      2,
      1,
      Number.MAX_SAFE_INTEGER
    )
  }

  getUpstreamHealth(): UpstreamGatewayHealth {
    const hasFallback = Boolean(this.fallbackUpstreamBaseUrl)
    const primaryCooldownRemainingMs = Math.max(0, this.primaryCooldownUntilMs - this.now())
    return {
      hasFallback,
      activeGateway: hasFallback && primaryCooldownRemainingMs > 0 ? 'fallback' : 'primary',
      primaryConsecutiveFailures: this.primaryConsecutiveFailures,
      primaryCooldownRemainingMs,
      failoverSwitchCount: this.failoverSwitchCount,
      primaryRecoveryCount: this.primaryRecoveryCount
    }
  }

  private recordPrimaryFailure(primaryWasInCooldown: boolean): void {
    this.primaryConsecutiveFailures += 1
    if (primaryWasInCooldown || this.primaryConsecutiveFailures >= this.failoverFailureThreshold) {
      this.primaryCooldownUntilMs = this.now() + this.failoverCooldownMs
    }
  }

  private recordPrimaryResponse(): void {
    if (this.primaryConsecutiveFailures > 0 || this.primaryCooldownUntilMs !== 0) {
      this.primaryRecoveryCount += 1
    }
    this.primaryConsecutiveFailures = 0
    this.primaryCooldownUntilMs = 0
  }

  private now(): number {
    return this.options.nowFn ? this.options.nowFn() : Date.now()
  }

  get port(): number {
    return this.boundPort
  }

  get baseUrl(): string {
    return this.boundPort > 0 ? `http://127.0.0.1:${this.boundPort}` : ''
  }

  get socketPath(): string | null {
    return this.boundSocketPath
  }

  /**
   * Mints a short-lived opaque local token strictly bound to `user.userId`.
   * Contains ZERO bits of `tenantAiKey`.
   */
  mintUserToken(user: FengshenUserContext, nowMs = this.now()): LocalProxyTokenRecord {
    const ttlMs = this.options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS
    const token = `fs_local_${randomBytes(24).toString('hex')}`
    const rec: LocalProxyTokenRecord = {
      token,
      user,
      issuedAt: nowMs,
      expiresAt: nowMs + ttlMs
    }
    this.tokens.set(token, rec)
    return rec
  }

  getLastAutoRouteForUser(userId: number): LastAutoRouteRecord | null {
    const record = this.lastAutoRouteByUser.get(userId)
    return record ? { ...record } : null
  }

  revokeUserTokens(userId: number): number {
    this.lastAutoRouteByUser.delete(userId)
    let removed = 0
    for (const [token, rec] of this.tokens.entries()) {
      if (rec.user.userId === userId) {
        this.tokens.delete(token)
        removed += 1
      }
    }
    return removed
  }

  resolveToken(token: string, nowMs = this.now()): LocalProxyTokenRecord | null {
    const rec = this.tokens.get(token)
    if (!rec) {
      return null
    }
    if (rec.expiresAt <= nowMs) {
      this.tokens.delete(token)
      return null
    }
    return rec
  }

  async start(opts?: { port?: number; socketPath?: string }): Promise<{
    port: number
    baseUrl: string
    socketPath: string | null
  }> {
    if (!this.tcpServer) {
      const listenPort = opts?.port ?? 0
      const srv = createServer((req, res) => {
        void this.handleRequest(req, res, false)
      })
      await new Promise<void>((resolveListen, rejectListen) => {
        srv.once('error', rejectListen)
        srv.listen(listenPort, '127.0.0.1', () => {
          srv.off('error', rejectListen)
          resolveListen()
        })
      })
      const addr = srv.address()
      this.boundPort = typeof addr === 'object' && addr ? addr.port : listenPort
      this.tcpServer = srv
    }

    if (opts?.socketPath && process.platform !== 'win32' && !this.udsServer) {
      mkdirSync(dirname(opts.socketPath), { recursive: true, mode: 0o700 })
      if (existsSync(opts.socketPath)) {
        try {
          unlinkSync(opts.socketPath)
        } catch {
          // Ignore stale socket cleanup race.
        }
      }
      const uds = createServer((req, res) => {
        void this.handleRequest(req, res, true)
      })
      await new Promise<void>((resolveListen, rejectListen) => {
        uds.once('error', rejectListen)
        uds.listen(opts.socketPath, () => {
          uds.off('error', rejectListen)
          resolveListen()
        })
      })
      try {
        chmodSync(opts.socketPath, 0o600)
      } catch {
        // Best-effort.
      }
      this.boundSocketPath = opts.socketPath
      this.udsServer = uds
    }

    return { port: this.boundPort, baseUrl: this.baseUrl, socketPath: this.boundSocketPath }
  }

  async stop(): Promise<void> {
    const servers = [this.tcpServer, this.udsServer]
    this.tcpServer = null
    this.udsServer = null
    this.boundPort = 0
    const sock = this.boundSocketPath
    this.boundSocketPath = null
    for (const srv of servers) {
      if (!srv) {
        continue
      }
      await new Promise<void>((resolveClose) => srv.close(() => resolveClose()))
    }
    if (sock && existsSync(sock)) {
      try {
        unlinkSync(sock)
      } catch {
        // Ignore.
      }
    }
  }

  private prepareTierAttempts(
    forwardBody: Buffer,
    contentType: string | undefined,
    reqHeaders: IncomingMessage['headers'],
    user: FengshenUserContext,
    normalizedPath: string
  ): {
    attempts: TierCandidateAttempt[]
    tier: UsageModelTier
    stickySessionId: string
    autoRouted: boolean
    resolvedTier?: GuanlanResolvedTier
    routeReason?: string
  } {
    const fallback = {
      attempts: [{ body: forwardBody, tier: 'other' as const }],
      tier: 'other' as const,
      stickySessionId: deriveStickySessionKey({ reqHeaders, parsedBody: null, user }),
      autoRouted: false,
      routeReason: 'manual'
    }
    if (forwardBody.length === 0 || (contentType && !contentType.toLowerCase().includes('json'))) {
      return fallback
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(forwardBody.toString('utf8'))
    } catch {
      return fallback
    }
    if (!isPlainJsonObject(parsed) || typeof parsed.model !== 'string') {
      return fallback
    }
    const tierKey = parsed.model.trim()
    const decision = isGuanlanAutoModel(tierKey) ? resolveGuanlanAutoModel(parsed) : null
    const tier = decision?.tier ?? classifyUsageModelTier(tierKey, this.modelTierRoutes)
    const sessionKey = deriveStickySessionKey({
      reqHeaders,
      parsedBody: parsed,
      user,
      requestedModel: decision?.targetModelKey ?? tierKey
    })
    const stickySessionId = decision
      ? `gl_${createHash('sha256')
          .update(JSON.stringify([user.tenantSlug, user.userId, decision.targetModelKey, sessionKey]))
          .digest('hex')
          .slice(0, 32)}`
      : sessionKey
    if (isCacheStickyEndpoint(normalizedPath)) {
      sanitizeInferencePayloadToolOutputs(parsed)
      const slug = sanitizeStickyToken(user.tenantSlug) || 't'
      const responsesApi = isResponsesEndpoint(normalizedPath)
      if (!responsesApi && (typeof parsed.user !== 'string' || parsed.user.trim().length === 0)) {
        parsed.user = `gl_${slug}_u${user.userId}`.slice(0, 64)
      }
      if (
        decision ||
        typeof parsed.prompt_cache_key !== 'string' ||
        parsed.prompt_cache_key.trim().length === 0
      ) {
        parsed.prompt_cache_key = stickySessionId
      }
      if (
        responsesApi &&
        typeof parsed.instructions === 'string' &&
        parsed.instructions.trim().length > 0
      ) {
        const devMsg = { role: 'developer', content: parsed.instructions }
        if (Array.isArray(parsed.input)) {
          parsed.input = [devMsg, ...parsed.input]
        } else if (typeof parsed.input === 'string' && parsed.input.length > 0) {
          parsed.input = [devMsg, { role: 'user', content: parsed.input }]
        } else if (parsed.input === undefined || parsed.input === null) {
          parsed.input = [devMsg]
        }
        delete parsed.instructions
      }
    }
    const modelPools = decision
      ? GUANLAN_TIER_DEGRADATION_ORDER[decision.tier].map((tier) => ({
          modelKey: tierToModelKey(tier),
          tier
        }))
      : [{ modelKey: tierKey, tier }]
    const attempts: TierCandidateAttempt[] = []
    const seenModels = new Set<string>()
    for (const pool of modelPools) {
      const candidates = this.modelTierRoutes[pool.modelKey]
      if (!candidates || candidates.length === 0) {
        continue
      }
      const startIdx = this.tierRoundRobinIndex.get(pool.modelKey) ?? 0
      this.tierRoundRobinIndex.set(pool.modelKey, (startIdx + 1) % candidates.length)
      for (let i = 0; i < candidates.length; i += 1) {
        const model = candidates[(startIdx + i) % candidates.length]
        if (typeof model !== 'string' || (decision && seenModels.has(model))) {
          continue
        }
        seenModels.add(model)
        parsed.model = model
        attempts.push({ body: Buffer.from(JSON.stringify(parsed), 'utf8'), model, tier: pool.tier })
      }
    }
    if (decision) {
      return {
        attempts,
        tier,
        stickySessionId,
        autoRouted: true,
        resolvedTier: decision.tier,
        routeReason: decision.reason
      }
    }
    if (attempts.length === 0) {
      attempts.push({ body: Buffer.from(JSON.stringify(parsed), 'utf8'), model: tierKey, tier })
    }
    return { attempts, tier, stickySessionId, autoRouted: false, routeReason: 'manual' }
  }

  private async authenticateAndPrepareRequest(
    req: IncomingMessage,
    res: ServerResponse,
    isUnixSocket: boolean
  ): Promise<{ rec: LocalProxyTokenRecord; normalizedPath: string; rawBody: Buffer } | null> {
    if (!isUnixSocket) {
      const remote = req.socket.remoteAddress || ''
      if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
        sendJson(res, 403, { ok: false, error: 'loopback_only' })
        return null
      }
    }

    const authHeader = String(req.headers.authorization || '').trim()
    const match = /^Bearer\s+(.+)$/i.exec(authHeader)
    const token = match ? match[1].trim() : ''
    const nowMs = this.now()
    const rec = token ? this.resolveToken(token, nowMs) : null
    if (!rec) {
      sendJson(res, 401, {
        ok: false,
        code: 'invalid_local_token',
        error: '本地模型代理令牌无效或已过期。'
      })
      return null
    }

    // 1. Active status revalidation (<=30s cache) + P0-D sliding TTL renewal for long-lived session servers
    if (this.options.checkUserActive) {
      const status = await this.options.checkUserActive(rec.user)
      if (!status.active) {
        if (isTransientRevalidationFailureReason(status.reason)) {
          sendJson(res, 503, {
            ok: false,
            code: 'service_unavailable',
            reason: status.reason,
            error: '身份状态核验服务短暂不可用，请稍后重试。'
          })
          return null
        }
        this.revokeUserTokens(rec.user.userId)
        sendJson(res, 403, {
          ok: false,
          code: 'user_deactivated',
          error: '该员工账号已停用，AI 模型调用已立即中断。'
        })
        return null
      }
    }
    if (this.tokens.get(token) === rec) {
      rec.expiresAt = this.now() + (this.options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS)
    }

    const capCheck = this.options.quotaGuard.checkCanConsume(rec.user, new Date(this.now()))
    if (!capCheck.allowed) {
      const companyExhausted = capCheck.reason === 'company_monthly_quota_exceeded'
      sendJson(res, companyExhausted ? 402 : 429, {
        ok: false,
        code: companyExhausted ? 'company_quota_exhausted' : 'daily_token_cap_exceeded',
        error: capCheck.message
      })
      return null
    }

    const endpointCheck = validateAiProxyEndpoint(req.method, req.url)
    if (!endpointCheck.ok) {
      sendJson(res, 403, {
        ok: false,
        code: 'forbidden_ai_endpoint',
        reason: endpointCheck.reason,
        error: '仅允许调用模型推理白名单接口。'
      })
      return null
    }

    if (!this.options.tenantAiKey) {
      sendJson(res, 503, {
        ok: false,
        code: 'upstream_key_missing',
        error: '企业 AI 算力凭证未配置。'
      })
      return null
    }

    let rawBody: Buffer
    try {
      rawBody = await readBody(req)
    } catch {
      sendJson(res, 413, { ok: false, error: 'payload_too_large' })
      return null
    }

    return { rec, normalizedPath: endpointCheck.normalizedPath, rawBody }
  }

  private async streamOrSendUpstreamResponse(
    res: ServerResponse,
    upstreamResp: UpstreamForwardResponse,
    upstreamContentType: string,
    abortController: AbortController,
    meter: {
      receivedBytes: number
      latestUsageTokens: number
      latestUsage: ParsedUpstreamUsage | null
    },
    recordUsageOnce: (forceEstimate?: boolean) => void,
    extraHeaders?: Record<string, string>
  ): Promise<void> {
    const successful = upstreamResp.status >= 200 && upstreamResp.status < 300
    // 2xx SSE streaming path: forward chunk-by-chunk immediately & parse usage frames
    if (successful && upstreamContentType.toLowerCase().includes('text/event-stream')) {
      res.writeHead(upstreamResp.status, {
        'Content-Type': upstreamContentType,
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
        ...extraHeaders
      })
      const decoder = new TextDecoder('utf-8')
      let sseBuffer = ''
      for await (const rawChunk of toAsyncIterable(upstreamResp.body)) {
        if (abortController.signal.aborted || res.destroyed) {
          break
        }
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
        meter.receivedBytes += chunk.byteLength
        res.write(chunk)
        sseBuffer += decoder.decode(chunk, { stream: true })
        const parts = sseBuffer.split(/\r?\n\r?\n/)
        sseBuffer = parts.pop() ?? ''
        for (const frame of parts) {
          const parsedUsage = extractUsageFromSseFrame(frame)
          if (parsedUsage) {
            meter.latestUsage = mergeDetailedUsage(meter.latestUsage, parsedUsage)
            meter.latestUsageTokens = meter.latestUsage?.totalTokens ?? meter.latestUsageTokens
          }
        }
      }
      sseBuffer += decoder.decode()
      if (sseBuffer.trim()) {
        const tailUsage = extractUsageFromSseFrame(sseBuffer)
        if (tailUsage) {
          meter.latestUsage = mergeDetailedUsage(meter.latestUsage, tailUsage)
          meter.latestUsageTokens = meter.latestUsage?.totalTokens ?? meter.latestUsageTokens
        }
      }
      if (!res.writableEnded) {
        res.end()
      }
      recordUsageOnce(true)
      return
    }

    // Non-streaming (JSON or non-2xx) path
    const bodyBuf = await collectBody(upstreamResp.body)
    meter.receivedBytes = bodyBuf.byteLength
    if (successful) {
      try {
        const parsed: unknown = JSON.parse(bodyBuf.toString('utf8'))
        const detailed = extractDetailedUsageFromObject(parsed)
        if (detailed) {
          meter.latestUsage = mergeDetailedUsage(meter.latestUsage, detailed)
          meter.latestUsageTokens = meter.latestUsage?.totalTokens ?? 0
        }
      } catch {
        // Non-JSON 2xx fallback
      }
      recordUsageOnce(true)
    }

    res.writeHead(upstreamResp.status, {
      'Content-Type': upstreamContentType,
      'Content-Length': String(bodyBuf.length),
      'Cache-Control': 'no-store',
      ...(successful ? extraHeaders : undefined)
    })
    res.end(bodyBuf)
  }

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    isUnixSocket: boolean
  ): Promise<void> {
    const prepared = await this.authenticateAndPrepareRequest(req, res, isUnixSocket)
    if (!prepared) {
      return
    }
    const { rec, normalizedPath, rawBody } = prepared

    const contentType =
      typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
    const forwardBody = injectStreamUsageOption(rawBody, contentType, normalizedPath)
    const {
      attempts: candidateAttempts,
      tier: requestTier,
      stickySessionId,
      autoRouted,
      resolvedTier,
      routeReason
    } = this.prepareTierAttempts(forwardBody, contentType, req.headers, rec.user, normalizedPath)
    if (candidateAttempts.length === 0) {
      sendJson(res, 503, {
        ok: false,
        code: 'auto_model_unavailable',
        error: '自动路由没有可用的模型。'
      })
      return
    }
    let activeForwardBody = forwardBody
    let activeTier: UsageModelTier = requestTier
    let activeModelName: string | undefined

    const upstreamUrl = buildUpstreamUrl(this.options.upstreamBaseUrl, normalizedPath)

    const forwardHeaders: Record<string, string> = {
      Authorization: `Bearer ${this.options.tenantAiKey}`,
      'X-Orca-Tenant-Slug': rec.user.tenantSlug,
      'X-Orca-User-Id': String(rec.user.userId),
      'X-Session-Id': stickySessionId
    }
    if (contentType) {
      forwardHeaders['Content-Type'] = contentType
    }

    const abortController = new AbortController()
    const meter: {
      receivedBytes: number
      latestUsageTokens: number
      latestUsage: ParsedUpstreamUsage | null
    } = { receivedBytes: 0, latestUsageTokens: 0, latestUsage: null }
    let usageRecorded = false

    const recordUsageOnce = (forceEstimate = false): void => {
      if (usageRecorded) {
        return
      }
      usageRecorded = true
      const tokens =
        meter.latestUsageTokens > 0
          ? meter.latestUsageTokens
          : forceEstimate
            ? Math.max(1, Math.ceil((activeForwardBody.length + meter.receivedBytes) / 4))
            : 0
      if (tokens > 0) {
        const detailed = meter.latestUsage
        const promptTokens = detailed ? detailed.promptTokens : tokens
        const cachedTokens = detailed ? detailed.cachedTokens : 0
        const completionTokens = detailed ? detailed.completionTokens : 0
        const billingModel = activeModelName ?? detailed?.responseModel
        const points = computeUsagePoints({
          promptTokens,
          cachedTokens,
          completionTokens,
          tier: activeTier,
          model: billingModel,
          rates: this.modelComputeRates
        })
        this.options.quotaGuard.recordUsage(
          rec.user,
          tokens,
          new Date(this.now()),
          activeTier,
          points
        )
      }
    }

    const onClientClose = (): void => {
      if (!res.writableEnded) {
        abortController.abort()
        if (meter.receivedBytes > 0 || meter.latestUsageTokens > 0) {
          recordUsageOnce(true)
        }
      }
    }
    res.once('close', onClientClose)

    const forwardFn = this.options.upstreamForward ?? defaultUpstreamForward
    const clientSignal = abortController.signal
    const canRetry = (): boolean => !res.headersSent && !clientSignal.aborted && !res.destroyed
    const hasFallback = Boolean(this.fallbackUpstreamBaseUrl)
    let useFallback = hasFallback && this.now() < this.primaryCooldownUntilMs

    const forwardCandidate = async (body: Buffer): Promise<UpstreamForwardResponse> => {
      const args = {
        upstreamUrl,
        method: (req.method || 'POST').toUpperCase(),
        headers: forwardHeaders,
        body,
        signal: clientSignal
      }
      if (!hasFallback) {
        return forwardFn(args)
      }

      const forwardGateway = (fallback: boolean, controller: AbortController) =>
        forwardWithHeadersTimeout(
          forwardFn,
          {
            ...args,
            upstreamUrl: fallback
              ? buildUpstreamUrl(this.fallbackUpstreamBaseUrl, normalizedPath)
              : upstreamUrl,
            headers: fallback
              ? {
                  ...forwardHeaders,
                  Authorization: `Bearer ${this.options.fallbackTenantAiKey || this.options.tenantAiKey}`
                }
              : forwardHeaders,
            signal: AbortSignal.any([clientSignal, controller.signal])
          },
          controller,
          this.connectTimeoutMs
        )

      if (!useFallback) {
        const primaryWasInCooldown = this.primaryCooldownUntilMs !== 0
        const primaryController = new AbortController()
        let primaryResponse: UpstreamForwardResponse | undefined
        try {
          primaryResponse = await forwardGateway(false, primaryController)
        } catch (error) {
          if (!canRetry()) {
            throw error
          }
        }
        if (primaryResponse && !GATEWAY_UNAVAILABLE_STATUSES.has(primaryResponse.status)) {
          this.recordPrimaryResponse()
          return primaryResponse
        }
        if (!canRetry()) {
          primaryController.abort()
          throw new Error('upstream_replay_cancelled')
        }
        this.recordPrimaryFailure(primaryWasInCooldown)
        if (primaryResponse) {
          await drainFailedGatewayBody(primaryResponse.body, primaryController)
          if (!canRetry()) {
            throw new Error('upstream_replay_cancelled')
          }
        }
        this.failoverSwitchCount += 1
        useFallback = true
      }
      return forwardGateway(true, new AbortController())
    }

    try {
      for (let attempt = 0; attempt < candidateAttempts.length; attempt += 1) {
        if (abortController.signal.aborted || res.destroyed) {
          break
        }
        const candidate = candidateAttempts[attempt]
        if (candidate === undefined) {
          break
        }
        const candidateBody = candidate.body
        activeForwardBody = candidateBody
        activeTier = candidate.tier
        activeModelName = candidate.model
        const hasNextCandidate = attempt + 1 < candidateAttempts.length
        let upstreamResp: UpstreamForwardResponse
        try {
          upstreamResp = await forwardCandidate(candidateBody)
        } catch (forwardError) {
          if (hasNextCandidate && canRetry()) {
            continue
          }
          throw forwardError
        }
        if (clientSignal.aborted || res.destroyed) {
          abortController.abort()
          return
        }

        // 402 -> always return friendly Chinese JSON (never stream, never retry)
        if (upstreamResp.status === 402) {
          abortController.abort()
          sendJson(res, 402, {
            ok: false,
            code: 'company_quota_exhausted',
            error: COMPANY_QUOTA_EXHAUSTED_MESSAGE
          })
          return
        }

        // 404 (unavailable/unmapped model) / 429 / 5xx -> drain and auto-switch to the next candidate.
        if (
          (upstreamResp.status === 404 ||
            upstreamResp.status === 429 ||
            upstreamResp.status >= 500) &&
          hasNextCandidate &&
          canRetry()
        ) {
          try {
            await collectBody(upstreamResp.body)
          } catch {
            // Best-effort drain before switching candidate.
          }
          continue
        }

        // Some upstream gateways wrap provider-side tool/model failures (e.g. MPE-001 / upstream_error)
        // in HTTP 400. Inspect small 400 payloads and fail over to the next candidate when applicable.
        if (upstreamResp.status === 400 && hasNextCandidate && canRetry()) {
          const errBuf = await collectBody(upstreamResp.body)
          const errText = errBuf.toString('utf8')
          if (
            errText.includes('"upstream_error"') ||
            errText.includes('MPE-') ||
            errText.includes('模型提供方错误')
          ) {
            continue
          }
          upstreamResp = { ...upstreamResp, body: errBuf }
        }

        const upstreamContentType =
          upstreamResp.headers['content-type'] ||
          upstreamResp.headers['Content-Type'] ||
          'application/json; charset=utf-8'

        let extraHeaders: Record<string, string> | undefined
        if (
          upstreamResp.status >= 200 &&
          upstreamResp.status < 300 &&
          (activeTier === 'simple' || activeTier === 'pro' || activeTier === 'ultra')
        ) {
          extraHeaders = { [GUANLAN_RESOLVED_TIER_HEADER]: activeTier }
          console.info(
            `[guanlan-route] tier=${activeTier} reason=${routeReason ?? 'manual'} auto=${autoRouted}` +
              (resolvedTier && resolvedTier !== activeTier ? ` resolved=${resolvedTier}` : '') +
              ` status=${upstreamResp.status}`
          )
          if (autoRouted && this.tokens.get(rec.token) === rec) {
            this.lastAutoRouteByUser.set(rec.user.userId, {
              tier: activeTier,
              ...(activeModelName ? { model: activeModelName } : {}),
              requestedAt: this.now()
            })
          }
        }
        await this.streamOrSendUpstreamResponse(
          res,
          upstreamResp,
          upstreamContentType,
          abortController,
          meter,
          recordUsageOnce,
          extraHeaders
        )
        return
      }
    } catch {
      if (meter.receivedBytes > 0 || meter.latestUsageTokens > 0) {
        recordUsageOnce(true)
      }
      if (clientSignal.aborted || res.destroyed) {
        return
      }
      if (!res.headersSent) {
        sendJson(res, 502, {
          ok: false,
          code: 'upstream_unreachable',
          error: '模型网关暂时繁忙，请稍后再试。'
        })
      } else if (!res.writableEnded) {
        res.end()
      }
    } finally {
      res.off('close', onClientClose)
    }
  }
}
