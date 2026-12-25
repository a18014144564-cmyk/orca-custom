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

export type UpstreamForwardFn = (args: {
  upstreamUrl: string
  method: string
  headers: Record<string, string>
  body: Buffer
}) => Promise<{ status: number; headers: Record<string, string>; body: Buffer }>

const DEFAULT_TOKEN_TTL_MS = 15 * 60_000
const MAX_PROXY_BODY_BYTES = 10 * 1024 * 1024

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

async function defaultUpstreamForward(args: {
  upstreamUrl: string
  method: string
  headers: Record<string, string>
  body: Buffer
}): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  const resp = await fetch(args.upstreamUrl, {
    method: args.method,
    headers: args.headers,
    body: args.method === 'GET' || args.method === 'HEAD' ? undefined : new Uint8Array(args.body)
  })
  const arr = await resp.arrayBuffer()
  const outHeaders: Record<string, string> = {}
  const ct = resp.headers.get('content-type')
  if (ct) {
    outHeaders['content-type'] = ct
  }
  return { status: resp.status, headers: outHeaders, body: Buffer.from(arr) }
}

/**
 * R2 Per-User Local AI Metering Proxy inside `orcad`.
 *
 * Security invariant:
 * - The real company master key (`ORCA_TENANT_AI_KEY`) NEVER enters any Agent child process env.
 * - Child processes only receive a short-lived opaque local token (`fs_local_...`) and this
 *   proxy's local BaseURL / Unix socket path.
 * - This proxy validates the token, checks active status (<=30s revalidation), enforces per-user
 *   daily token soft limits, injects the real master key ONLY on the upstream New API request
 *   (default `http://192.168.31.125:3010`), and meters returned token usage.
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
    }
  ) {}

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
  mintUserToken(user: FengshenUserContext, nowMs = Date.now()): LocalProxyTokenRecord {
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

  resolveToken(token: string, nowMs = Date.now()): LocalProxyTokenRecord | null {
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
    const rec = token ? this.resolveToken(token) : null
    if (!rec) {
      sendJson(res, 401, { ok: false, code: 'invalid_local_token', error: '本地模型代理令牌无效或已过期。' })
      return
    }

    // 1. Active status revalidation (<=30s cache)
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

    if (!this.options.tenantAiKey) {
      sendJson(res, 503, { ok: false, code: 'upstream_key_missing', error: '企业 AI 算力凭证未配置。' })
      return
    }

    let body: Buffer
    try {
      body = await readBody(req)
    } catch {
      sendJson(res, 413, { ok: false, error: 'payload_too_large' })
      return
    }

    const base = this.options.upstreamBaseUrl.replace(/\/+$/, '')
    const reqPath = req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`
    // Avoid duplicating /v1 if upstreamBaseUrl already ends with /v1 and reqPath starts with /v1/
    const upstreamUrl =
      base.endsWith('/v1') && reqPath.startsWith('/v1/')
        ? `${base}${reqPath.slice(3)}`
        : `${base}${reqPath}`

    const forwardHeaders: Record<string, string> = {
      Authorization: `Bearer ${this.options.tenantAiKey}`,
      'X-Orca-Tenant-Slug': rec.user.tenantSlug,
      'X-Orca-User-Id': String(rec.user.userId)
    }
    if (typeof req.headers['content-type'] === 'string') {
      forwardHeaders['Content-Type'] = req.headers['content-type']
    }

    const forwardFn = this.options.upstreamForward ?? defaultUpstreamForward
    try {
      const upstreamResp = await forwardFn({
        upstreamUrl,
        method: (req.method || 'POST').toUpperCase(),
        headers: forwardHeaders,
        body
      })

      if (upstreamResp.status === 402) {
        sendJson(res, 402, {
          ok: false,
          code: 'company_quota_exhausted',
          error: COMPANY_QUOTA_EXHAUSTED_MESSAGE
        })
        return
      }

      // Meter token usage from upstream JSON response (`usage.total_tokens`) or byte estimate
      let usedTokens = 0
      try {
        const parsed = JSON.parse(upstreamResp.body.toString('utf8')) as {
          usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number }
        }
        if (parsed?.usage) {
          usedTokens =
            Number(parsed.usage.total_tokens) ||
            Number(parsed.usage.prompt_tokens || 0) + Number(parsed.usage.completion_tokens || 0)
        }
      } catch {
        // Streaming or non-JSON body: conservative fallback estimate
        if (upstreamResp.status >= 200 && upstreamResp.status < 300) {
          usedTokens = Math.max(1, Math.ceil((body.length + upstreamResp.body.length) / 4))
        }
      }
      if (usedTokens > 0) {
        this.options.quotaGuard.recordUsage(rec.user, usedTokens)
      }

      res.writeHead(upstreamResp.status, {
        'Content-Type': upstreamResp.headers['content-type'] || 'application/json; charset=utf-8',
        'Content-Length': String(upstreamResp.body.length),
        'Cache-Control': 'no-store'
      })
      res.end(upstreamResp.body)
    } catch {
      sendJson(res, 502, { ok: false, code: 'upstream_unreachable', error: '模型网关暂时繁忙，请稍后再试。' })
    }
  }
}
