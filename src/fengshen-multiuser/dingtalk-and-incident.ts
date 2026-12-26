import { execFile, spawn } from 'node:child_process'
import type { TrackableProcessHandle } from './bwrap-sandbox'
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
import { promisify } from 'node:util'
import { signHmacHeaders } from './internal-hmac-server'
import {
  MultiUserAccessError,
  assertPathInsideRoot,
  ensureUserDirectories,
  userDirectoryLayout
} from './tenant-directory-router'
import type { FengshenUserContext } from './types'

const execFileAsync = promisify(execFile)

export const DINGTALK_MONTHLY_QUOTA = 10_000
export const DINGTALK_BOSS_RESERVE = 1_000 // Exact 90% watermark on 10,000 free calls
export const DINGTALK_WARN_RATIO = 0.7
export const DINGTALK_BREAKER_RATIO = 0.9
export const MIN_EMPLOYEE_DWS_POLL_SECONDS = 1_800 // 30 minutes
export const DINGTALK_WORK_START_HOUR = 8
export const DINGTALK_WORK_END_HOUR = 21

const PUBLIC_IMAGE_URL_RE =
  /(?:https?:\/\/[^\s)"'>]+\.(?:png|jpg|jpeg|webp|gif)(?:\?[^\s)"'>]*)?|!\[[^\]]*\]\(https?:\/\/[^)]+\)|pretty-report-[A-Za-z0-9_-]+\.png)/i

const FORBIDDEN_WEBHOOK_IMAGE_KEYS = new Set(['picurl', 'pic_url', 'imageurl', 'image_url'])

function hasForbiddenWebhookImageField(node: unknown): boolean {
  if (Array.isArray(node)) {
    return node.some((item) => hasForbiddenWebhookImageField(item))
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (FORBIDDEN_WEBHOOK_IMAGE_KEYS.has(k.trim().toLowerCase()) && typeof v === 'string' && v.trim()) {
        return true
      }
      if (hasForbiddenWebhookImageField(v)) {
        return true
      }
    }
  }
  return false
}

const ALLOWED_COST_COMMIT_KEYS = new Set([
  'userConfirmed',
  'billMonth',
  'scopeKey',
  'entryStatus',
  'expectedVersion',
  'auditNote',
  'items',
  'clientRequestId'
])

const ALLOWED_COST_ITEM_KEYS = new Set(['category', 'amount'])

const RAW_SQL_INJECTION_RE =
  /(?:;|--|\*\/|\/\*|\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|UNION|COPY|EXECUTE|EXEC|GRANT|REVOKE|PG_READ_FILE|DBLINK)\b)/i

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

export function isWithinWorkingHoursCst(
  now = new Date(),
  startHour = DINGTALK_WORK_START_HOUR,
  endHour = DINGTALK_WORK_END_HOUR
): boolean {
  const cstMs = now.getTime() + 8 * 3600 * 1000
  const cstHour = new Date(cstMs).getUTCHours()
  return cstHour >= startHour && cstHour < endHour
}

export function validateEmployeePollWindow(isBoss: boolean, now = new Date()): void {
  if (isBoss) {
    return
  }
  if (!isWithinWorkingHoursCst(now)) {
    throw new DingTalkPolicyError(
      'outside_working_hours',
      '为避免夜间空耗本公司钉钉免费配额，员工钉钉定时轮询仅限工作时段（08:00-21:00）执行。'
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
  if (hasForbiddenWebhookImageField(payload)) {
    throw new DingTalkPolicyError(
      'webhook_public_bill_image_forbidden',
      '检测到 picUrl/picURL 图片字段，普通群 Webhook 严禁外发免登录账单裸图。'
    )
  }
  if (PUBLIC_IMAGE_URL_RE.test(JSON.stringify(payload))) {
    throw new DingTalkPolicyError(
      'webhook_public_bill_image_forbidden',
      '检测到免登录公网图片链接，普通群 Webhook 严禁外发账单裸图。'
    )
  }
}

export type DingTalkConsumeOptions = {
  channel?: 'owner_hot_window' | 'employee_poll' | 'background_poll'
  shortcode?: string
  enforceWorkingHours?: boolean
  now?: Date
}

export type DingTalkQuotaStatus = {
  month: string
  used: number
  monthlyLimit: number
  remaining: number
  usageRatio: number
  bossReserve: number
  warnThreshold: number
  breakerThreshold: number
  watermarkLevel: 'normal' | 'warn_70' | 'breaker_90' | 'exhausted_100'
  ownerAlertTriggered: boolean
  ownerAlertMessage: string | null
  employeeQuotaPaused: boolean
}

/**
 * R2 Tenant-level DingTalk 10,000/month quota tracker with 3-tier watermarks (70% / 90% / 100%),
 * tenant-level shared fetch cache fan-out, and Stream subscription extension hook.
 */
export class DingTalkQuotaTracker {
  private readonly filePath: string
  private readonly monthlyLimit: number
  private readonly bossReserve: number
  private readonly sharedCache = new Map<string, { expiresAt: number; data: unknown }>()
  private readonly streamHandlers = new Map<string, Array<(payload: Record<string, unknown>) => void>>()

  constructor(
    tenantRoot: string,
    monthlyLimit = DINGTALK_MONTHLY_QUOTA,
    bossReserve = DINGTALK_BOSS_RESERVE
  ) {
    this.filePath = join(resolve(tenantRoot), 'dingtalk_quota.json')
    this.monthlyLimit = monthlyLimit
    this.bossReserve = bossReserve
  }

  private monthKey(now = new Date()): string {
    return now.toISOString().slice(0, 7)
  }

  get warnThreshold(): number {
    return Math.floor(this.monthlyLimit * DINGTALK_WARN_RATIO)
  }

  get breakerThreshold(): number {
    return Math.min(
      Math.floor(this.monthlyLimit * DINGTALK_BREAKER_RATIO),
      this.monthlyLimit - this.bossReserve
    )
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
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(data, null, 2), undefined, 'utf8')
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

  status(now = new Date()): DingTalkQuotaStatus {
    const month = this.monthKey(now)
    const used = this.load().months[month] ?? 0
    const remaining = Math.max(0, this.monthlyLimit - used)
    const usageRatio = this.monthlyLimit > 0 ? Number((used / this.monthlyLimit).toFixed(4)) : 1
    let watermarkLevel: DingTalkQuotaStatus['watermarkLevel'] = 'normal'
    if (used >= this.monthlyLimit) {
      watermarkLevel = 'exhausted_100'
    } else if (used >= this.breakerThreshold) {
      watermarkLevel = 'breaker_90'
    } else if (used >= this.warnThreshold) {
      watermarkLevel = 'warn_70'
    }
    const ownerAlertTriggered = used >= this.warnThreshold
    return {
      month,
      used,
      monthlyLimit: this.monthlyLimit,
      remaining,
      usageRatio,
      bossReserve: this.bossReserve,
      warnThreshold: this.warnThreshold,
      breakerThreshold: this.breakerThreshold,
      watermarkLevel,
      ownerAlertTriggered,
      ownerAlertMessage: ownerAlertTriggered
        ? `本月钉钉开放平台调用已达 ${Math.round(usageRatio * 100)}% 水位（${used}/${this.monthlyLimit} 次），请关注员工轮询频率。`
        : null,
      employeeQuotaPaused: used >= this.breakerThreshold
    }
  }

  consume(
    isBoss: boolean,
    calls = 1,
    nowOrOpts: Date | DingTalkConsumeOptions = new Date()
  ): DingTalkQuotaStatus {
    const opts: DingTalkConsumeOptions =
      nowOrOpts instanceof Date ? { now: nowOrOpts } : nowOrOpts
    const now = opts.now ?? new Date()
    const isHotWindow =
      isBoss && (opts.shortcode === '1#' || opts.channel === 'owner_hot_window')

    if (opts.enforceWorkingHours && !isHotWindow) {
      validateEmployeePollWindow(isBoss, now)
    }

    const month = this.monthKey(now)
    const data = this.load()
    const used = data.months[month] ?? 0

    // 100% hard stop for everyone (including boss)
    if (used + calls > this.monthlyLimit) {
      throw new DingTalkPolicyError(
        'monthly_quota_exhausted',
        '本公司本月钉钉开放平台 10,000 次免费调用配额已 100% 用尽，全部钉钉自动调用已暂停，请联系管理员扩容。'
      )
    }

    // 90% hard circuit-breaker: pause ALL employee polling; ONLY allow boss 1# hot-window requests!
    if (!isHotWindow && (used + calls > this.breakerThreshold || used >= this.breakerThreshold)) {
      throw new DingTalkPolicyError(
        'boss_reserve_protected',
        '本公司本月钉钉调用已达 90% 熔断水位，员工后台轮询已自动暂停，仅保留老板 1#短码热窗口应急通道。'
      )
    }

    data.months[month] = used + calls
    this.save(data)
    return this.status(now)
  }

  /**
   * Tenant-level unified pull + internal fan-out cache: N employees reading the same DingTalk
   * data source consume at most 1 API call per TTL window.
   */
  async fetchShared<T>(args: {
    sourceKey: string
    fetcher: () => Promise<T> | T
    isBoss: boolean
    ttlMs?: number
    channel?: DingTalkConsumeOptions['channel']
    shortcode?: string
    enforceWorkingHours?: boolean
    now?: Date
  }): Promise<{ fromCache: boolean; apiCallsConsumed: number; data: T; quota: DingTalkQuotaStatus }> {
    const now = args.now ?? new Date()
    const nowMs = now.getTime()
    const cached = this.sharedCache.get(args.sourceKey)
    if (cached && cached.expiresAt > nowMs) {
      return {
        fromCache: true,
        apiCallsConsumed: 0,
        data: cached.data as T,
        quota: this.status(now)
      }
    }
    const quota = this.consume(args.isBoss, 1, {
      channel: args.channel,
      shortcode: args.shortcode,
      enforceWorkingHours: args.enforceWorkingHours ?? true,
      now
    })
    const data = await args.fetcher()
    this.sharedCache.set(args.sourceKey, {
      expiresAt: nowMs + Math.max(60_000, args.ttlMs ?? MIN_EMPLOYEE_DWS_POLL_SECONDS * 1000),
      data
    })
    return { fromCache: false, apiCallsConsumed: 1, data, quota }
  }

  /** Reserved DingTalk Stream subscription hook (0 polling quota consumption). */
  registerStreamHandler(topic: string, handler: (payload: Record<string, unknown>) => void): void {
    const list = this.streamHandlers.get(topic) ?? []
    list.push(handler)
    this.streamHandlers.set(topic, list)
  }

  dispatchStreamEvent(topic: string, payload: Record<string, unknown>): number {
    const list = this.streamHandlers.get(topic) ?? []
    for (const fn of list) {
      fn(payload)
    }
    return list.length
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
  clientRequestId?: string
}

export function validateCostLedgerCommitInput(
  actor: FengshenUserContext,
  input: CostLedgerCommitInput
): void {
  if (!input || typeof input !== 'object') {
    throw new Error('入账提交参数无效。')
  }
  // R2 strict structural field whitelist: reject ANY unknown JSON key!
  for (const key of Object.keys(input as Record<string, unknown>)) {
    if (!ALLOWED_COST_COMMIT_KEYS.has(key)) {
      throw new Error(`检测到白名单之外的非法字段（${key}），已拦截。`)
    }
  }

  const canWrite =
    actor.isBoss ||
    actor.role === 'finance' ||
    actor.role === 'caopan' ||
    actor.roleCodes.includes('caopan') ||
    actor.roleCodes.includes('finance')
  if (!canWrite) {
    throw new Error('仅老板或具备财务入账权限的岗位可提交线下成本底账。')
  }
  if (input.userConfirmed !== true) {
    throw new Error('线下成本入账必须由用户在确认卡点击「批准入账」后才能提交。')
  }
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(input.billMonth)) {
    throw new Error('账单月份格式无效，应为 YYYY-MM。')
  }
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(input.scopeKey) || RAW_SQL_INJECTION_RE.test(input.scopeKey)) {
    throw new Error('属地范围标识无效。')
  }
  if (input.entryStatus !== 'official' && input.entryStatus !== 'provisional') {
    throw new Error('入账状态仅支持 official 或 provisional。')
  }
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 0) {
    throw new Error('缺少有效的乐观锁版本号。')
  }
  if (!input.auditNote.trim() || input.auditNote.trim().length > 300) {
    throw new Error('请填写 1~300 字的入账或改口留痕说明。')
  }
  if (RAW_SQL_INJECTION_RE.test(input.auditNote)) {
    throw new Error('入账说明包含非法 SQL 片段，已拦截。')
  }
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 50) {
    throw new Error('请提供 1~50 条成本明细项。')
  }
  for (const item of input.items) {
    if (!item || typeof item !== 'object') {
      throw new Error('成本明细格式无效。')
    }
    for (const k of Object.keys(item as Record<string, unknown>)) {
      if (!ALLOWED_COST_ITEM_KEYS.has(k)) {
        throw new Error(`成本明细包含非法字段（${k}），已拦截。`)
      }
    }
    if (!item.category?.trim() || RAW_SQL_INJECTION_RE.test(item.category)) {
      throw new Error('成本科目名称无效或包含非法 SQL 片段。')
    }
    if (typeof item.amount !== 'number' || !Number.isFinite(item.amount) || item.amount < 0) {
      throw new Error('成本金额无效。')
    }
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
    items: args.input.items,
    ...(args.input.clientRequestId ? { client_request_id: args.input.clientRequestId } : {})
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
    .replace(/(?:\u00a5|\uffe5)\s*\d[\d,]*(?:\.\d+)?|\b\d{3,}(?:\.\d+)?\s*(?:\u5143|\u4e07\u5143|\u5757)/g, '<redacted_amount>')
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

export type DingTalkCapabilityStatus = {
  id: 'contact' | 'im' | 'todo' | 'oa' | 'drive'
  label: string
  ready: boolean
  hint: string
}

export type DingTalkConnectionStatusResult = {
  status: 'connected' | 'not_bound' | 'expired' | 'unavailable'
  accountName: string | null
  orgName: string | null
  checkedAt: string
  message: string | null
  capabilities: DingTalkCapabilityStatus[]
}

function buildCapabilityList(ready: boolean): DingTalkCapabilityStatus[] {
  const hint = ready ? '已就绪' : '扫码绑定后启用'
  return [
    { id: 'contact', label: '通讯录与组织查人', ready, hint },
    { id: 'im', label: '群聊消息阅读与早报推送', ready, hint },
    { id: 'todo', label: '个人待办查询与创建', ready, hint },
    { id: 'oa', label: 'OA 待我审批调阅', ready, hint },
    { id: 'drive', label: '钉钉在线表格与云盘读写', ready, hint }
  ]
}

function formatNowCstTime(): string {
  const cst = new Date(Date.now() + 8 * 3600 * 1000)
  const hh = String(cst.getUTCHours()).padStart(2, '0')
  const mm = String(cst.getUTCMinutes()).padStart(2, '0')
  return `刚刚（${hh}:${mm}）`
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function pickString(obj: Record<string, unknown> | null, keys: readonly string[]): string | null {
  if (!obj) {
    return null
  }
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      return val.trim()
    }
  }
  return null
}

export type DwsExecFn = (
  file: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv
    timeout: number
    windowsHide: boolean
    maxBuffer: number
  }
) => Promise<{ stdout: string; stderr?: string }>

const defaultDwsExec: DwsExecFn = (file, args, options) =>
  execFileAsync(file, args, { ...options, shell: false })

function resolveValidatedUserDwsEnv(tenantRoot: string, userId: number): NodeJS.ProcessEnv {
  const layout = userDirectoryLayout(tenantRoot, userId)
  const usersRoot = join(resolve(tenantRoot), 'users')
  // Check canonical containment BEFORE mkdirSync so symlink escapes are rejected untouched.
  const safeUserRoot = assertPathInsideRoot(usersRoot, layout.userRoot)
  const safeWorkspace = assertPathInsideRoot(safeUserRoot, layout.workspaceDir)
  const safeDwsDir = assertPathInsideRoot(safeUserRoot, layout.dwsDir)
  const safeKeychainDir = assertPathInsideRoot(safeUserRoot, layout.dwsKeychainDir)
  ensureUserDirectories(tenantRoot, userId)
  // Re-verify canonical containment after ensuring directories exist.
  assertPathInsideRoot(safeUserRoot, safeWorkspace)
  assertPathInsideRoot(safeUserRoot, safeDwsDir)
  assertPathInsideRoot(safeUserRoot, safeKeychainDir)
  return {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: safeWorkspace,
    DWS_CONFIG_DIR: safeDwsDir,
    DWS_KEYCHAIN_DIR: safeKeychainDir,
    DWS_NO_UPDATE_CHECK: '1',
    NO_COLOR: '1'
  }
}

/**
 * Probes per-user isolated DingTalk workspace auth status via read-only `dws` JSON commands.
 * Never invokes a shell, validates `u_<uid>` directory containment, uses sanitized minimal env,
 * and never exposes raw CLI output or credentials.
 */
export async function probeUserDingTalkStatus(args: {
  tenantRoot: string
  userId: number
  timeoutMs?: number
  execImpl?: DwsExecFn
}): Promise<DingTalkConnectionStatusResult> {
  const env = resolveValidatedUserDwsEnv(args.tenantRoot, args.userId)
  const execImpl = args.execImpl ?? defaultDwsExec
  const checkedAt = formatNowCstTime()
  const timeout = Math.min(Math.max(1_000, args.timeoutMs ?? 5_000), 10_000)

  try {
    const { stdout } = await execImpl('dws', ['auth', 'status', '--readonly', '-f', 'json'], {
      env,
      timeout,
      windowsHide: true,
      maxBuffer: 256 * 1024
    })
    const parsed = parseJsonSafe(stdout)
    const nested =
      parsed?.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
        ? (parsed.data as Record<string, unknown>)
        : parsed
    const rawState = String(
      nested?.status ?? nested?.state ?? (nested?.authenticated === true ? 'connected' : '')
    ).toLowerCase()
    const isConnected =
      nested?.authenticated === true ||
      nested?.loggedIn === true ||
      nested?.bound === true ||
      rawState === 'ok' ||
      rawState === 'authenticated' ||
      rawState === 'connected' ||
      rawState === 'valid'
    const isExpired = rawState.includes('expir') || rawState === 'auth_expired'

    if (isExpired) {
      return {
        status: 'expired',
        accountName: null,
        orgName: null,
        checkedAt,
        message: '钉钉工作区授权凭证已过期，请重新扫码绑定。',
        capabilities: buildCapabilityList(false)
      }
    }
    if (!isConnected) {
      return {
        status: 'not_bound',
        accountName: null,
        orgName: null,
        checkedAt,
        message: '当前席位尚未绑定钉钉工作区，扫码后即可启用协同能力。',
        capabilities: buildCapabilityList(false)
      }
    }

    let accountName = pickString(nested, ['name', 'userName', 'username', 'nick'])
    let orgName = pickString(nested, ['orgName', 'corpName', 'organization', 'company'])

    if (!accountName || !orgName) {
      try {
        const meRes = await execImpl('dws', ['contact', '+me', '-f', 'json'], {
          env,
          timeout,
          windowsHide: true,
          maxBuffer: 256 * 1024
        })
        const meParsed = parseJsonSafe(meRes.stdout)
        const meData =
          meParsed?.data && typeof meParsed.data === 'object' && !Array.isArray(meParsed.data)
            ? (meParsed.data as Record<string, unknown>)
            : meParsed
        accountName = accountName ?? pickString(meData, ['name', 'displayName', 'nick', 'userName'])
        orgName = orgName ?? pickString(meData, ['orgName', 'corpName', 'organization'])
      } catch {
        // Auth is already verified; contact lookup is best-effort for display name.
      }
    }

    return {
      status: 'connected',
      accountName: accountName ?? '已绑定钉钉账号',
      orgName,
      checkedAt,
      message: null,
      capabilities: buildCapabilityList(true)
    }
  } catch (err) {
    if (err instanceof MultiUserAccessError) {
      throw err
    }
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT') {
      return {
        status: 'not_bound',
        accountName: null,
        orgName: null,
        checkedAt,
        message: '当前环境尚未启用钉钉工作区协同通道，请联系管理员核验部署。',
        capabilities: buildCapabilityList(false)
      }
    }
    return {
      status: 'not_bound',
      accountName: null,
      orgName: null,
      checkedAt,
      message: '尚未检测到有效的钉钉工作区授权，请扫码绑定后重试。',
      capabilities: buildCapabilityList(false)
    }
  }
}

export type DingTalkDeviceBindChallenge = {
  verificationUrl: string
  userCode: string | null
  expiresInSeconds: number
}

export type DwsSpawnChild = TrackableProcessHandle & {
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  kill: (signal?: NodeJS.Signals | number) => boolean
  once: (event: string, listener: (...args: any[]) => void) => unknown
}

export type DwsSpawnFn = (
  file: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv
    stdio: ['ignore', 'pipe', 'pipe']
    windowsHide: boolean
    shell: false
  }
) => DwsSpawnChild

const defaultDwsSpawn: DwsSpawnFn = (file, args, options) =>
  spawn(file, [...args], options) as unknown as DwsSpawnChild

const DINGTALK_BIND_HARD_TIMEOUT_MS = 180_000
const DINGTALK_BIND_FIRST_PACKET_MS = 12_000

const activeDeviceBindByUser = new Map<
  number,
  { child: DwsSpawnChild; hardTimer: ReturnType<typeof setTimeout> }
>()

function isAllowedDingTalkBindUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return false
    }
    const host = parsed.hostname.trim().toLowerCase().replace(/\.$/, '')
    return host === 'dingtalk.com' || host.endsWith('.dingtalk.com')
  } catch {
    return false
  }
}

export function parseDingTalkDeviceBindOutput(raw: string): DingTalkDeviceBindChallenge | null {
  const urlMatches = raw.match(/https?:\/\/[^\s"'<>]+/gi) ?? []
  if (urlMatches.length === 0) {
    return null
  }
  const cleaned = urlMatches.map((u) => u.replace(/[),.;\]]+$/g, ''))
  // Prefer the pre-filled link carrying user_code= when dws prints both links.
  const preferred = cleaned.find((u) => /[?&]user_code=/i.test(u)) ?? cleaned[0]
  if (!isAllowedDingTalkBindUrl(preferred)) {
    throw new DingTalkPolicyError(
      'invalid_bind_url',
      '检测到非官方钉钉授权链接，已安全拦截，请稍后重试。'
    )
  }

  const codeMatch = raw.match(/(?:\u6388\u6743\u7801|user_code)\s*[:\uff1a=]\s*([A-Z0-9]{3,}(?:-[A-Z0-9]{2,})*)/i)
  let userCode = codeMatch ? codeMatch[1].trim() : null
  if (!userCode) {
    try {
      const fromQuery = new URL(preferred).searchParams.get('user_code')
      if (fromQuery && /^[A-Z0-9-]{3,32}$/i.test(fromQuery.trim())) {
        userCode = fromQuery.trim()
      }
    } catch {
      // Ignore query fallback error.
    }
  }

  const ttlMatch = raw.match(/(\d{2,4})\s*\u79d2\u540e\u8fc7\u671f/)
  const rawTtl = ttlMatch ? Number(ttlMatch[1]) : 180
  const expiresInSeconds = Number.isFinite(rawTtl)
    ? Math.max(30, Math.min(900, Math.floor(rawTtl)))
    : 180

  return {
    verificationUrl: preferred,
    userCode,
    expiresInSeconds
  }
}

function killBindChildSafe(child: DwsSpawnChild): void {
  try {
    child.kill('SIGTERM')
  } catch {
    // Best-effort cleanup.
  }
}

/**
 * Terminates any in-flight DingTalk device-bind child process owned by `userId`.
 */
export function cancelUserDingTalkDeviceBind(userId: number): { cancelled: boolean } {
  const existing = activeDeviceBindByUser.get(userId)
  if (!existing) {
    return { cancelled: false }
  }
  activeDeviceBindByUser.delete(userId)
  clearTimeout(existing.hardTimer)
  killBindChildSafe(existing.child)
  return { cancelled: true }
}

/**
 * Starts a single-instance headless `dws auth login --device --no-browser --recommend -y`
 * challenge inside the caller's validated `u_<uid>` isolated directory, parses the official
 * `https://*.dingtalk.com` verification URL & userCode from stderr/stdout, and keeps the child
 * tracked with a 180s hard timeout for automatic offboarding/cancel cleanup.
 */
export async function startUserDingTalkDeviceBind(args: {
  tenantRoot: string
  userId: number
  timeoutMs?: number
  firstPacketTimeoutMs?: number
  spawnImpl?: DwsSpawnFn
  onChildSpawned?: (child: TrackableProcessHandle) => void
}): Promise<DingTalkDeviceBindChallenge> {
  const env = resolveValidatedUserDwsEnv(args.tenantRoot, args.userId)
  cancelUserDingTalkDeviceBind(args.userId)

  const spawnImpl = args.spawnImpl ?? defaultDwsSpawn
  const hardTimeoutMs = Math.min(
    Math.max(5_000, args.timeoutMs ?? DINGTALK_BIND_HARD_TIMEOUT_MS),
    DINGTALK_BIND_HARD_TIMEOUT_MS
  )
  const firstPacketMs = Math.min(
    Math.max(500, args.firstPacketTimeoutMs ?? DINGTALK_BIND_FIRST_PACKET_MS),
    30_000
  )

  let child: DwsSpawnChild
  try {
    child = spawnImpl(
      'dws',
      ['auth', 'login', '--device', '--no-browser', '--recommend', '-y'],
      {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false
      }
    )
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT') {
      throw new DingTalkPolicyError(
        'dws_unavailable',
        '当前环境尚未启用钉钉工作区协同通道，请联系管理员核验部署。'
      )
    }
    throw new DingTalkPolicyError('bind_start_failed', '发起钉钉扫码授权失败，请稍后重试。')
  }

  args.onChildSpawned?.(child)

  const hardTimer = setTimeout(() => {
    const current = activeDeviceBindByUser.get(args.userId)
    if (current?.child === child) {
      activeDeviceBindByUser.delete(args.userId)
    }
    killBindChildSafe(child)
  }, hardTimeoutMs)
  hardTimer.unref?.()

  activeDeviceBindByUser.set(args.userId, { child, hardTimer })

  const releaseIfCurrent = (): void => {
    const current = activeDeviceBindByUser.get(args.userId)
    if (current?.child === child) {
      activeDeviceBindByUser.delete(args.userId)
      clearTimeout(current.hardTimer)
    }
  }

  return await new Promise<DingTalkDeviceBindChallenge>((resolveChallenge, rejectChallenge) => {
    let settled = false
    let buffered = ''

    const firstTimer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      releaseIfCurrent()
      killBindChildSafe(child)
      rejectChallenge(
        new DingTalkPolicyError('bind_timeout', '获取钉钉授权二维码超时，请点击刷新重试。')
      )
    }, firstPacketMs)
    firstTimer.unref?.()

    const fail = (err: Error): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(firstTimer)
      releaseIfCurrent()
      killBindChildSafe(child)
      rejectChallenge(err)
    }

    const onChunk = (chunk: Buffer | string): void => {
      if (settled) {
        return
      }
      if (buffered.length < 64 * 1024) {
        buffered += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      }
      try {
        const challenge = parseDingTalkDeviceBindOutput(buffered)
        if (challenge) {
          settled = true
          clearTimeout(firstTimer)
          resolveChallenge(challenge)
        }
      } catch (err) {
        fail(err instanceof Error ? err : new DingTalkPolicyError('invalid_bind_url', '授权链接校验失败。'))
      }
    }

    child.stdout?.on('data', onChunk)
    child.stderr?.on('data', onChunk)

    child.once('error', (err: unknown) => {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      releaseIfCurrent()
      if (code === 'ENOENT') {
        fail(
          new DingTalkPolicyError(
            'dws_unavailable',
            '当前环境尚未启用钉钉工作区协同通道，请联系管理员核验部署。'
          )
        )
        return
      }
      fail(new DingTalkPolicyError('bind_start_failed', '发起钉钉扫码授权失败，请稍后重试。'))
    })

    child.once('close', () => {
      releaseIfCurrent()
      if (!settled) {
        fail(
          new DingTalkPolicyError(
            'bind_exited_early',
            '钉钉授权服务已提前退出，请重新点击刷新二维码。'
          )
        )
      }
    })
  })
}

export async function disconnectUserDingTalkWorkspace(args: {
  tenantRoot: string
  userId: number
  timeoutMs?: number
  execImpl?: DwsExecFn
}): Promise<{ disconnected: true }> {
  const env = resolveValidatedUserDwsEnv(args.tenantRoot, args.userId)
  cancelUserDingTalkDeviceBind(args.userId)
  const execImpl = args.execImpl ?? defaultDwsExec
  const timeout = Math.min(Math.max(1_000, args.timeoutMs ?? 5_000), 10_000)
  try {
    await execImpl('dws', ['auth', 'logout', '-f', 'json'], {
      env,
      timeout,
      windowsHide: true,
      maxBuffer: 128 * 1024
    })
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code !== 'ENOENT') {
      throw new DingTalkPolicyError('disconnect_failed', '断开钉钉工作区连接失败，请稍后重试。')
    }
  }
  return { disconnected: true }
}
