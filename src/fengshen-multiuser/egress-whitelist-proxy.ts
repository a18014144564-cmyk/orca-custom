import { chmodSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect as netConnect, createServer as createNetServer, isIP, type Server as NetServer, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { DEFAULT_EGRESS_ALLOWLIST_HOSTS } from './types'

// Deliberately excludes oapi.dingtalk.com so HTTPS CONNECT cannot bypass the /robot/send block.
export const DEFAULT_DINGTALK_EGRESS_ALLOWLIST: readonly string[] = [...DEFAULT_EGRESS_ALLOWLIST_HOSTS]

const ALLOWED_EXTERNAL_PORTS = new Set([80, 443])

export type EgressTargetDecision =
  | { allowed: true; reason: 'dingtalk_allowlist' | 'local_ai_proxy'; host: string; port: number }
  | { allowed: false; reason: string; host: string; port: number }

export type ConnectUpstreamFn = (host: string, port: number) => Socket
export type HttpForwardUpstreamFn = (args: {
  targetUrl: string
  method: string
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}) => Promise<{ status: number; headers: Record<string, string>; body: Buffer }>

function normalizeHost(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

/**
 * Strictly evaluates whether an outbound host:port is permitted through the R2 rootless egress proxy.
 *
 * Allowed ONLY:
 *   1. Local AI metering proxy (`127.0.0.1:<localAiProxyPort>`)
 *   2. Exact hostname match in the official DingTalk Open Platform allowlist (ports 80/443 only)
 *
 * Explicitly BLOCKED:
 *   - All raw IPv4/IPv6 addresses (blocks LAN/metadata SSRF like 169.254.169.254, 10.0.0.5)
 *   - Any non-whitelisted domain or spoofed domain (`evil-api.dingtalk.com`, `api.dingtalk.com.evil.com`)
 */
export function evaluateEgressTarget(
  rawHost: string,
  port: number,
  options: {
    allowlistHosts?: readonly string[]
    localAiProxyPort?: number
  } = {}
): EgressTargetDecision {
  const host = normalizeHost(rawHost)
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { allowed: false, reason: 'invalid_target', host, port }
  }

  // 1. Allow local AI metering proxy strictly on its exact loopback port
  if (
    options.localAiProxyPort &&
    options.localAiProxyPort > 0 &&
    (host === '127.0.0.1' || host === 'localhost') &&
    port === options.localAiProxyPort
  ) {
    return { allowed: true, reason: 'local_ai_proxy', host: '127.0.0.1', port }
  }

  // 2. Reject ALL raw IP literals (prevents SSRF to host LAN / New API / cloud metadata)
  if (isIP(host) !== 0 || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { allowed: false, reason: 'raw_ip_or_local_forbidden', host, port }
  }

  if (!ALLOWED_EXTERNAL_PORTS.has(port)) {
    return { allowed: false, reason: 'port_forbidden', host, port }
  }

  const allowSet = new Set(
    (options.allowlistHosts ?? DEFAULT_DINGTALK_EGRESS_ALLOWLIST).map((h) => normalizeHost(h))
  )
  if (allowSet.has(host)) {
    return { allowed: true, reason: 'dingtalk_allowlist', host, port }
  }

  return { allowed: false, reason: 'host_not_in_allowlist', host, port }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 8 * 1024 * 1024) {
      throw new Error('payload_too_large')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

async function defaultHttpForward(args: {
  targetUrl: string
  method: string
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  const cleanHeaders: Record<string, string> = {}
  for (const [k, v] of Object.entries(args.headers)) {
    const low = k.toLowerCase()
    if (low === 'host' || low === 'proxy-connection' || low === 'proxy-authorization' || low === 'connection') {
      continue
    }
    if (typeof v === 'string') {
      cleanHeaders[k] = v
    }
  }
  const resp = await fetch(args.targetUrl, {
    method: args.method,
    headers: cleanHeaders,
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
 * R2 Rootless Sandbox Whitelist Egress Proxy.
 *
 * Works with `bwrap --unshare-net`: child processes have ZERO direct network egress and can
 * ONLY reach this controlled proxy (mounted via Unix Domain Socket into `/run/orca-proxy/egress.sock`
 * or bound to `127.0.0.1` for local tests). Every non-whitelisted host returns HTTP 403.
 */
export class SandboxEgressWhitelistProxy {
  private tcpServer: Server | null = null
  private udsServer: Server | null = null
  private boundPort = 0
  private boundSocketPath: string | null = null
  private readonly allowlistHosts: readonly string[]
  private localAiProxyPort: number | undefined

  constructor(
    private readonly options: {
      allowlistHosts?: readonly string[]
      localAiProxyPort?: number
      connectFn?: ConnectUpstreamFn
      httpForwardFn?: HttpForwardUpstreamFn
    } = {}
  ) {
    this.allowlistHosts = options.allowlistHosts ?? DEFAULT_DINGTALK_EGRESS_ALLOWLIST
    this.localAiProxyPort = options.localAiProxyPort
  }

  setLocalAiProxyPort(port: number | undefined): void {
    this.localAiProxyPort = port
  }

  get port(): number {
    return this.boundPort
  }

  get proxyUrl(): string {
    return this.boundPort > 0 ? `http://127.0.0.1:${this.boundPort}` : ''
  }

  get socketPath(): string | null {
    return this.boundSocketPath
  }

  evaluate(host: string, port: number): EgressTargetDecision {
    return evaluateEgressTarget(host, port, {
      allowlistHosts: this.allowlistHosts,
      localAiProxyPort: this.localAiProxyPort
    })
  }

  private attachHandlers(srv: Server): void {
    srv.on('connect', (req, clientSocket, head) => {
      this.handleConnect(req, clientSocket as Socket, head)
    })
  }

  async start(opts?: { port?: number; socketPath?: string }): Promise<{
    port: number
    proxyUrl: string
    socketPath: string | null
  }> {
    if (!this.tcpServer) {
      const listenPort = opts?.port ?? 0
      const srv = createServer((req, res) => {
        void this.handleHttpForward(req, res)
      })
      this.attachHandlers(srv)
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
          // Ignore stale socket.
        }
      }
      const uds = createServer((req, res) => {
        void this.handleHttpForward(req, res)
      })
      this.attachHandlers(uds)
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

    return { port: this.boundPort, proxyUrl: this.proxyUrl, socketPath: this.boundSocketPath }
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

  private handleConnect(req: IncomingMessage, clientSocket: Socket, head: Buffer): void {
    const authority = String(req.url || '').trim()
    const lastColon = authority.lastIndexOf(':')
    const host = lastColon > 0 ? authority.slice(0, lastColon) : authority
    const port = lastColon > 0 ? Number.parseInt(authority.slice(lastColon + 1), 10) : 443
    const decision = this.evaluate(host, port)
    if (!decision.allowed) {
      clientSocket.write(
        `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nEgress blocked by sandbox allowlist (${decision.reason})\r\n`
      )
      clientSocket.destroy()
      return
    }

    const connectImpl = this.options.connectFn ?? ((h, p) => netConnect(p, h))
    const upstream = connectImpl(decision.host, decision.port)
    upstream.once('connect', () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head && head.length > 0) {
        upstream.write(head)
      }
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    upstream.once('error', () => {
      try {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
      } catch {
        // Ignore.
      }
      clientSocket.destroy()
    })
    clientSocket.once('error', () => {
      upstream.destroy()
    })
  }

  private async handleHttpForward(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawUrl = String(req.url || '').trim()
    let parsed: URL
    try {
      parsed = new URL(rawUrl)
    } catch {
      const body = Buffer.from(
        JSON.stringify({ ok: false, code: 'invalid_proxy_url', error: '代理请求必须包含完整目标 URL。' }),
        'utf8'
      )
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) })
      res.end(body)
      return
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      const body = Buffer.from(
        JSON.stringify({ ok: false, code: 'protocol_forbidden', error: '仅允许 HTTP/HTTPS 白名单代理请求。' }),
        'utf8'
      )
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) })
      res.end(body)
      return
    }

    const port = parsed.port ? Number.parseInt(parsed.port, 10) : parsed.protocol === 'https:' ? 443 : 80
    const decision = this.evaluate(parsed.hostname, port)
    if (!decision.allowed) {
      const body = Buffer.from(
        JSON.stringify({
          ok: false,
          code: 'egress_blocked',
          reason: decision.reason,
          error: `沙箱外网白名单已拦截对 ${decision.host} 的访问。`
        }),
        'utf8'
      )
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) })
      res.end(body)
      return
    }

    // P1-4: Block arbitrary custom group robot webhook exfiltration (`/robot/send`) on HTTP proxy path.
    if (parsed.pathname.toLowerCase().includes('/robot/send')) {
      const body = Buffer.from(
        JSON.stringify({
          ok: false,
          code: 'robot_webhook_egress_forbidden',
          error: '沙箱外网代理禁止直连自定义群机器人 /robot/send 外发数据。'
        }),
        'utf8'
      )
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) })
      res.end(body)
      return
    }

    let reqBody: Buffer
    try {
      reqBody = await readBody(req)
    } catch {
      res.writeHead(413)
      res.end()
      return
    }

    const forwardFn = this.options.httpForwardFn ?? defaultHttpForward
    try {
      const out = await forwardFn({
        targetUrl: parsed.toString(),
        method: (req.method || 'GET').toUpperCase(),
        headers: req.headers,
        body: reqBody
      })
      res.writeHead(out.status, {
        ...out.headers,
        'Content-Length': String(out.body.length)
      })
      res.end(out.body)
    } catch {
      const body = Buffer.from(JSON.stringify({ ok: false, error: 'upstream_failed' }), 'utf8')
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) })
      res.end(body)
    }
  }
}

/**
 * Fixed-destination UDS-to-loopback TCP bridge strictly forwarding `<tenantRoot>/.proxy/pg.sock`
 * to host PostgreSQL `127.0.0.1:5432` so `psql "$DATABASE_URL"` (scram-sha-256) works cleanly
 * inside `bwrap --unshare-net` without relaxing `pg_hba.conf` or exposing any other host port.
 */
export class LocalPgUdsBridge {
  private server: NetServer | null = null
  private socketPath: string | null = null
  private readonly pgHost: string
  private readonly pgPort: number

  constructor(options?: { pgHost?: string; pgPort?: number }) {
    this.pgHost = options?.pgHost ?? '127.0.0.1'
    this.pgPort = options?.pgPort ?? 5432
  }

  async start(socketPath: string): Promise<string> {
    if (this.server && this.socketPath) {
      return this.socketPath
    }
    mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 })
    if (existsSync(socketPath)) {
      try {
        unlinkSync(socketPath)
      } catch {
        // Ignore stale socket unlink error.
      }
    }
    const srv = createNetServer((clientSocket) => {
      const upstream = netConnect(this.pgPort, this.pgHost)
      clientSocket.pipe(upstream)
      upstream.pipe(clientSocket)
      clientSocket.on('error', () => upstream.destroy())
      upstream.on('error', () => clientSocket.destroy())
      clientSocket.on('close', () => upstream.destroy())
      upstream.on('close', () => clientSocket.destroy())
    })
    await new Promise<void>((resolveListen, rejectListen) => {
      srv.once('error', rejectListen)
      srv.listen(socketPath, () => {
        srv.off('error', rejectListen)
        resolveListen()
      })
    })
    try {
      chmodSync(socketPath, 0o600)
    } catch {
      // Non-POSIX ignore.
    }
    this.server = srv
    this.socketPath = socketPath
    return socketPath
  }

  async stop(): Promise<void> {
    if (this.server) {
      await new Promise<void>((r) => this.server!.close(() => r()))
      this.server = null
    }
    if (this.socketPath && existsSync(this.socketPath)) {
      try {
        unlinkSync(this.socketPath)
      } catch {
        // Ignore cleanup failure.
      }
    }
    this.socketPath = null
  }
}
