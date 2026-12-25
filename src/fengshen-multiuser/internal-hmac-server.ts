import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AuthDeviceStore } from './auth-device-store'
import type { DailyTokenQuotaGuard } from './concurrency-and-quota'
import { ensureUserDirectories } from './tenant-directory-router'
import {
  normalizeIncomingUserContext,
  type FengshenUserContext,
  type MultiUserRuntimeConfig
} from './types'

const MAX_SKEW_SECONDS = 60
const NONCE_TTL_MS = 120_000
const MAX_BODY_BYTES = 16_384

export type MintPairingOfferResult = {
  available: true
  pairingUrl: string
  endpoint?: string
  deviceId?: string | null
}

export type InternalServerCallbacks = {
  mintPairingOffer: (address: string) => Promise<MintPairingOfferResult>
  revokeDeviceIds: (deviceIds: readonly string[], reason: string) => Promise<void> | void
  deactivateUser?: (
    userId: number,
    reason: string
  ) =>
    | Promise<{
        revokedDeviceIds: string[]
        revokedProxyTokens: number
        pausedCronJobIds: string[]
        killedProcessCount: number
      }>
    | {
        revokedDeviceIds: string[]
        revokedProxyTokens: number
        pausedCronJobIds: string[]
        killedProcessCount: number
      }
}

export function signHmacHeaders(
  secret: string,
  method: string,
  path: string,
  bodyBytes: Buffer,
  timestamp = Math.floor(Date.now() / 1000),
  nonce = createHash('sha256').update(`${Date.now()}:${Math.random()}`).digest('hex').slice(0, 24)
): Record<string, string> {
  const bodySha256 = createHash('sha256').update(bodyBytes).digest('hex')
  const canonical = `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${bodySha256}`
  const sig = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
  return {
    'X-Orca-Timestamp': String(timestamp),
    'X-Orca-Nonce': nonce,
    'X-Orca-Signature': sig
  }
}

export class NonceReplayCache {
  private readonly seen = new Map<string, number>()

  checkAndRemember(nonce: string, nowMs = Date.now()): boolean {
    this.prune(nowMs)
    if (this.seen.has(nonce)) {
      return false
    }
    this.seen.set(nonce, nowMs + NONCE_TTL_MS)
    return true
  }

  private prune(nowMs: number): void {
    for (const [k, exp] of this.seen.entries()) {
      if (exp <= nowMs) {
        this.seen.delete(k)
      }
    }
  }
}

export function verifyHmacRequest(args: {
  secret: string
  method: string
  path: string
  bodyBytes: Buffer
  headers: IncomingMessage['headers']
  nonceCache?: NonceReplayCache
  nowMs?: number
}): { ok: true } | { ok: false; reason: string } {
  if (!args.secret) {
    return { ok: false, reason: 'missing_secret' }
  }
  const tsRaw = String(args.headers['x-orca-timestamp'] ?? '').trim()
  const nonce = String(args.headers['x-orca-nonce'] ?? '').trim()
  const sigHex = String(args.headers['x-orca-signature'] ?? '')
    .trim()
    .toLowerCase()
  if (!tsRaw || !nonce || !sigHex) {
    return { ok: false, reason: 'missing_headers' }
  }
  const tsVal = Number.parseInt(tsRaw, 10)
  if (!Number.isFinite(tsVal)) {
    return { ok: false, reason: 'invalid_timestamp' }
  }
  const nowMs = args.nowMs ?? Date.now()
  if (Math.abs(nowMs / 1000 - tsVal) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'timestamp_expired' }
  }
  const expected = signHmacHeaders(
    args.secret,
    args.method,
    args.path,
    args.bodyBytes,
    tsVal,
    nonce
  )['X-Orca-Signature']
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(sigHex, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: 'signature_mismatch' }
  }
  if (args.nonceCache && !args.nonceCache.checkAndRemember(nonce, nowMs)) {
    return { ok: false, reason: 'nonce_replayed' }
  }
  return { ok: true }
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
    if (total > MAX_BODY_BYTES) {
      throw new Error('payload_too_large')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

/**
 * Localhost-only (127.0.0.1) HMAC-authenticated internal management server for orcad.
 */
export class FengshenInternalHmacServer {
  private server: Server | null = null
  private readonly nonceCache = new NonceReplayCache()
  private boundPort = 0

  constructor(
    private readonly config: MultiUserRuntimeConfig,
    private readonly deviceStore: AuthDeviceStore,
    private readonly quotaGuard: DailyTokenQuotaGuard,
    private readonly callbacks: InternalServerCallbacks
  ) {}

  get port(): number {
    return this.boundPort
  }

  async start(overridePort?: number): Promise<number> {
    if (this.server) {
      return this.boundPort
    }
    const listenPort = overridePort ?? this.config.internalPort
    const srv = createServer((req, res) => {
      void this.handleRequest(req, res)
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
    this.server = srv
    return this.boundPort
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    this.boundPort = 0
    if (!srv) {
      return
    }
    await new Promise<void>((resolveClose) => {
      srv.close(() => resolveClose())
    })
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const remote = req.socket.remoteAddress || ''
    if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
      sendJson(res, 403, { ok: false, error: 'loopback_only' })
      return
    }
    const method = (req.method || 'GET').toUpperCase()
    const urlPath = (req.url || '/').split('?')[0]

    let bodyBytes: Buffer
    try {
      bodyBytes = await readBody(req)
    } catch {
      sendJson(res, 413, { ok: false, error: 'payload_too_large' })
      return
    }

    const auth = verifyHmacRequest({
      secret: this.config.internalHmacSecret,
      method,
      path: urlPath,
      bodyBytes,
      headers: req.headers,
      nonceCache: this.nonceCache
    })
    if (!auth.ok) {
      sendJson(res, 401, { ok: false, error: auth.reason })
      return
    }

    if (method === 'GET' && urlPath === '/internal/usage-summary') {
      sendJson(res, 200, { ok: true, leaderboard: this.quotaGuard.getDailyLeaderboard() })
      return
    }

    if (method !== 'POST') {
      sendJson(res, 404, { ok: false, error: 'not_found' })
      return
    }

    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(bodyBytes.toString('utf8')) as Record<string, unknown>
      if (!payload || typeof payload !== 'object') {
        throw new Error('bad_json')
      }
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid_json' })
      return
    }

    if (urlPath === '/internal/mint-user-pairing') {
      await this.handleMintUserPairing(payload, res)
      return
    }
    if (urlPath === '/internal/revoke-user') {
      await this.handleRevokeUser(payload, res)
      return
    }
    if (urlPath === '/internal/usage-cap') {
      this.handleSetUsageCap(payload, res)
      return
    }
    sendJson(res, 404, { ok: false, error: 'not_found' })
  }

  private async handleMintUserPairing(
    payload: Record<string, unknown>,
    res: ServerResponse
  ): Promise<void> {
    const userContext = normalizeIncomingUserContext(payload.userContext)
    const pairingAddress = String(payload.pairingAddress ?? '').trim()
    const seatDatabaseUrl = String(payload.seatDatabaseUrl ?? '').trim()
    if (!userContext || !pairingAddress) {
      sendJson(res, 400, { ok: false, error: 'invalid_user_context_or_address' })
      return
    }

    // Ensure employee isolated directory tree exists before pairing completes.
    ensureUserDirectories(this.config.tenantRoot, userContext.userId)

    try {
      const offer = await this.callbacks.mintPairingOffer(pairingAddress)
      const deviceId = offer.deviceId || `u${userContext.userId}-${Date.now()}`
      this.deviceStore.bindDevice({
        deviceId,
        userContext,
        seatDatabaseUrl
      })
      sendJson(res, 200, {
        ok: true,
        pairingUrl: offer.pairingUrl,
        endpoint: offer.endpoint || pairingAddress,
        deviceId
      })
    } catch {
      sendJson(res, 503, { ok: false, error: 'pairing_mint_failed' })
    }
  }

  private async handleRevokeUser(
    payload: Record<string, unknown>,
    res: ServerResponse
  ): Promise<void> {
    const userId = payload.userId
    if (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0) {
      sendJson(res, 400, { ok: false, error: 'invalid_user_id' })
      return
    }
    const reason = String(payload.reason ?? 'user_revoked').trim() || 'user_revoked'
    if (this.callbacks.deactivateUser) {
      const outcome = await this.callbacks.deactivateUser(userId, reason)
      sendJson(res, 200, {
        ok: true,
        userId,
        revokedDeviceIds: outcome.revokedDeviceIds,
        revokedCount: outcome.revokedDeviceIds.length,
        revokedProxyTokens: outcome.revokedProxyTokens,
        pausedCronJobIds: outcome.pausedCronJobIds,
        killedProcessCount: outcome.killedProcessCount
      })
      return
    }
    const revokedDeviceIds = this.deviceStore.revokeUser(userId)
    if (revokedDeviceIds.length > 0) {
      await this.callbacks.revokeDeviceIds(revokedDeviceIds, reason)
    }
    sendJson(res, 200, {
      ok: true,
      userId,
      revokedDeviceIds,
      revokedCount: revokedDeviceIds.length
    })
  }

  private handleSetUsageCap(payload: Record<string, unknown>, res: ServerResponse): void {
    const actor = normalizeIncomingUserContext(payload.actor)
    const targetUserId = payload.targetUserId
    const newCap = payload.dailyTokenCap === null ? null : Number(payload.dailyTokenCap)
    if (
      !actor ||
      typeof targetUserId !== 'number' ||
      !Number.isInteger(targetUserId) ||
      targetUserId <= 0
    ) {
      sendJson(res, 400, { ok: false, error: 'invalid_params' })
      return
    }
    try {
      this.quotaGuard.setUserDailyCap(actor as FengshenUserContext, targetUserId, newCap)
      sendJson(res, 200, { ok: true, targetUserId, dailyTokenCap: newCap })
    } catch (error) {
      sendJson(res, 403, {
        ok: false,
        error: error instanceof Error ? error.message : 'forbidden'
      })
    }
  }
}
