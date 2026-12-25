import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import type { DailyTokenQuotaGuard } from './concurrency-and-quota'
import {
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  type FengshenUserContext
} from './types'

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

const DEFAULT_TOKEN_TTL_MS = 2 * 60 * 60_000
const MAX_PROXY_BODY_BYTES = 10 * 1024 * 1024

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

function injectStreamUsageOption(body: Buffer, contentType: string | undefined): Buffer {
  if (body.length === 0) {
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

function extractUsageTokensFromObject(obj: unknown): number {
  if (!obj || typeof obj !== 'object') {
    return 0
  }
  const usage = (obj as { usage?: unknown }).usage
  if (!usage || typeof usage !== 'object') {
    return 0
  }
  const u = usage as { total_tokens?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown }
  const total = Number(u.total_tokens)
  if (Number.isFinite(total) && total > 0) {
    return Math.round(total)
  }
  const sum = Number(u.prompt_tokens || 0) + Number(u.completion_tokens || 0)
  return Number.isFinite(sum) && sum > 0 ? Math.round(sum) : 0
}

function extractUsageFromSseFrame(frame: string): number {
  let found = 0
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
      const tokens = extractUsageTokensFromObject(parsed)
      if (tokens > 0) {
        found = tokens
      }
    } catch {
      // Ignore partial/non-JSON SSE lines.
    }
  }
  return found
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

  constructor(
    private readonly options: {
      tenantAiKey: string
      upstreamBaseUrl: string
      quotaGuard: DailyTokenQuotaGuard
      checkUserActive?: ActiveStatusChecker
      upstreamForward?: UpstreamForwardFn
      tokenTtlMs?: number
      nowFn?: () => number
    }
  ) {}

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

  revokeUserTokens(userId: number): number {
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

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    isUnixSocket: boolean
  ): Promise<void> {
    if (!isUnixSocket) {
      const remote = req.socket.remoteAddress || ''
      if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
        sendJson(res, 403, { ok: false, error: 'loopback_only' })
        return
      }
    }

    const authHeader = String(req.headers.authorization || '').trim()
    const match = /^Bearer\s+(.+)$/i.exec(authHeader)
    const token = match ? match[1].trim() : ''
    const nowMs = this.now()
    const rec = token ? this.resolveToken(token, nowMs) : null
    if (!rec) {
      sendJson(res, 401, { ok: false, code: 'invalid_local_token', error: '本地模型代理令牌无效或已过期。' })
      return
    }

    // 1. Active status revalidation (<=30s cache) + P0-D sliding TTL renewal for long-lived session servers
    if (this.options.checkUserActive) {
      const status = await this.options.checkUserActive(rec.user)
      if (!status.active) {
        this.revokeUserTokens(rec.user.userId)
        sendJson(res, 403, {
          ok: false,
          code: 'user_deactivated',
          error: '该员工账号已停用，AI 模型调用已立即中断。'
        })
        return
      }
    }
    if (this.tokens.get(token) === rec) {
      rec.expiresAt = this.now() + (this.options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS)
    }

    // 2. Per-employee daily token soft cap check BEFORE forwarding to upstream New API
    const capCheck = this.options.quotaGuard.checkCanConsume(rec.user)
    if (!capCheck.allowed) {
      sendJson(res, 429, {
        ok: false,
        code: 'daily_token_cap_exceeded',
        error: capCheck.message
      })
      return
    }

    const endpointCheck = validateAiProxyEndpoint(req.method, req.url)
    if (!endpointCheck.ok) {
      sendJson(res, 403, {
        ok: false,
        code: 'forbidden_ai_endpoint',
        reason: endpointCheck.reason,
        error: '仅允许调用模型推理白名单接口。'
      })
      return
    }

    if (!this.options.tenantAiKey) {
      sendJson(res, 503, { ok: false, code: 'upstream_key_missing', error: '企业 AI 算力凭证未配置。' })
      return
    }

    let rawBody: Buffer
    try {
      rawBody = await readBody(req)
    } catch {
      sendJson(res, 413, { ok: false, error: 'payload_too_large' })
      return
    }

    const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
    const forwardBody = injectStreamUsageOption(rawBody, contentType)

    const base = this.options.upstreamBaseUrl.replace(/\/+$/, '')
    const reqPath = endpointCheck.normalizedPath
    const upstreamUrl =
      base.endsWith('/v1') && reqPath.startsWith('/v1/')
        ? `${base}${reqPath.slice(3)}`
        : `${base}${reqPath}`

    const forwardHeaders: Record<string, string> = {
      Authorization: `Bearer ${this.options.tenantAiKey}`,
      'X-Orca-Tenant-Slug': rec.user.tenantSlug,
      'X-Orca-User-Id': String(rec.user.userId)
    }
    if (contentType) {
      forwardHeaders['Content-Type'] = contentType
    }

    const abortController = new AbortController()
    let usageRecorded = false
    let latestUsageTokens = 0
    let receivedBytes = 0

    const recordUsageOnce = (forceEstimate = false): void => {
      if (usageRecorded) {
        return
      }
      usageRecorded = true
      const tokens =
        latestUsageTokens > 0
          ? latestUsageTokens
          : forceEstimate
            ? Math.max(1, Math.ceil((forwardBody.length + receivedBytes) / 4))
            : 0
      if (tokens > 0) {
        this.options.quotaGuard.recordUsage(rec.user, tokens)
      }
    }

    const onClientClose = (): void => {
      if (!res.writableEnded) {
        abortController.abort()
        if (receivedBytes > 0 || latestUsageTokens > 0) {
          recordUsageOnce(true)
        }
      }
    }
    res.once('close', onClientClose)

    const forwardFn = this.options.upstreamForward ?? defaultUpstreamForward
    try {
      const upstreamResp = await forwardFn({
        upstreamUrl,
        method: (req.method || 'POST').toUpperCase(),
        headers: forwardHeaders,
        body: forwardBody,
        signal: abortController.signal
      })

      // 402 -> always return friendly Chinese JSON (never stream)
      if (upstreamResp.status === 402) {
        abortController.abort()
        sendJson(res, 402, {
          ok: false,
          code: 'company_quota_exhausted',
          error: COMPANY_QUOTA_EXHAUSTED_MESSAGE
        })
        return
      }

      const upstreamContentType =
        upstreamResp.headers['content-type'] ||
        upstreamResp.headers['Content-Type'] ||
        'application/json; charset=utf-8'

      // 2xx SSE streaming path: forward chunk-by-chunk immediately & parse usage frames
      if (
        upstreamResp.status >= 200 &&
        upstreamResp.status < 300 &&
        upstreamContentType.toLowerCase().includes('text/event-stream')
      ) {
        res.writeHead(upstreamResp.status, {
          'Content-Type': upstreamContentType,
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no'
        })
        const decoder = new TextDecoder('utf-8')
        let sseBuffer = ''
        for await (const rawChunk of toAsyncIterable(upstreamResp.body)) {
          if (abortController.signal.aborted || res.destroyed) {
            break
          }
          const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
          receivedBytes += chunk.byteLength
          res.write(chunk)
          sseBuffer += decoder.decode(chunk, { stream: true })
          const parts = sseBuffer.split(/\r?\n\r?\n/)
          sseBuffer = parts.pop() ?? ''
          for (const frame of parts) {
            const parsedTokens = extractUsageFromSseFrame(frame)
            if (parsedTokens > 0) {
              latestUsageTokens = parsedTokens
            }
          }
        }
        sseBuffer += decoder.decode()
        if (sseBuffer.trim()) {
          const tailTokens = extractUsageFromSseFrame(sseBuffer)
          if (tailTokens > 0) {
            latestUsageTokens = tailTokens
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
      receivedBytes = bodyBuf.byteLength
      if (upstreamResp.status >= 200 && upstreamResp.status < 300) {
        try {
          const parsed = JSON.parse(bodyBuf.toString('utf8')) as unknown
          latestUsageTokens = extractUsageTokensFromObject(parsed)
        } catch {
          // Non-JSON 2xx fallback
        }
        recordUsageOnce(true)
      }

      res.writeHead(upstreamResp.status, {
        'Content-Type': upstreamContentType,
        'Content-Length': String(bodyBuf.length),
        'Cache-Control': 'no-store'
      })
      res.end(bodyBuf)
    } catch {
      if (receivedBytes > 0 || latestUsageTokens > 0) {
        recordUsageOnce(true)
      }
      if (!res.headersSent) {
        sendJson(res, 502, { ok: false, code: 'upstream_unreachable', error: '模型网关暂时繁忙，请稍后再试。' })
      } else if (!res.writableEnded) {
        res.end()
      }
    } finally {
      res.off('close', onClientClose)
    }
  }
}
