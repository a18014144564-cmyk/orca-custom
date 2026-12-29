import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import { isTransientRevalidationFailureReason } from './active-user-revalidator'
import {
  CollectionBridgeError,
  canManageCollectionUser,
  diagnoseCollectionLoopback,
  fetchCollectionStatusLoopback,
  performCollectionActionLoopback,
  updateCollectionScheduleLoopback
} from './collection-bridge'
import type { FengshenUserContext } from './types'

export const ALLOWED_SANDBOX_COLLECTION_ACTIONS = [
  'status',
  'diagnose',
  'unlock_and_retry',
  'trigger',
  'update_schedule'
] as const
export type SandboxCollectionAction = (typeof ALLOWED_SANDBOX_COLLECTION_ACTIONS)[number]

const WRITE_ACTIONS = new Set(['unlock_and_retry', 'trigger', 'update_schedule'])
const MAX_BODY_BYTES = 32 * 1024
const IDENTITY_FIELD_NAMES =
  'tenantId tenant_id tenantSlug tenant_slug userId user_id actor username role roles roleCodes role_codes isBoss is_boss isSuperAdmin is_super_admin'
const IDENTITY_FIELDS: ReadonlySet<string> = new Set(IDENTITY_FIELD_NAMES.split(' '))
const MANAGE_DENIED_MSG = '仅企业老板、操盘手或具备采集管理权限的管理员可执行此操作。'
const ACCOUNT_DISABLED_MSG = '该员工账号已停用或无有效权限，当前会话与名下定时任务已自动中断。'

export type CollectionSandboxBridgeOptions = {
  resolveToken: (token: string) => { user: FengshenUserContext } | null
  ensureUserActive: (user: FengshenUserContext) => Promise<{ active: boolean; reason?: string }>
  authGateUrl: string
  hmacSecret: string
  fetchImpl?: typeof fetch
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
function keepClientField(key: string): boolean {
  return !IDENTITY_FIELDS.has(key) && key !== 'action' && key !== 'params'
}
function sendJson(
  res: ServerResponse,
  status: number,
  payload: Record<string, unknown>,
  onFlushed?: () => void
): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  })
  res.end(body, onFlushed)
}
function sendFailure(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  onFlushed?: () => void
): void {
  sendJson(res, status, { ok: false, code, message }, onFlushed)
}
function listenAsync(server: Server, listen: () => void): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.once('listening', () => {
      server.removeListener('error', rejectPromise)
      resolvePromise()
    })
    listen()
  })
}
function closeServer(server: Server): Promise<void> {
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise())
    server.closeAllConnections?.()
  })
}

/**
 * Host-side controlled collection gateway for sandboxed employee agents (方案 A / Subtask 2A).
 * Only the 5 whitelisted actions over loopback TCP + a 0600 Unix socket; identity always comes
 * from the local proxy token (client identity stripped), writes RBAC-guarded, errors sanitized.
 */
export class CollectionSandboxBridgeServer {
  private loopbackServer: Server | null = null
  private udsServer: Server | null = null
  private listenPort = 0
  private listenSocketPath: string | null = null
  constructor(private readonly options: CollectionSandboxBridgeOptions) {}
  get baseUrl(): string {
    return this.listenPort > 0 ? `http://127.0.0.1:${this.listenPort}` : ''
  }
  get port(): number {
    return this.listenPort
  }
  get socketPath(): string | null {
    return this.listenSocketPath
  }
  async start(options?: {
    port?: number
    socketPath?: string
  }): Promise<{ port: number; baseUrl: string; socketPath: string | null }> {
    if (!this.loopbackServer) {
      const server = createServer((req, res) => void this.handleRequest(req, res))
      await listenAsync(server, () => server.listen(options?.port ?? 0, '127.0.0.1'))
      const address = server.address()
      this.listenPort = typeof address === 'object' && address !== null ? address.port : 0
      this.loopbackServer = server
    }
    if (options?.socketPath && process.platform !== 'win32' && !this.udsServer) {
      const socketPath = options.socketPath
      mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 })
      rmSync(socketPath, { force: true })
      const uds = createServer((req, res) => void this.handleRequest(req, res))
      await listenAsync(uds, () => uds.listen(socketPath))
      chmodSync(socketPath, 0o600)
      this.udsServer = uds
      this.listenSocketPath = socketPath
    }
    return { port: this.listenPort, baseUrl: this.baseUrl, socketPath: this.listenSocketPath }
  }
  async stop(): Promise<void> {
    const servers = [this.loopbackServer, this.udsServer].filter((s): s is Server => s !== null)
    const socketPath = this.listenSocketPath
    this.loopbackServer = null
    this.udsServer = null
    this.listenPort = 0
    this.listenSocketPath = null
    await Promise.all(servers.map(closeServer))
    if (socketPath) {
      rmSync(socketPath, { force: true })
    }
  }
  private extractToken(req: IncomingMessage): string | null {
    const auth = req.headers.authorization
    const match = typeof auth === 'string' ? /^Bearer\s+(.+)$/i.exec(auth.trim()) : null
    if (match?.[1]) {
      return match[1].trim()
    }
    const proxyToken = req.headers['x-orca-proxy-token']
    return typeof proxyToken === 'string' && proxyToken.trim() ? proxyToken.trim() : null
  }
  private readBody(req: IncomingMessage): Promise<{ tooLarge: boolean; text: string }> {
    return new Promise((resolvePromise) => {
      const chunks: Buffer[] = []
      let size = 0
      let settled = false
      const settle = (tooLarge: boolean): void => {
        if (settled) {
          return
        }
        settled = true
        resolvePromise({ tooLarge, text: Buffer.concat(chunks).toString('utf8') })
      }
      req.on('data', (chunk: Buffer) => {
        if (settled) {
          return
        }
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          req.pause()
          settle(true)
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => settle(false))
      req.on('error', () => settle(false))
      req.on('aborted', () => settle(false))
    })
  }
  private sendError(res: ServerResponse, error: unknown): void {
    if (res.writableEnded) {
      return
    }
    if (error instanceof CollectionBridgeError) {
      const { code } = error
      const retry = error.retryAfterSeconds
      let status = 400
      if (code.endsWith('_forbidden') || code === 'forbidden') {
        status = 403
      } else if (retry !== undefined || code.includes('cooldown') || code.includes('rate_limit')) {
        status = 429
      } else if (code === 'collection_unavailable' || code === 'service_unavailable') {
        status = 503
      }
      sendJson(res, status, {
        ok: false,
        code,
        message: error.message,
        ...(error.retryAfterSeconds !== undefined && { retryAfterSeconds: error.retryAfterSeconds })
      })
      return
    }
    sendFailure(res, 503, 'collection_unavailable', '暂时无法查看采集服务，请稍后重试。')
  }
  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const path = (req.url ?? '').split('?')[0]
      if (req.method !== 'POST' || path !== '/v1/collection/invoke') {
        sendFailure(res, 404, 'not_found', '接口不存在。')
        return
      }
      const body = await this.readBody(req)
      if (body.tooLarge) {
        sendFailure(res, 413, 'payload_too_large', '请求体过大。', () => req.destroy())
        return
      }
      const token = this.extractToken(req)
      const resolved = token ? this.options.resolveToken(token) : null
      if (!resolved || !resolved.user) {
        sendFailure(res, 401, 'unauthorized', '身份凭证无效或已过期，请重新发起对话。')
        return
      }
      const active = await this.options.ensureUserActive(resolved.user)
      if (active.active !== true) {
        if (isTransientRevalidationFailureReason(active.reason)) {
          sendFailure(res, 503, 'service_unavailable', '身份状态核验服务短暂不可用，请稍后重试。')
        } else {
          sendFailure(res, 401, 'unauthorized', ACCOUNT_DISABLED_MSG)
        }
        return
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(body.text)
      } catch {
        parsed = null
      }
      if (!isPlainObject(parsed)) {
        sendFailure(res, 400, 'invalid_json', '请求参数格式无效。')
        return
      }
      const { action, params, ...rest } = parsed
      const merged: Record<string, unknown> = { ...rest, ...(isPlainObject(params) ? params : {}) }
      const fields = Object.fromEntries(Object.entries(merged).filter(([k]) => keepClientField(k)))
      if (
        typeof action !== 'string' ||
        !(ALLOWED_SANDBOX_COLLECTION_ACTIONS as readonly string[]).includes(action)
      ) {
        sendFailure(res, 400, 'forbidden_collection_action', '不支持该采集操作。')
        return
      }
      const user = resolved.user
      if (WRITE_ACTIONS.has(action) && !canManageCollectionUser(user)) {
        sendFailure(res, 403, 'collection_manage_forbidden', MANAGE_DENIED_MSG)
        return
      }
      const opts = {
        actor: { tenantId: user.tenantId, tenantSlug: user.tenantSlug, userId: user.userId },
        authGateUrl: this.options.authGateUrl,
        hmacSecret: this.options.hmacSecret,
        fetchImpl: this.options.fetchImpl
      }
      let data: unknown
      if (action === 'status') {
        data = await fetchCollectionStatusLoopback(opts)
      } else if (action === 'diagnose') {
        data = await diagnoseCollectionLoopback(opts)
      } else if (action === 'update_schedule') {
        data = await updateCollectionScheduleLoopback({ ...opts, input: fields })
      } else {
        data = await performCollectionActionLoopback({ ...opts, input: { ...fields, action } })
      }
      sendJson(res, 200, { ok: true, action, data })
    } catch (error) {
      this.sendError(res, error)
    }
  }
}
