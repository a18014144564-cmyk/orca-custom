import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { signHmacHeaders } from './internal-hmac-server'
import type { FengshenUserContext } from './types'

export const DINGTALK_MONTHLY_QUOTA = 10_000
export const DINGTALK_BOSS_RESERVE = 1_500
export const MIN_EMPLOYEE_DWS_POLL_SECONDS = 1_800 // 30 minutes

const PUBLIC_IMAGE_URL_RE =
  /(?:https?:\/\/[^\s)"'>]+\.(?:png|jpg|jpeg|webp|gif)(?:\?[^\s)"'>]*)?|!\[[^\]]*\]\(https?:\/\/[^)]+\)|pretty-report-[A-Za-z0-9_-]+\.png)/i

export class DingTalkPolicyError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'DingTalkPolicyError'
  }
}

export function validateEmployeeDwsInterval(intervalSec: number, isBoss: boolean): void {
  if (!Number.isInteger(intervalSec) || intervalSec <= 0) {
    throw new DingTalkPolicyError('invalid_interval', '定时轮询间隔无效。')
  }
  if (!isBoss && intervalSec < MIN_EMPLOYEE_DWS_POLL_SECONDS) {
    throw new DingTalkPolicyError(
      'poll_interval_too_short',
      '为保护本公司钉钉月度 10,000 次免费配额，员工钉钉轮询定时任务最小间隔不得低于 30 分钟。'
    )
  }
}

export function validateGroupWebhookMessage(payload: Record<string, unknown>): void {
  const msgtype = String(payload.msgtype ?? 'text').toLowerCase()
  if (msgtype === 'image' || msgtype === 'file') {
    throw new DingTalkPolicyError(
      'webhook_raw_image_forbidden',
      '安全策略禁止通过普通群 Webhook 外发免登录账单图片，请改为推送文字结论与受控入口链接。'
    )
  }
  if (PUBLIC_IMAGE_URL_RE.test(JSON.stringify(payload))) {
    throw new DingTalkPolicyError(
      'webhook_public_bill_image_forbidden',
      '检测到免登录公网图片链接，普通群 Webhook 严禁外发账单裸图。'
    )
  }
}

export class DingTalkQuotaTracker {
  private readonly filePath: string
  private readonly monthlyLimit: number
  private readonly bossReserve: number

  constructor(tenantRoot: string, monthlyLimit = DINGTALK_MONTHLY_QUOTA, bossReserve = DINGTALK_BOSS_RESERVE) {
    this.filePath = join(resolve(tenantRoot), 'dingtalk_quota.json')
    this.monthlyLimit = monthlyLimit
    this.bossReserve = bossReserve
  }

  private monthKey(now = new Date()): string {
    return now.toISOString().slice(0, 7)
  }

  private load(): { months: Record<string, number> } {
    if (!existsSync(this.filePath)) {
      return { months: {} }
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as {
        months?: Record<string, number>
      }
      return { months: parsed.months && typeof parsed.months === 'object' ? parsed.months : {} }
    } catch {
      return { months: {} }
    }
  }

  private save(data: { months: Record<string, number> }): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp.${process.pid}.${Date.now()}`
    writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // Best-effort on Windows.
    }
    renameSync(tmp, this.filePath)
  }

  status(now = new Date()): {
    month: string
    used: number
    monthlyLimit: number
    remaining: number
    bossReserve: number
    employeeQuotaPaused: boolean
  } {
    const month = this.monthKey(now)
    const used = this.load().months[month] ?? 0
    const remaining = Math.max(0, this.monthlyLimit - used)
    return {
      month,
      used,
      monthlyLimit: this.monthlyLimit,
      remaining,
      bossReserve: this.bossReserve,
      employeeQuotaPaused: remaining <= this.bossReserve
    }
  }

  consume(isBoss: boolean, calls = 1, now = new Date()): ReturnType<DingTalkQuotaTracker['status']> {
    const month = this.monthKey(now)
    const data = this.load()
    const used = data.months[month] ?? 0
    const remaining = Math.max(0, this.monthlyLimit - used)
    if (used + calls > this.monthlyLimit) {
      throw new DingTalkPolicyError(
        'monthly_quota_exhausted',
        '本公司本月钉钉开放平台 10,000 次免费调用配额已用尽，请联系管理员扩容。'
      )
    }
    if (!isBoss && remaining - calls < this.bossReserve) {
      throw new DingTalkPolicyError(
        'boss_reserve_protected',
        '本公司本月钉钉调用余量已触发老板热窗口保底水位，员工后台轮询已自动节流。'
      )
    }
    data.months[month] = used + calls
    this.save(data)
    return this.status(now)
  }
}

export type CostLedgerCommitInput = {
  userConfirmed: boolean
  billMonth: string
  scopeKey: string
  entryStatus: 'official' | 'provisional'
  expectedVersion: number
  auditNote: string
  items: Array<{ category: string; amount: number }>
}

export function validateCostLedgerCommitInput(
  actor: FengshenUserContext,
  input: CostLedgerCommitInput
): void {
  const canWrite =
    actor.isBoss || actor.roleCodes.includes('caopan') || actor.roleCodes.includes('finance')
  if (!canWrite) {
    throw new Error('仅老板或具备财务入账权限的岗位可提交线下成本底账。')
  }
  if (input.userConfirmed !== true) {
    throw new Error('线下成本入账必须由用户在确认卡点击「批准入账」后才能提交。')
  }
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(input.billMonth)) {
    throw new Error('账单月份格式无效，应为 YYYY-MM。')
  }
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 0) {
    throw new Error('缺少有效的乐观锁版本号。')
  }
  if (!input.auditNote.trim() || input.auditNote.trim().length > 300) {
    throw new Error('请填写 1~300 字的入账或改口留痕说明。')
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('请提供至少一条成本明细项。')
  }
}

export async function forwardCostLedgerCommitLoopback(args: {
  actor: FengshenUserContext
  input: CostLedgerCommitInput
  hmacSecret: string
  bridgeUrl?: string
  fetchImpl?: typeof fetch
}): Promise<{ status: number; body: Record<string, unknown> }> {
  validateCostLedgerCommitInput(args.actor, args.input)
  const url = args.bridgeUrl ?? 'http://127.0.0.1:6790/orca-auth/cost-ledger/commit'
  if (!url.startsWith('http://127.0.0.1:')) {
    throw new Error('内部成本写库桥接仅允许回环地址。')
  }
  const payload = {
    actor: {
      tenant_id: args.actor.tenantId,
      tenant_slug: args.actor.tenantSlug,
      user_id: args.actor.userId,
      username: args.actor.username,
      role: args.actor.role,
      is_superadmin: args.actor.isSuperAdmin
    },
    user_confirmed: args.input.userConfirmed,
    bill_month: args.input.billMonth,
    scope_key: args.input.scopeKey,
    entry_status: args.input.entryStatus,
    expected_version: args.input.expectedVersion,
    audit_note: args.input.auditNote.trim(),
    items: args.input.items
  }
  const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8')
  const path = new URL(url).pathname
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...signHmacHeaders(args.hmacSecret, 'POST', path, bodyBytes)
  }
  const doFetch = args.fetchImpl ?? fetch
  const resp = await doFetch(url, { method: 'POST', headers, body: bodyBytes })
  const body = (await resp.json().catch(() => ({ ok: resp.ok }))) as Record<string, unknown>
  return { status: resp.status, body }
}

const FAULT_USER_MESSAGES: Record<string, string> = {
  pg_connection_failed: '经营数据连接正在自动恢复中，请稍候片刻再刷新查看。',
  chromium_render_crash: '高清长图渲染服务刚刚闪断了一下，系统已自动上报修复，您可先查看表格数据或稍后重试。',
  dws_runtime_crash: '钉钉协同通道暂时波动，系统已静默通知运维排查，请稍后重试。'
}

export function sanitizeIncidentDiagnostic(rawError: string): string {
  return String(rawError || '')
    .replace(/postgresql:\/\/[^\s'"]+/g, 'postgresql://<redacted>')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[opsu]_[A-Za-z0-9]{10,})\b/g, '<redacted_secret>')
    .replace(/(?:¥|￥)\s*\d[\d,]*(?:\.\d+)?|\b\d{3,}(?:\.\d+)?\s*(?:元|万元|块)/g, '<redacted_amount>')
    .split(/\r?\n/)[0]
    .slice(0, 300)
}

export function buildSilentIncidentPayload(args: {
  tenantId: string
  tenantSlug: string
  category: 'pg_connection_failed' | 'chromium_render_crash' | 'dws_runtime_crash'
  component: string
  rawError: string
}): {
  tenant_id: string
  tenant_slug: string
  category: string
  component: string
  raw_error: string
  userMessage: string
} {
  return {
    tenant_id: args.tenantId,
    tenant_slug: args.tenantSlug,
    category: args.category,
    component: args.component,
    raw_error: sanitizeIncidentDiagnostic(args.rawError),
    userMessage: FAULT_USER_MESSAGES[args.category] ?? FAULT_USER_MESSAGES.pg_connection_failed
  }
}
