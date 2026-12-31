import { createHmac, randomUUID } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isOpsReadonlyUser } from './concurrency-and-quota'
import { DingTalkPolicyError, validateGroupWebhookMessage } from './dingtalk-and-incident'
import type { FengshenUserContext } from './types'

export const DINGTALK_ROBOT_HOST = 'oapi.dingtalk.com'
export const DINGTALK_ROBOT_PATH = '/robot/send'
export const MAX_BROADCAST_CHANNELS = 50
export const MAX_BROADCAST_PERSISTED_LOGS = 200
export const MAX_BROADCAST_LOGS_RETURNED = 50
export const MAX_BROADCAST_TITLE_CHARS = 80
export const MAX_BROADCAST_BODY_CHARS = 3_800
export const DEFAULT_BROADCAST_TIMEOUT_MS = 10_000

const ACCESS_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/
const NEXT_REPLY_MARKER_RE = /[ \t]*(?:\r?\n)?[ \t]*<!--\s*guanlan-next-reply\s*:[\s\S]*?-->/gi

function hasWhitespaceOrControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) {
      return true
    }
  }
  return false
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
const VISUAL_FENCE_RE = /(?:\r?\n)?[ \t]*:::visual[\s\S]*?:::[ \t]*(?:\r?\n)?/gi
const VISUAL_INLINE_DIRECTIVE_RE = /^[ \t]*orca-visual\s*:\s*[^\r\n]*$/gim
const REDACT_URL_SECRET_RE = /https?:\/\/oapi\.dingtalk\.com\/robot\/send\?[^\s"'<>]+/gi
const REDACT_SEC_TOKEN_RE = /\bSEC[A-Za-z0-9_-]{8,}\b/g
const REDACT_ACCESS_TOKEN_KV_RE = /(access_token|sign|secret)=([^&\s"'<>]+)/gi

export type BroadcastLogSource = 'cron' | 'manual' | 'test'

export type DingTalkBroadcastChannelStatus = 'idle' | 'ok' | 'error'

export type PersistedBroadcastChannel = {
  id: string
  name: string
  remark: string
  webhookUrl: string
  secret: string
  enabled: boolean
  createdAt: string
  updatedAt: string
  lastSentAt: string | null
  lastStatus: DingTalkBroadcastChannelStatus
  lastError: string | null
}

export type PublicBroadcastChannelSummary = {
  id: string
  name: string
  remark: string
  enabled: boolean
  webhookMasked: string
  hasSecret: boolean
  createdAt: string
  updatedAt: string
  lastSentAt: string | null
  lastStatus: DingTalkBroadcastChannelStatus
  lastError: string | null
}

export type BroadcastAuditLogEntry = {
  id: string
  sentAt: string
  source: BroadcastLogSource
  triggerLabel: string
  channelId: string
  channelName: string
  ok: boolean
  errorMessage: string | null
}

type BroadcastDiskState = {
  version: 1
  channels: PersistedBroadcastChannel[]
  logs: BroadcastAuditLogEntry[]
}

export type DingTalkRobotFetchResponse = {
  ok: boolean
  status: number
  text: () => Promise<string>
}

export type DingTalkRobotFetchFn = (
  url: string,
  init: {
    method: 'POST'
    headers: Record<string, string>
    body: string
    redirect: 'error'
    signal?: AbortSignal
  }
) => Promise<DingTalkRobotFetchResponse>

export type DingTalkBroadcastSendOutcome = {
  ok: boolean
  channelId: string
  channelName: string
  sentAt: string
  message: string
  errorCode?: string
}

export type CronBroadcastChannelResult = {
  channelId: string
  channelName: string
  status: 'sent' | 'failed' | 'skipped'
  message: string
}

export type CronBroadcastSummary = {
  attempted: number
  succeeded: number
  failed: number
  skipped: number
  results: CronBroadcastChannelResult[]
}

export class DingTalkBroadcastError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus: number = 400
  ) {
    super(message)
    this.name = 'DingTalkBroadcastError'
  }
}

export function isDingTalkBroadcastManager(user: FengshenUserContext): boolean {
  if (isOpsReadonlyUser(user)) {
    return false
  }
  if (user.isBoss === true) {
    return true
  }
  const role = String(user.role || '')
    .trim()
    .toLowerCase()
  if (role === 'owner' || role === 'boss') {
    return true
  }
  return Array.isArray(user.roleCodes)
    ? user.roleCodes.some((rc) => {
        const key = String(rc).trim().toLowerCase()
        return key === 'owner' || key === 'boss'
      })
    : false
}

export function assertDingTalkBroadcastManager(user: FengshenUserContext): void {
  if (!isDingTalkBroadcastManager(user)) {
    throw new DingTalkBroadcastError(
      'broadcast_manage_forbidden',
      '仅企业老板可管理或测试钉钉播报群配置。',
      403
    )
  }
}

export function sanitizeBroadcastErrorText(raw: string): string {
  return raw
    .replace(REDACT_URL_SECRET_RE, 'https://oapi.dingtalk.com/robot/send?access_token=****')
    .replace(REDACT_SEC_TOKEN_RE, 'SEC****')
    .replace(REDACT_ACCESS_TOKEN_KV_RE, '$1=****')
    .slice(0, 240)
}

/**
 * Strictly validates a DingTalk custom robot webhook URL against SSRF and arbitrary redirect attacks.
 * Only allows canonical `https://oapi.dingtalk.com/robot/send?access_token=<token>` (standard port 443).
 */
export function validateDingTalkRobotWebhook(rawWebhook: unknown): {
  canonicalUrl: string
  accessToken: string
} {
  if (typeof rawWebhook !== 'string' || rawWebhook.trim().length === 0) {
    throw new DingTalkBroadcastError(
      'invalid_webhook',
      '请输入钉钉群自定义机器人 Webhook 地址。',
      400
    )
  }
  const trimmed = rawWebhook.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new DingTalkBroadcastError(
      'invalid_webhook',
      'Webhook 地址格式不正确，仅支持钉钉官方地址 https://oapi.dingtalk.com/robot/send?access_token=...',
      400
    )
  }
  if (parsed.protocol !== 'https:') {
    throw new DingTalkBroadcastError(
      'invalid_webhook_protocol',
      'Webhook 地址必须使用 HTTPS 协议。',
      400
    )
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new DingTalkBroadcastError(
      'invalid_webhook',
      'Webhook 地址不允许包含账号认证信息。',
      400
    )
  }
  if (parsed.hostname.toLowerCase() !== DINGTALK_ROBOT_HOST) {
    throw new DingTalkBroadcastError(
      'invalid_webhook_host',
      '安全策略仅允许官方钉钉机器人地址（oapi.dingtalk.com），已拦截非官方或内网地址。',
      400
    )
  }
  if (parsed.port !== '') {
    throw new DingTalkBroadcastError(
      'invalid_webhook_port',
      'Webhook 地址不允许指定自定义端口。',
      400
    )
  }
  if (parsed.pathname !== DINGTALK_ROBOT_PATH) {
    throw new DingTalkBroadcastError(
      'invalid_webhook_path',
      'Webhook 路径必须精确为 /robot/send。',
      400
    )
  }
  const accessToken = (parsed.searchParams.get('access_token') ?? '').trim()
  if (!ACCESS_TOKEN_RE.test(accessToken)) {
    throw new DingTalkBroadcastError(
      'invalid_access_token',
      'Webhook 缺少合法的 access_token 参数，请从钉钉群机器人设置中完整复制。',
      400
    )
  }
  return {
    canonicalUrl: `https://${DINGTALK_ROBOT_HOST}${DINGTALK_ROBOT_PATH}?access_token=${accessToken}`,
    accessToken
  }
}

export function validateDingTalkRobotSecret(rawSecret: unknown): string {
  if (typeof rawSecret !== 'string') {
    throw new DingTalkBroadcastError('invalid_secret', '请输入钉钉机器人加签密钥（SEC...）。', 400)
  }
  const secret = rawSecret.trim()
  if (secret.length < 8 || secret.length > 256 || hasWhitespaceOrControlChar(secret)) {
    throw new DingTalkBroadcastError(
      'invalid_secret',
      '加签密钥格式不正确，请在钉钉机器人安全设置中勾选“加签”并完整复制密钥。',
      400
    )
  }
  return secret
}

export function maskDingTalkWebhook(webhookUrl: string): string {
  try {
    const parsed = new URL(webhookUrl)
    const token = parsed.searchParams.get('access_token') ?? ''
    const maskedToken =
      token.length >= 10 ? `${token.slice(0, 4)}****${token.slice(-4)}` : '****'
    return `https://${DINGTALK_ROBOT_HOST}${DINGTALK_ROBOT_PATH}?access_token=${maskedToken}`
  } catch {
    return `https://${DINGTALK_ROBOT_HOST}${DINGTALK_ROBOT_PATH}?access_token=****`
  }
}

/**
 * Computes DingTalk official custom robot HMAC-SHA256 signature and returns the signed URL.
 * Spec: stringToSign = `${timestamp}\n${secret}` -> HMAC-SHA256(secret, stringToSign) -> Base64 -> URL-encode.
 */
export function computeDingTalkRobotSignature(secret: string, timestampMs: number): string {
  const stringToSign = `${timestampMs}\n${secret}`
  const hmacBase64 = createHmac('sha256', secret).update(stringToSign, 'utf8').digest('base64')
  return encodeURIComponent(hmacBase64)
}

export function buildSignedDingTalkRobotUrl(
  canonicalWebhookUrl: string,
  secret: string,
  timestampMs: number
): string {
  const { canonicalUrl } = validateDingTalkRobotWebhook(canonicalWebhookUrl)
  const validSecret = validateDingTalkRobotSecret(secret)
  const sign = computeDingTalkRobotSignature(validSecret, timestampMs)
  return `${canonicalUrl}&timestamp=${timestampMs}&sign=${sign}`
}

export function stripBroadcastHiddenMarkers(rawText: string): string {
  return rawText
    .replace(NEXT_REPLY_MARKER_RE, '')
    .replace(VISUAL_FENCE_RE, '\n')
    .replace(VISUAL_INLINE_DIRECTIVE_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function truncateBroadcastBody(text: string, maxChars = MAX_BROADCAST_BODY_CHARS): string {
  const clean = stripBroadcastHiddenMarkers(text)
  if (clean.length <= maxChars) {
    return clean
  }
  const suffix = '\n\n…（正文较长，已截断，完整明细请登录观澜查看）'
  const keep = Math.max(120, maxChars - suffix.length)
  return `${clean.slice(0, keep).trimEnd()}${suffix}`
}

export function mapDingTalkRobotError(
  errcode: number | null,
  errmsg: string | null,
  httpStatus?: number
): { code: string; message: string } {
  const lowerMsg = (errmsg ?? '').toLowerCase()
  if (errcode === 310000) {
    if (lowerMsg.includes('sign')) {
      return {
        code: 'dingtalk_sign_mismatch',
        message: '加签密钥不匹配，请核对钉钉机器人安全设置中的“加签”密钥（SEC...）后重试。'
      }
    }
    if (lowerMsg.includes('timestamp')) {
      return {
        code: 'dingtalk_timestamp_invalid',
        message: '服务器时间与钉钉偏差过大，签名校验未通过，请联系运维校准时间。'
      }
    }
    if (lowerMsg.includes('keywords')) {
      return {
        code: 'dingtalk_keyword_mismatch',
        message: '该钉钉机器人启用了关键词校验，请改用“加签”安全设置后重试。'
      }
    }
    if (lowerMsg.includes('ip')) {
      return {
        code: 'dingtalk_ip_blocked',
        message: '该钉钉机器人启用了 IP 白名单限制，请改用“加签”安全设置后重试。'
      }
    }
    return {
      code: 'dingtalk_security_rejected',
      message: '钉钉安全校验未通过（errcode: 310000），请检查机器人是否勾选“加签”且密钥正确。'
    }
  }
  if (errcode === 300001 || errcode === 40035) {
    return {
      code: 'dingtalk_webhook_invalid',
      message: '机器人 Webhook 地址无效或已在群内移除，请重新核对 Webhook 配置。'
    }
  }
  if (errcode === 130101 || lowerMsg.includes('rate') || lowerMsg.includes('limit') || httpStatus === 429) {
    return {
      code: 'dingtalk_rate_limited',
      message: '发送过于频繁，已触发钉钉单群限流（每分钟最多 20 条），请稍后再试。'
    }
  }
  if (httpStatus && httpStatus >= 500) {
    return {
      code: 'dingtalk_upstream_error',
      message: '钉钉播报服务暂时繁忙，请稍后重试。'
    }
  }
  return {
    code: errcode !== null ? `dingtalk_err_${errcode}` : 'dingtalk_send_failed',
    message:
      errcode !== null
        ? `钉钉返回发送失败（错误码 ${errcode}），请核对机器人状态后重试。`
        : '发送至钉钉群失败，请检查机器人配置或网络后重试。'
  }
}

function defaultFetchImpl(
  url: string,
  init: {
    method: 'POST'
    headers: Record<string, string>
    body: string
    redirect: 'error'
    signal?: AbortSignal
  }
): Promise<DingTalkRobotFetchResponse> {
  return fetch(url, init)
}

function normalizeChannelName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name || name.length > 60) {
    throw new DingTalkBroadcastError(
      'invalid_channel_name',
      '请输入 1 至 60 字以内的播报群名称。',
      400
    )
  }
  return name
}

function normalizeRemark(raw: unknown): string {
  if (raw === undefined || raw === null) {
    return ''
  }
  if (typeof raw !== 'string') {
    throw new DingTalkBroadcastError('invalid_remark', '备注格式不正确。', 400)
  }
  return raw.trim().slice(0, 120)
}

function formatCstTimeLabel(nowMs: number): string {
  const d = new Date(nowMs + 8 * 3600 * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

function toPublicSummary(ch: PersistedBroadcastChannel): PublicBroadcastChannelSummary {
  return {
    id: ch.id,
    name: ch.name,
    remark: ch.remark,
    enabled: ch.enabled,
    webhookMasked: maskDingTalkWebhook(ch.webhookUrl),
    hasSecret: ch.secret.length > 0,
    createdAt: ch.createdAt,
    updatedAt: ch.updatedAt,
    lastSentAt: ch.lastSentAt,
    lastStatus: ch.lastStatus,
    lastError: ch.lastError
  }
}

export class DingTalkBroadcastService {
  private readonly filePath: string
  private readonly fetchFn: DingTalkRobotFetchFn
  private readonly nowFn: () => number
  private readonly timeoutMs: number

  constructor(
    tenantRoot: string,
    options: {
      fetchFn?: DingTalkRobotFetchFn
      nowFn?: () => number
      timeoutMs?: number
    } = {}
  ) {
    this.filePath = join(resolve(tenantRoot), 'dingtalk_broadcast.json')
    this.fetchFn = options.fetchFn ?? defaultFetchImpl
    this.nowFn = options.nowFn ?? (() => Date.now())
    this.timeoutMs = options.timeoutMs ?? DEFAULT_BROADCAST_TIMEOUT_MS
  }

  get storagePath(): string {
    return this.filePath
  }

  private loadState(): BroadcastDiskState {
    if (!existsSync(this.filePath)) {
      return { version: 1, channels: [], logs: [] }
    }
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (!isPlainRecord(parsed)) {
        return { version: 1, channels: [], logs: [] }
      }
      const channels = Array.isArray(parsed.channels)
        ? parsed.channels.filter(
            (item): item is PersistedBroadcastChannel =>
              isPlainRecord(item) &&
              typeof item.id === 'string' &&
              typeof item.name === 'string' &&
              typeof item.webhookUrl === 'string' &&
              typeof item.secret === 'string'
          )
        : []
      const logs = Array.isArray(parsed.logs)
        ? parsed.logs.filter(
            (item): item is BroadcastAuditLogEntry =>
              isPlainRecord(item) && typeof item.id === 'string'
          )
        : []
      return { version: 1, channels, logs }
    } catch {
      return { version: 1, channels: [], logs: [] }
    }
  }

  private saveState(state: BroadcastDiskState): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const normalized: BroadcastDiskState = {
      version: 1,
      channels: state.channels.slice(0, MAX_BROADCAST_CHANNELS),
      logs: state.logs.slice(0, MAX_BROADCAST_PERSISTED_LOGS)
    }
    const tmp = `${this.filePath}.tmp.${process.pid}.${randomUUID()}`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(normalized, null, 2), undefined, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // Best-effort on Windows.
    }
    renameSync(tmp, this.filePath)
  }

  listChannels(): { channels: PublicBroadcastChannelSummary[] } {
    const state = this.loadState()
    return {
      channels: state.channels.map(toPublicSummary)
    }
  }

  listLogs(limit = MAX_BROADCAST_LOGS_RETURNED): { logs: BroadcastAuditLogEntry[] } {
    const safeLimit = Math.max(1, Math.min(MAX_BROADCAST_LOGS_RETURNED, Math.trunc(limit)))
    const state = this.loadState()
    return {
      logs: state.logs.slice(0, safeLimit)
    }
  }

  createChannel(
    actor: FengshenUserContext,
    input: {
      name?: unknown
      webhookUrl?: unknown
      secret?: unknown
      remark?: unknown
      enabled?: unknown
    }
  ): { ok: true; channel: PublicBroadcastChannelSummary } {
    assertDingTalkBroadcastManager(actor)
    const name = normalizeChannelName(input.name)
    const { canonicalUrl } = validateDingTalkRobotWebhook(input.webhookUrl)
    const secret = validateDingTalkRobotSecret(input.secret)
    const remark = normalizeRemark(input.remark)
    const enabled = input.enabled === undefined ? true : Boolean(input.enabled)

    const state = this.loadState()
    if (state.channels.length >= MAX_BROADCAST_CHANNELS) {
      throw new DingTalkBroadcastError(
        'channel_limit_exceeded',
        `单个企业最多可配置 ${MAX_BROADCAST_CHANNELS} 个钉钉播报群。`,
        400
      )
    }
    const nowIso = new Date(this.nowFn()).toISOString()
    const channel: PersistedBroadcastChannel = {
      id: `dt_bc_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      name,
      remark,
      webhookUrl: canonicalUrl,
      secret,
      enabled,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastSentAt: null,
      lastStatus: 'idle',
      lastError: null
    }
    state.channels.unshift(channel)
    this.saveState(state)
    return { ok: true, channel: toPublicSummary(channel) }
  }

  updateChannel(
    actor: FengshenUserContext,
    input: {
      id?: unknown
      name?: unknown
      webhookUrl?: unknown
      secret?: unknown
      remark?: unknown
      enabled?: unknown
    }
  ): { ok: true; channel: PublicBroadcastChannelSummary } {
    assertDingTalkBroadcastManager(actor)
    const id = typeof input.id === 'string' ? input.id.trim() : ''
    if (!id) {
      throw new DingTalkBroadcastError('invalid_channel_id', '缺少播报群标识。', 400)
    }
    const state = this.loadState()
    const idx = state.channels.findIndex((item) => item.id === id)
    if (idx === -1) {
      throw new DingTalkBroadcastError('channel_not_found', '未找到对应的播报群配置。', 404)
    }
    const current = state.channels[idx]!
    const nextName = input.name !== undefined ? normalizeChannelName(input.name) : current.name
    const nextWebhook =
      input.webhookUrl !== undefined
        ? validateDingTalkRobotWebhook(input.webhookUrl).canonicalUrl
        : current.webhookUrl
    // Leave secret blank/omitted on edit to keep the existing secret unchanged.
    const nextSecret =
      typeof input.secret === 'string' && input.secret.trim().length > 0
        ? validateDingTalkRobotSecret(input.secret)
        : current.secret
    const nextRemark =
      input.remark !== undefined ? normalizeRemark(input.remark) : current.remark
    const nextEnabled = input.enabled !== undefined ? Boolean(input.enabled) : current.enabled

    const updated: PersistedBroadcastChannel = {
      ...current,
      name: nextName,
      remark: nextRemark,
      webhookUrl: nextWebhook,
      secret: nextSecret,
      enabled: nextEnabled,
      updatedAt: new Date(this.nowFn()).toISOString()
    }
    state.channels[idx] = updated
    this.saveState(state)
    return { ok: true, channel: toPublicSummary(updated) }
  }

  deleteChannel(
    actor: FengshenUserContext,
    channelId: unknown
  ): { ok: true; id: string } {
    assertDingTalkBroadcastManager(actor)
    const id = typeof channelId === 'string' ? channelId.trim() : ''
    if (!id) {
      throw new DingTalkBroadcastError('invalid_channel_id', '缺少播报群标识。', 400)
    }
    const state = this.loadState()
    const before = state.channels.length
    state.channels = state.channels.filter((item) => item.id !== id)
    if (state.channels.length === before) {
      throw new DingTalkBroadcastError('channel_not_found', '未找到对应的播报群配置。', 404)
    }
    this.saveState(state)
    return { ok: true, id }
  }

  private async postMarkdownToChannel(args: {
    channel: PersistedBroadcastChannel
    title: string
    markdownBody: string
    source: BroadcastLogSource
    triggerLabel: string
  }): Promise<DingTalkBroadcastSendOutcome> {
    const nowMs = this.nowFn()
    const sentAt = new Date(nowMs).toISOString()
    const safeTitle = stripBroadcastHiddenMarkers(args.title)
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, MAX_BROADCAST_TITLE_CHARS)
    const safeBody = truncateBroadcastBody(args.markdownBody)

    if (!safeTitle || !safeBody) {
      throw new DingTalkBroadcastError('invalid_message', '播报标题和正文不能为空。', 400)
    }

    const payload: Record<string, unknown> = {
      msgtype: 'markdown',
      markdown: {
        title: safeTitle,
        text: safeBody
      }
    }
    try {
      validateGroupWebhookMessage(payload)
    } catch (error) {
      const msg =
        error instanceof DingTalkPolicyError
          ? error.message
          : '播报内容包含受限图片链接，已拦截外发。'
      this.recordDeliveryOutcome(args.channel.id, args.channel.name, {
        sentAt,
        source: args.source,
        triggerLabel: args.triggerLabel,
        ok: false,
        errorMessage: msg
      })
      return {
        ok: false,
        channelId: args.channel.id,
        channelName: args.channel.name,
        sentAt,
        message: msg,
        errorCode: error instanceof DingTalkPolicyError ? error.code : 'policy_blocked'
      }
    }

    const signedUrl = buildSignedDingTalkRobotUrl(args.channel.webhookUrl, args.channel.secret, nowMs)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await this.fetchFn(signedUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8'
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal
      })
      const rawText = await response.text()
      let parsed: Record<string, unknown> | null = null
      try {
        const candidate: unknown = JSON.parse(rawText)
        if (isPlainRecord(candidate)) {
          parsed = candidate
        }
      } catch {
        parsed = null
      }
      const errcode = typeof parsed?.errcode === 'number' ? parsed.errcode : null
      const errmsg = typeof parsed?.errmsg === 'string' ? parsed.errmsg : null

      if (response.ok && errcode === 0) {
        this.recordDeliveryOutcome(args.channel.id, args.channel.name, {
          sentAt,
          source: args.source,
          triggerLabel: args.triggerLabel,
          ok: true,
          errorMessage: null
        })
        return {
          ok: true,
          channelId: args.channel.id,
          channelName: args.channel.name,
          sentAt,
          message: `已成功发送至「${args.channel.name}」。`
        }
      }

      const mapped = mapDingTalkRobotError(errcode, errmsg, response.status)
      this.recordDeliveryOutcome(args.channel.id, args.channel.name, {
        sentAt,
        source: args.source,
        triggerLabel: args.triggerLabel,
        ok: false,
        errorMessage: mapped.message
      })
      return {
        ok: false,
        channelId: args.channel.id,
        channelName: args.channel.name,
        sentAt,
        message: mapped.message,
        errorCode: mapped.code
      }
    } catch (error) {
      const isAbort =
        error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError' || controller.signal.aborted)
      const isRedirect =
        error instanceof Error && /redirect/i.test(error.message)
      const message = isRedirect
        ? '安全策略已拦截异常重定向响应，请检查钉钉 Webhook 配置。'
        : isAbort
          ? '连接钉钉服务器超时，请稍后重试。'
          : '网络异常，暂时无法连接钉钉播报服务，请稍后重试。'
      const errorCode = isRedirect
        ? 'dingtalk_redirect_blocked'
        : isAbort
          ? 'dingtalk_timeout'
          : 'dingtalk_network_error'
      this.recordDeliveryOutcome(args.channel.id, args.channel.name, {
        sentAt,
        source: args.source,
        triggerLabel: args.triggerLabel,
        ok: false,
        errorMessage: sanitizeBroadcastErrorText(message)
      })
      return {
        ok: false,
        channelId: args.channel.id,
        channelName: args.channel.name,
        sentAt,
        message,
        errorCode
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private recordDeliveryOutcome(
    channelId: string,
    channelName: string,
    entry: {
      sentAt: string
      source: BroadcastLogSource
      triggerLabel: string
      ok: boolean
      errorMessage: string | null
    }
  ): void {
    const state = this.loadState()
    const ch = state.channels.find((item) => item.id === channelId)
    if (ch) {
      ch.lastSentAt = entry.sentAt
      ch.lastStatus = entry.ok ? 'ok' : 'error'
      ch.lastError = entry.errorMessage
    }
    const logItem: BroadcastAuditLogEntry = {
      id: `bc_log_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      sentAt: entry.sentAt,
      source: entry.source,
      triggerLabel: entry.triggerLabel.slice(0, 80),
      channelId,
      channelName: (ch?.name ?? channelName).slice(0, 60),
      ok: entry.ok,
      errorMessage: entry.errorMessage ? sanitizeBroadcastErrorText(entry.errorMessage) : null
    }
    state.logs.unshift(logItem)
    this.saveState(state)
  }

  async testChannel(
    actor: FengshenUserContext,
    channelId: unknown
  ): Promise<DingTalkBroadcastSendOutcome> {
    assertDingTalkBroadcastManager(actor)
    const id = typeof channelId === 'string' ? channelId.trim() : ''
    if (!id) {
      throw new DingTalkBroadcastError('invalid_channel_id', '缺少播报群标识。', 400)
    }
    const state = this.loadState()
    const channel = state.channels.find((item) => item.id === id)
    if (!channel) {
      throw new DingTalkBroadcastError('channel_not_found', '未找到对应的播报群配置。', 404)
    }
    const actorLabel = actor.displayName || actor.username || '企业管理员'
    const nowLabel = formatCstTimeLabel(this.nowFn())
    const title = '观澜 · 经营参谋｜播报通道测试'
    const body = [
      `### ${title}`,
      '',
      `- **播报群**：${channel.name}`,
      `- **测试时间**：${nowLabel}`,
      `- **发起人**：${actorLabel}`,
      '',
      '> 通道连通正常，后续可在「机器人播报」或对话中一键推送经营简报至此群。'
    ].join('\n')

    return this.postMarkdownToChannel({
      channel,
      title,
      markdownBody: body,
      source: 'test',
      triggerLabel: `${actorLabel}（连通测试）`
    })
  }

  async sendManualBroadcast(
    actor: FengshenUserContext,
    input: {
      channelId?: unknown
      title?: unknown
      content?: unknown
      confirmed?: unknown
    }
  ): Promise<DingTalkBroadcastSendOutcome> {
    if (isOpsReadonlyUser(actor)) {
      throw new DingTalkBroadcastError(
        'ops_readonly_forbidden',
        '运维巡检账号无权向客户钉钉群发送播报。',
        403
      )
    }
    if (input.confirmed !== true) {
      throw new DingTalkBroadcastError(
        'confirmation_required',
        '向钉钉群播报前必须经过人工确认（confirmed: true）。',
        400
      )
    }
    const channelId = typeof input.channelId === 'string' ? input.channelId.trim() : ''
    if (!channelId) {
      throw new DingTalkBroadcastError('invalid_channel_id', '请选择要发送的目标钉钉播报群。', 400)
    }
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    const content = typeof input.content === 'string' ? input.content : ''
    if (!title || !stripBroadcastHiddenMarkers(content)) {
      throw new DingTalkBroadcastError('invalid_message', '播报标题和正文不能为空。', 400)
    }

    const state = this.loadState()
    const channel = state.channels.find((item) => item.id === channelId)
    if (!channel) {
      throw new DingTalkBroadcastError('channel_not_found', '未找到对应的播报群配置。', 404)
    }
    if (!channel.enabled) {
      throw new DingTalkBroadcastError(
        'channel_disabled',
        `播报群「${channel.name}」当前已停用，请联系老板启用后再发送。`,
        400
      )
    }
    const actorLabel = actor.displayName || actor.username || `成员${actor.userId}`
    const formattedBody = `### ${stripBroadcastHiddenMarkers(title).slice(0, MAX_BROADCAST_TITLE_CHARS)}\n\n${truncateBroadcastBody(content)}`
    return this.postMarkdownToChannel({
      channel,
      title,
      markdownBody: formattedBody,
      source: 'manual',
      triggerLabel: actorLabel
    })
  }

  /**
   * Fault-isolated Cron broadcast hook:
   * - Legacy jobs with empty/missing `broadcastChannelIds` are a zero-op.
   * - Strips `<!-- guanlan-next-reply: ... -->` and visual directives.
   * - Failure or disabled state on one group NEVER throws and NEVER blocks remaining target groups.
   */
  async executeCronBroadcastHook(args: {
    jobName: string
    rawContent: string
    title?: string
    broadcastChannelIds?: readonly string[]
  }): Promise<CronBroadcastSummary> {
    const uniqueIds = Array.from(
      new Set(
        (args.broadcastChannelIds ?? [])
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => id.length > 0)
      )
    )
    if (uniqueIds.length === 0) {
      return { attempted: 0, succeeded: 0, failed: 0, skipped: 0, results: [] }
    }

    const cleanBody = truncateBroadcastBody(args.rawContent)
    const jobLabel = (args.jobName || '定时播报任务').trim().slice(0, 60)
    const title = (args.title?.trim() || `观澜 · 经营参谋｜${jobLabel}`).slice(
      0,
      MAX_BROADCAST_TITLE_CHARS
    )
    const nowLabel = formatCstTimeLabel(this.nowFn())
    const cardMarkdown = [
      `### ${title}`,
      '',
      cleanBody || '本次播报执行完成，暂无新增明细数据。',
      '',
      `> 播报时间：${nowLabel} · 来源：观澜机器人播报`
    ].join('\n')

    const state = this.loadState()
    const byId = new Map(state.channels.map((ch) => [ch.id, ch]))

    const results: CronBroadcastChannelResult[] = []
    let attempted = 0
    let succeeded = 0
    let failed = 0
    let skipped = 0

    for (const channelId of uniqueIds) {
      const channel = byId.get(channelId)
      if (!channel) {
        skipped += 1
        results.push({
          channelId,
          channelName: channelId,
          status: 'skipped',
          message: '目标播报群已删除，已跳过。'
        })
        continue
      }
      if (!channel.enabled) {
        skipped += 1
        results.push({
          channelId: channel.id,
          channelName: channel.name,
          status: 'skipped',
          message: `播报群「${channel.name}」已停用，已跳过。`
        })
        continue
      }
      attempted += 1
      try {
        const outcome = await this.postMarkdownToChannel({
          channel,
          title,
          markdownBody: cardMarkdown,
          source: 'cron',
          triggerLabel: jobLabel
        })
        if (outcome.ok) {
          succeeded += 1
          results.push({
            channelId: channel.id,
            channelName: channel.name,
            status: 'sent',
            message: outcome.message
          })
        } else {
          failed += 1
          results.push({
            channelId: channel.id,
            channelName: channel.name,
            status: 'failed',
            message: outcome.message
          })
        }
      } catch (error) {
        failed += 1
        const msg =
          error instanceof DingTalkBroadcastError
            ? error.message
            : '推送至该钉钉群时发生异常，已跳过继续其余群。'
        results.push({
          channelId: channel.id,
          channelName: channel.name,
          status: 'failed',
          message: msg
        })
      }
    }

    return { attempted, succeeded, failed, skipped, results }
  }
}
