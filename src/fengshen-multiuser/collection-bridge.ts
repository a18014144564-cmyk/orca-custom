import { randomUUID } from 'node:crypto'
import { realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { signHmacHeaders } from './internal-hmac-server'
import { assertPathInsideRoot, ensureUserDirectories } from './tenant-directory-router'
import type { FengshenUserContext } from './types'

export type CollectionOverallStatus =
  | 'normal'
  | 'collecting'
  | 'paused_login_expired'
  | 'paused_company_mismatch'
  | 'locked'
  | 'disabled'
  | 'unknown'
export type CollectionMode = 'cloud' | 'local_extension'
export type CollectionSuggestedAction =
  | 'relogin_required'
  | 'company_mismatch'
  | 'unlock_and_retry'
  | 'switch_to_cloud'
  | 'escalate_to_ops'
  | 'none'
type CollectionScheduleMode = 'interval' | 'times' | null
export type CollectionTaskStatus = {
  taskKey: string
  name: string
  status: 'success' | 'running' | 'pending' | 'failed' | 'paused' | 'disabled' | 'unknown'
  lastSuccessAt: string | null
  failureSummary: string | null
  enabled?: boolean
  statusLabel?: string
  scheduleMode?: CollectionScheduleMode
  intervalMinutes?: number | null
  scheduledTimes?: string[]
}
export type CollectionAccountTaskStatus = Pick<
  CollectionTaskStatus,
  'taskKey' | 'status' | 'lastSuccessAt'
> & { taskLabel: string; statusLabel: string }
type CollectionAccountStatus = CollectionOverallStatus | 'pending' | 'attention' | 'needs_attention'
export type CollectionAccountSummary = {
  accountId: string
  agencyName: string
  status: CollectionAccountStatus
  statusLabel: string
  lastSuccessAt: string | null
  enabledTaskCount: number
  succeededTaskCount: number
  attentionTaskCount: number
  tasks: CollectionAccountTaskStatus[]
}
export type CollectionDiagnosis = {
  reason: string | null
  suggestion: string | null
  suggestedAction: CollectionSuggestedAction
  accounts?: CollectionAccountSummary[]
  tasks?: CollectionTaskStatus[]
}
export type CollectionStatusPayload = {
  overallStatus: CollectionOverallStatus
  mode: CollectionMode | null
  lastSuccessAt: string | null
  canManage: boolean
  diagnosis: CollectionDiagnosis
  tasks: CollectionTaskStatus[]
  accounts?: CollectionAccountSummary[]
}
export type CollectionActionInput =
  | { action: 'unlock_and_retry'; taskKey?: string; task_key?: string }
  | { action: 'trigger'; taskKey?: string; accountId?: string; account_id?: string }
  | { action: 'switch_mode'; mode: CollectionMode }
export type CollectionActionResult = {
  ok: true
  message?: string
  queued?: boolean
  accountId?: string
  accountIds?: string[]
  taskKeys?: string[]
}
export type CollectionScheduleResult = {
  ok: true
  action: 'update_schedule'
  taskKey: string
  taskLabel?: string
  accountId: string | null
  schedule: {
    scheduleMode: CollectionScheduleMode
    enabled?: boolean
    intervalMinutes?: number
    scheduledTimes?: string[]
  }
  message?: string
  retryAfterSeconds?: number
}
export type CollectionAdvisorContext = {
  summary: string
  reason: string
  guidance: string
  accountsSummary?: string
  scheduleSummary?: string
}
export type RemoteLoginTicketResult = { ticket: string; expiresInSeconds: number; wsPath: string }
export type RemoteLoginRecheckOutcome = 'recovered' | 'rechecking' | 'needs_attention'
export type RemoteLoginRecheckResult = {
  outcome: RemoteLoginRecheckOutcome
  message: string
  recheckTriggered: boolean
  readOnlyGrace: boolean
  diagnosis: CollectionDiagnosis & { code: string }
}

type CollectionLoopbackOptions = {
  actor: Pick<FengshenUserContext, 'tenantId' | 'tenantSlug' | 'userId'>
  authGateUrl: string
  hmacSecret: string
  fetchImpl?: typeof fetch
}
type JsonObject = Record<string, unknown>
const UNAVAILABLE_MESSAGE = '暂时无法查看采集服务，请稍后重试。'

type CollectionManager = Pick<FengshenUserContext, 'isBoss' | 'isSuperAdmin' | 'role' | 'roleCodes'>
export function canManageCollectionUser(user: CollectionManager): boolean {
  return (
    user.isBoss === true ||
    user.isSuperAdmin === true ||
    user.role === 'owner' ||
    user.role === 'admin' ||
    user.role === 'caopan' ||
    (Array.isArray(user.roleCodes) &&
      user.roleCodes.some((code) => code === 'boss' || code === 'caopan' || code === 'admin'))
  )
}

export class CollectionBridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'CollectionBridgeError'
  }
}
function unavailable(): CollectionBridgeError {
  return new CollectionBridgeError('collection_unavailable', UNAVAILABLE_MESSAGE)
}
function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {}
}
function safeMessage(value: unknown, maxLength = 180): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim()
  return text.length <= maxLength &&
    /^[\p{Script=Han}0-9 \uFF0C\u3002\uFF01\uFF1F\uFF1B\u3001\uFF1A\u201C\u201D\u2018\u2019\uFF08\uFF09\u300A\u300B\u300C\u300D\u2026\u2014,.!?:;()-]+$/u.test(
      text
    ) &&
    /\p{Script=Han}/u.test(text) &&
    !/4403|4409|\u6570\u636E\u5E93|\u5806\u6808|\u5BC6\u94A5|\u9274\u6743|\u4EE4\u724C|\u8FDE\u63A5\u5668|\u5BB9\u5668|\u811A\u672C|\u63A5\u53E3|\u8DEF\u5F84|\u9519\u8BEF\u7801|\u53E3\u4EE4|\u4F1A\u8BDD\u51ED\u636E/.test(
      text
    )
    ? text
    : null
}
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
const NAIVE_ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/

function formatBeijingIsoTime(epochMs: number): string {
  const shifted = new Date(epochMs + BEIJING_OFFSET_MS)
  const yyyy = shifted.getUTCFullYear()
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(shifted.getUTCDate()).padStart(2, '0')
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0')
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+08:00`
}

function readTime(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  const candidate = NAIVE_ISO_DATETIME_RE.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}+08:00`
    : trimmed
  const parsed = Date.parse(candidate)
  return Number.isFinite(parsed) ? formatBeijingIsoTime(parsed) : null
}
function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}
function readRetryAfterSeconds(payload: JsonObject): number | undefined {
  return nonNegativeInteger(payload.retryAfterSeconds ?? payload.retry_after_seconds)
}
type CollectionRoute =
  | 'status'
  | 'diagnose'
  | 'action'
  | 'schedule'
  | 'remote-login/ticket'
  | 'remote-login/recheck'
function upstreamError(
  status: number,
  payload: JsonObject,
  route: CollectionRoute,
  retryAfterHeader?: string | null
): CollectionBridgeError {
  const remoteLogin = route.startsWith('remote-login/')
  const defaults: Record<number, [string, string]> = {
    400: ['invalid_collection_request', '这项采集操作无法执行，请检查选项后重试。'],
    401: ['unauthorized', '登录身份已失效，请重新登录。'],
    403: ['forbidden', '只有企业管理员可以执行这项采集操作。'],
    404: ['collection_not_found', '未找到对应的采集任务，请刷新状态后重试。'],
    409: ['collection_conflict', '当前状态不适合执行此操作，请刷新状态后重试。'],
    429: ['collection_rate_limited', '操作太频繁，请稍等片刻再试。'],
    503: ['collection_unavailable', '采集服务暂不可用，请稍后重试。']
  }
  const [fallbackCode, fallbackMessage] =
    remoteLogin && status === 403
      ? ['forbidden', '只有企业管理员可以远程登录风神或复检采集状态。']
      : remoteLogin && status === 503
        ? ['collection_unavailable', '远程登录服务暂不可用，请稍后重试。']
        : (defaults[status] ?? ['collection_unavailable', UNAVAILABLE_MESSAGE])
  if (status >= 500 && !(status === 503 && (remoteLogin || route === 'schedule'))) {
    return unavailable()
  }
  const error = asObject(payload.error)
  const detail = asObject(payload.detail)
  const code = payload.code ?? error.code ?? detail.code ?? payload.error
  const retryAfterSeconds =
    status === 429
      ? (readRetryAfterSeconds(payload) ??
        readRetryAfterSeconds(error) ??
        readRetryAfterSeconds(detail) ??
        readRetryAfterSeconds(asObject(payload.data ?? payload.result)) ??
        (retryAfterHeader && /^[0-9]+$/.test(retryAfterHeader)
          ? nonNegativeInteger(Number(retryAfterHeader))
          : undefined))
      : undefined
  return new CollectionBridgeError(
    typeof code === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(code) ? code : fallbackCode,
    safeMessage(payload.message) ??
      safeMessage(error.message) ??
      safeMessage(detail.message) ??
      safeMessage(payload.error) ??
      safeMessage(payload.detail) ??
      fallbackMessage,
    retryAfterSeconds
  )
}

function collectionUrl(authGateUrl: string, path: string): URL {
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/.exec(authGateUrl)
  const port = Number(match?.[1])
  if (match?.[0] !== authGateUrl || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new CollectionBridgeError('invalid_collection_endpoint', UNAVAILABLE_MESSAGE)
  }
  return new URL(path, `http://127.0.0.1:${port}`)
}
function actorFields(actor: CollectionLoopbackOptions['actor']) {
  return { user_id: actor.userId, tenant_id: actor.tenantId, tenant_slug: actor.tenantSlug }
}
async function requestCollection(
  { actor, authGateUrl, hmacSecret, fetchImpl = fetch }: CollectionLoopbackOptions,
  route: CollectionRoute,
  actionFields?: JsonObject
): Promise<JsonObject> {
  const path = `/internal/collection/${route}`
  const url = collectionUrl(authGateUrl, path)
  if (!hmacSecret) {
    throw unavailable()
  }
  const { tenant_id, tenant_slug, user_id } = actorFields(actor)
  const method = route === 'status' ? 'GET' : 'POST'
  const body =
    method === 'GET'
      ? undefined
      : JSON.stringify({ ...actionFields, tenant_id, tenant_slug, actor: actorFields(actor) })
  if (method === 'GET') {
    url.search = new URLSearchParams({
      tenant_id: String(tenant_id),
      tenant_slug,
      user_id: String(user_id)
    }).toString()
  }
  const bodyBytes = body === undefined ? Buffer.alloc(0) : Buffer.from(body, 'utf8')
  try {
    const signPath = method === 'GET' ? `${path}${url.search}` : path
    const headers = signHmacHeaders(hmacSecret, method, signPath, bodyBytes)
    const response = await fetchImpl(url.toString(), {
      method,
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    const json: unknown = await response.json().catch(() => null)
    const payload = asObject(json)
    if (!response.ok) {
      throw upstreamError(response.status, payload, route, response.headers?.get('Retry-After'))
    }
    if (response.status === 204 && route === 'action') {
      return {}
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw unavailable()
    }
    if (payload.ok === false) {
      throw upstreamError(400, payload, route)
    }
    const result = asObject(payload.data ?? payload.result ?? payload)
    const retryAfterSeconds = readRetryAfterSeconds(result) ?? readRetryAfterSeconds(payload)
    return {
      ...(payload.message !== undefined && { message: payload.message }),
      ...result,
      ...(retryAfterSeconds !== undefined && { retryAfterSeconds })
    }
  } catch (error) {
    if (error instanceof CollectionBridgeError) {
      throw error
    }
    throw unavailable()
  }
}

function aliasMap<Key extends string>(groups: Record<Key, readonly string[]>): Map<unknown, Key> {
  const map = new Map<unknown, Key>()
  for (const key of Object.keys(groups) as Key[]) {
    for (const alias of [key, ...groups[key]]) {
      map.set(alias, key)
    }
  }
  return map
}
const OVERALL_STATUS = aliasMap<Exclude<CollectionOverallStatus, 'unknown'>>({
  normal: ['ok', 'healthy'],
  collecting: ['running'],
  paused_login_expired: ['login_expired', 'reauth_required'],
  paused_company_mismatch: ['company_mismatch', 'enterprise_mismatch'],
  locked: ['error_locked', 'locked_error'],
  disabled: ['not_enabled', 'inactive']
})
const TASK_STATUS = aliasMap<Exclude<CollectionTaskStatus['status'], 'unknown'>>({
  success: ['ok', 'normal', 'succeeded'],
  running: ['collecting'],
  pending: ['idle', 'queued'],
  failed: ['error', 'locked'],
  paused: [
    'reauth_required',
    'enterprise_mismatch',
    'paused_login_expired',
    'paused_company_mismatch'
  ],
  disabled: []
})
const ACCOUNT_STATUS = aliasMap({
  pending: ['idle', 'waiting'],
  attention: [],
  needs_attention: ['failed', 'error', 'partial', 'paused'],
  normal: ['success', 'succeeded']
})
const ACTION_MODE = aliasMap({ cloud_managed: ['cloud'], computer_sync: ['local_extension'] })
function readMode(value: unknown): CollectionMode | null {
  const mode = ACTION_MODE.get(value)
  if (mode === 'cloud_managed' || value === 'cloud_hosted') {
    return 'cloud'
  }
  return mode === 'computer_sync' || value === 'local' || value === 'extension'
    ? 'local_extension'
    : null
}
function readDiagnosis(payload: JsonObject): CollectionDiagnosis {
  const diagnosis = asObject(payload.diagnosis)
  const action =
    diagnosis.suggestedAction ??
    diagnosis.suggested_action ??
    payload.suggestedAction ??
    payload.suggested_action
  return {
    suggestedAction:
      typeof action === 'string' && Object.hasOwn(ACTION_GUIDANCE, action)
        ? (action as CollectionSuggestedAction)
        : 'none',
    reason: safeMessage(diagnosis.reason ?? diagnosis.summary ?? payload.reason ?? payload.summary),
    suggestion: safeMessage(
      diagnosis.suggestion ?? diagnosis.advice ?? payload.suggestion ?? payload.advice
    )
  }
}
function isTaskKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
}
function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(value)
}
function readOptionalAccountId(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  if (!isAccountId(value)) {
    throw new CollectionBridgeError('invalid_account_id', '指定的城市企业账号格式无效。')
  }
  return value
}
function readAccountTarget(input: JsonObject): string | undefined {
  const accountId = readOptionalAccountId(input.accountId)
  const snakeCaseId = readOptionalAccountId(input.account_id)
  return accountId ?? snakeCaseId
}
function readAliasedField(item: JsonObject, camel: string, snake: string): unknown {
  return item[camel] === undefined ? item[snake] : item[camel]
}
function minimumInterval(taskKey: string): number {
  return taskKey === 'realtime' ? 10 : 30
}
function readIntervalMinutes(value: unknown, taskKey: string): number | undefined {
  const interval = nonNegativeInteger(value)
  return interval !== undefined && interval >= minimumInterval(taskKey) && interval <= 1440
    ? interval
    : undefined
}
function readScheduledTimes(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 6) {
    return undefined
  }
  const times = new Set<string>()
  for (const time of value) {
    if (typeof time !== 'string' || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) {
      return undefined
    }
    times.add(time)
  }
  return [...times].sort()
}
function readTaskSchedule(
  item: JsonObject,
  taskKey: string
): Pick<CollectionTaskStatus, 'enabled' | 'scheduleMode' | 'intervalMinutes' | 'scheduledTimes'> {
  const { enabled } = item
  const mode = readAliasedField(item, 'scheduleMode', 'schedule_mode')
  const interval = readAliasedField(item, 'intervalMinutes', 'interval_minutes')
  const intervalMinutes = interval === null ? null : readIntervalMinutes(interval, taskKey)
  const scheduledTimes = readScheduledTimes(item.scheduledTimes ?? item.scheduled_times)
  return {
    ...(typeof enabled === 'boolean' && { enabled }),
    ...((mode === 'interval' || mode === 'times' || mode === null) && { scheduleMode: mode }),
    ...(intervalMinutes !== undefined && { intervalMinutes }),
    ...(scheduledTimes !== undefined && { scheduledTimes })
  }
}
function isLegacyStoreLabel(value: unknown): boolean {
  return typeof value === 'string' && /^KA\s*\u95E8\u5E97\u8FBE\u6807$/i.test(value.trim())
}
function readTaskLabel(value: unknown): string | null {
  return isLegacyStoreLabel(value) ? '门店达标' : safeMessage(value)
}
function readTask(task: unknown): CollectionTaskStatus | null {
  const item = asObject(task)
  const taskKey = item.taskKey ?? item.task_key ?? item.key ?? item.id
  if (!isTaskKey(taskKey)) {
    return null
  }
  const name =
    item.name ?? item.taskLabel ?? item.task_label ?? item.taskName ?? item.task_name ?? item.label
  const statusLabel = safeMessage(item.statusLabel ?? item.status_label)
  return {
    taskKey,
    name: isLegacyStoreLabel(name) ? 'KA门店达标' : (safeMessage(name) ?? ''),
    status: TASK_STATUS.get(item.status) ?? 'unknown',
    lastSuccessAt: readTime(item.lastSuccessAt ?? item.last_success_at),
    failureSummary: safeMessage(
      item.failureSummary ??
        item.failure_summary ??
        item.lastErrorSummary ??
        item.last_error_summary
    ),
    ...(statusLabel && { statusLabel }),
    ...readTaskSchedule({ ...item, ...asObject(item.schedule) }, taskKey)
  }
}
function readTasks(value: unknown): CollectionTaskStatus[] {
  return Array.isArray(value)
    ? value.map(readTask).filter((task): task is CollectionTaskStatus => task !== null)
    : []
}
function readAccountTasks(value: unknown): CollectionAccountTaskStatus[] {
  return readTasks(value).map(({ taskKey, name, status, statusLabel, lastSuccessAt }) => ({
    taskKey,
    taskLabel: readTaskLabel(name) ?? '',
    status,
    statusLabel: statusLabel ?? '',
    lastSuccessAt
  }))
}
function readAccounts(value: unknown): CollectionAccountSummary[] {
  if (!Array.isArray(value)) {
    return []
  }
  const accounts: CollectionAccountSummary[] = []
  for (const entry of value) {
    const item = asObject(entry)
    const accountId = item.accountId ?? item.account_id
    if (!isAccountId(accountId)) {
      continue
    }
    accounts.push({
      accountId,
      agencyName: safeMessage(item.agencyName ?? item.agency_name) ?? '',
      status: OVERALL_STATUS.get(item.status) ?? ACCOUNT_STATUS.get(item.status) ?? 'unknown',
      statusLabel: safeMessage(item.statusLabel ?? item.status_label) ?? '',
      lastSuccessAt: readTime(item.lastSuccessAt ?? item.last_success_at),
      enabledTaskCount: nonNegativeInteger(item.enabledTaskCount ?? item.enabled_task_count) ?? 0,
      succeededTaskCount:
        nonNegativeInteger(item.succeededTaskCount ?? item.succeeded_task_count) ?? 0,
      attentionTaskCount:
        nonNegativeInteger(item.attentionTaskCount ?? item.attention_task_count) ?? 0,
      tasks: readAccountTasks(item.tasks)
    })
  }
  return accounts
}

export async function fetchCollectionStatusLoopback(
  options: CollectionLoopbackOptions
): Promise<CollectionStatusPayload> {
  const payload = await requestCollection(options, 'status')
  const status = payload.overallStatus ?? payload.overall_status ?? payload.status
  if (
    typeof status !== 'string' &&
    !Array.isArray(payload.tasks) &&
    !Array.isArray(payload.accounts)
  ) {
    throw unavailable()
  }
  return {
    overallStatus: OVERALL_STATUS.get(status) ?? 'unknown',
    mode: readMode(payload.mode ?? payload.collectionMode ?? payload.collection_mode),
    lastSuccessAt: readTime(
      payload.lastSuccessAt ??
        payload.last_success_at ??
        payload.lastSyncSuccessAt ??
        payload.last_sync_success_at
    ),
    canManage: (payload.canManage ?? payload.can_manage) === true,
    diagnosis: readDiagnosis(payload),
    tasks: readTasks(payload.tasks),
    accounts: readAccounts(payload.accounts)
  }
}
export async function diagnoseCollectionLoopback(
  options: CollectionLoopbackOptions
): Promise<CollectionDiagnosis> {
  const payload = await requestCollection(options, 'diagnose')
  const diagnosis = asObject(payload.diagnosis)
  const accounts = payload.accounts ?? diagnosis.accounts
  const tasks = payload.tasks ?? diagnosis.tasks
  return {
    ...readDiagnosis(payload),
    ...(Array.isArray(accounts) && { accounts: readAccounts(accounts) }),
    ...(Array.isArray(tasks) && { tasks: readTasks(tasks) })
  }
}
export async function performCollectionActionLoopback({
  input,
  ...options
}: CollectionLoopbackOptions & { input: unknown }): Promise<CollectionActionResult> {
  const params = asObject(input)
  const { action, mode } = params
  const accountTarget = action === 'trigger' ? readAccountTarget(params) : undefined
  const taskKey = readAliasedField(params, 'taskKey', 'task_key')
  const upstreamMode = ACTION_MODE.get(mode)
  let fields: JsonObject
  if (action === 'unlock_and_retry' && (taskKey === undefined || isTaskKey(taskKey))) {
    fields = taskKey !== undefined ? { action, task_key: taskKey } : { action }
  } else if (action === 'trigger' && (taskKey === undefined || isTaskKey(taskKey))) {
    fields = { action, task_key: taskKey, account_id: accountTarget }
  } else if (action === 'switch_mode' && upstreamMode !== undefined) {
    fields = { action, mode: upstreamMode }
  } else {
    throw new CollectionBridgeError(
      'invalid_collection_action',
      '不支持这项采集操作，请检查选项后重试。'
    )
  }
  const payload = await requestCollection(options, 'action', fields)
  const message = safeMessage(payload.message)
  const { queued } = payload
  const accountId = payload.accountId ?? payload.account_id
  const accountIds = payload.accountIds ?? payload.account_ids
  const taskKeys = payload.taskKeys ?? payload.task_keys
  return {
    ok: true,
    ...(message && { message }),
    ...(typeof queued === 'boolean' && { queued }),
    ...(isAccountId(accountId) && { accountId }),
    ...(Array.isArray(accountIds) && { accountIds: accountIds.filter(isAccountId) }),
    ...(Array.isArray(taskKeys) && { taskKeys: taskKeys.filter(isTaskKey) })
  }
}

const SCHEDULE_TASK_LABELS = new Map([
  ['realtime', '实时经营'],
  ['attendance', '考勤'],
  ['schedule', '排班'],
  ['ka', '门店达标'],
  ['roster', '人员名单'],
  ['t1', '次日数据'],
  ['evaluation', '商站点评价'],
  ['hr', '人事与保险'],
  ['salary', '骑手薪资'],
  ['timeouts', '骑手超时'],
  ['risk', '申诉与安全'],
  ['compass', '罗盘与月度规则']
])
const LOW_FREQUENCY_SCHEDULE_TASKS = new Set([
  'evaluation',
  'hr',
  'salary',
  'timeouts',
  'risk',
  'compass'
])
const SCHEDULE_INPUT_FIELDS = new Set([
  'taskKey',
  'task_key',
  'accountId',
  'account_id',
  'enabled',
  'intervalMinutes',
  'interval_minutes',
  'scheduledTimes',
  'scheduled_times'
])
const SCHEDULE_IDENTITY_FIELDS = new Set([
  'tenantId',
  'tenant_id',
  'tenantSlug',
  'tenant_slug',
  'userId',
  'user_id',
  'actor',
  'username',
  'role',
  'roles',
  'roleCodes',
  'role_codes',
  'isBoss',
  'is_boss',
  'isSuperAdmin',
  'is_super_admin'
])

export async function updateCollectionScheduleLoopback({
  input,
  ...options
}: CollectionLoopbackOptions & { input: unknown }): Promise<CollectionScheduleResult> {
  const params = asObject(input)
  if (
    Object.keys(params).some(
      (key) => !SCHEDULE_INPUT_FIELDS.has(key) && !SCHEDULE_IDENTITY_FIELDS.has(key)
    )
  ) {
    throw new CollectionBridgeError(
      'unknown_schedule_fields',
      '只可调整采集开关、采集间隔或固定时间点。'
    )
  }
  const taskKey = readAliasedField(params, 'taskKey', 'task_key')
  if (typeof taskKey !== 'string' || !SCHEDULE_TASK_LABELS.has(taskKey)) {
    throw new CollectionBridgeError('invalid_task_key', '请选择有效的采集任务。')
  }
  const accountId = readAccountTarget(params)
  const { enabled } = params
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    throw new CollectionBridgeError('invalid_enabled', '请选择开启或关闭采集。')
  }
  const interval = params.intervalMinutes ?? params.interval_minutes
  const times = params.scheduledTimes ?? params.scheduled_times
  if (
    LOW_FREQUENCY_SCHEDULE_TASKS.has(taskKey) &&
    ((interval !== undefined && interval !== null) || (Array.isArray(times) && times.length === 0))
  ) {
    throw new CollectionBridgeError(
      'interval_not_supported',
      '商站点评价、人事与保险、骑手薪资、骑手超时、申诉与安全和罗盘与月度规则为每日整表同步，仅支持设置固定时间点，不支持按间隔轮采。'
    )
  }
  const intervalMinutes = readIntervalMinutes(interval, taskKey)
  if (interval !== undefined && interval !== null && intervalMinutes === undefined) {
    throw new CollectionBridgeError(
      'invalid_interval_minutes',
      `采集间隔请填写${minimumInterval(taskKey)}到1440之间的整数，单位是分钟。`
    )
  }
  const scheduledTimes = readScheduledTimes(times)
  if (times !== undefined && times !== null && scheduledTimes === undefined) {
    throw new CollectionBridgeError(
      'invalid_scheduled_times',
      '每天最多设置六个时间点，请按两位小时和两位分钟填写，例如上午九点写作09:00。'
    )
  }
  if (intervalMinutes !== undefined && scheduledTimes?.length) {
    throw new CollectionBridgeError(
      'conflicting_schedule_mode',
      '请在按间隔采集和按固定时间点采集中选择一种。'
    )
  }
  if (enabled === undefined && intervalMinutes === undefined && scheduledTimes === undefined) {
    throw new CollectionBridgeError(
      'empty_schedule_update',
      '请至少设置开关、采集间隔或固定时间点中的一项。'
    )
  }
  const payload = await requestCollection(options, 'schedule', {
    task_key: taskKey,
    account_id: accountId,
    enabled,
    interval_minutes: intervalMinutes,
    scheduled_times: scheduledTimes
  })
  const returnedAccount = readAliasedField(payload, 'accountId', 'account_id')
  const schedule = readTaskSchedule({ ...payload, ...asObject(payload.schedule) }, taskKey)
  const taskLabel = readTaskLabel(payload.taskLabel ?? payload.task_label)
  const message = safeMessage(payload.message)
  const retryAfterSeconds = readRetryAfterSeconds(payload)
  return {
    ok: true,
    action: 'update_schedule',
    taskKey,
    ...(taskLabel && { taskLabel }),
    accountId:
      returnedAccount === undefined
        ? (accountId ?? null)
        : isAccountId(returnedAccount)
          ? returnedAccount
          : null,
    schedule: {
      scheduleMode: schedule.scheduleMode ?? null,
      ...(schedule.enabled !== undefined && { enabled: schedule.enabled }),
      ...(typeof schedule.intervalMinutes === 'number' && {
        intervalMinutes: schedule.intervalMinutes
      }),
      ...(schedule.scheduledTimes !== undefined && { scheduledTimes: schedule.scheduledTimes })
    },
    ...(message && { message }),
    ...(retryAfterSeconds !== undefined && { retryAfterSeconds })
  }
}

export async function issueRemoteLoginTicketLoopback(
  options: CollectionLoopbackOptions
): Promise<RemoteLoginTicketResult> {
  const {
    ticket,
    expiresInSeconds = 60,
    wsPath
  } = await requestCollection(options, 'remote-login/ticket')
  if (
    typeof ticket !== 'string' ||
    ticket.length < 16 ||
    ticket.length > 256 ||
    /[^A-Za-z0-9_-]/.test(ticket) ||
    typeof expiresInSeconds !== 'number' ||
    !Number.isSafeInteger(expiresInSeconds) ||
    expiresInSeconds <= 0 ||
    wsPath !== '/orca-auth/remote-viewer/ws'
  ) {
    throw new CollectionBridgeError('collection_unavailable', '暂时无法打开登录画面，请稍后重试。')
  }
  return { ticket, expiresInSeconds, wsPath }
}

const RECHECK_MESSAGES: Record<RemoteLoginRecheckOutcome, string> = {
  recovered: '风神登录已恢复，采集可以继续更新。',
  rechecking: '正在确认登录和采集状态，请稍后刷新查看。',
  needs_attention: '采集尚未恢复，请查看下方的处理建议。'
}

export async function recheckRemoteLoginLoopback(
  options: CollectionLoopbackOptions
): Promise<RemoteLoginRecheckResult> {
  const payload = await requestCollection(options, 'remote-login/recheck')
  const diagnosis = asObject(payload.diagnosis)
  const { code } = diagnosis
  if (typeof code !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(code)) {
    throw unavailable()
  }
  const recheckTriggered = payload.recheckTriggered === true
  const outcome =
    code === 'normal' || code === 'collecting'
      ? 'recovered'
      : recheckTriggered || code === 'waiting'
        ? 'rechecking'
        : 'needs_attention'
  const diagnosisMessage = safeMessage(diagnosis.message)
  const normalized = readDiagnosis(payload)
  return {
    outcome,
    message: diagnosisMessage ?? safeMessage(payload.message) ?? RECHECK_MESSAGES[outcome],
    recheckTriggered,
    readOnlyGrace: payload.readOnlyGrace === true,
    diagnosis: { ...normalized, reason: normalized.reason ?? diagnosisMessage, code }
  }
}

const STATUS_DESCRIPTIONS: Record<CollectionOverallStatus, [string, string]> = {
  normal: ['正常', '目前没有发现让采集暂停的问题。'],
  collecting: ['采集中', '正在更新数据，还需要一点时间。'],
  paused_login_expired: ['登录过期暂停', '风神的登录已过期，需要重新登录才能继续更新。'],
  paused_company_mismatch: ['企业不匹配暂停', '风神登录的企业与当前企业不一致，已暂停更新。'],
  locked: ['异常锁死', '为避免反复失败，采集已暂停并开启保护。'],
  disabled: ['未启用', '本企业还没有开启数据采集。'],
  unknown: ['暂未确认', '目前还不能确认数据没有更新的原因。']
}
const ACTION_GUIDANCE: Record<CollectionSuggestedAction, [string, string]> = {
  relogin_required: ['风神需要重新登录后才能继续更新。', '重新登录风神'],
  company_mismatch: ['风神登录的企业与当前企业不一致。', '用正确的企业重新登录风神'],
  unlock_and_retry: ['采集已暂停，需解除保护后才能再次尝试。', '解除保护并重试'],
  switch_to_cloud: ['当前采集方式未能正常更新数据。', '切换为云端托管'],
  escalate_to_ops: ['这次异常需要运维团队进一步排查，暂时不用重复扫码。', '查看处理进展'],
  none: ['', '查看状态与处理建议']
}
export function isCollectionTroubleshootingQuery(text: string): boolean {
  const issue =
    /(?:\u91C7\u96C6|\u540C\u6B65|\u66F4\u65B0|\u5237\u65B0)[^\u3002\uFF01\uFF1F\uFF1B\n]{0,12}(?:\u5931\u8D25|\u62A5\u9519|\u505C\u4E86|\u6682\u505C|\u5F02\u5E38|\u72B6\u6001|\u8FDB\u5EA6|\u4E0D\u52A8|\u6CA1\u53CD\u5E94|\u4E0D\u6210\u529F|\u6CA1\u6210\u529F|\u600E\u4E48\u4E86|\u5361\u4F4F)/
  const stale =
    /(?:\u6570\u636E|\u62A5\u8868|\u770B\u677F|\u91C7\u96C6)[^\u3002\uFF01\uFF1F\uFF1B\n]{0,16}(?:\u6CA1(?:\u6709)?|\u4E0D|\u672A)[^\u3002\uFF01\uFF1F\uFF1B\n]{0,5}(?:\u66F4\u65B0|\u5237\u65B0|\u540C\u6B65|\u91C7\u96C6)/
  const question =
    /(?:\u4E3A\u4EC0\u4E48|\u600E\u4E48|\u4E3A\u4F55|\u5982\u4F55)(?:[^\u3002\uFF01\uFF1F\uFF1B\n]{0,8})(?:\u6CA1(?:\u6709)?\u66F4\u65B0|\u6CA1(?:\u6709)?\u5237\u65B0|\u6CA1(?:\u6709)?\u540C\u6B65|\u4E0D\u66F4\u65B0|\u4E0D\u5237\u65B0|\u4E0D\u540C\u6B65|\u6062\u590D\u91C7\u96C6)/
  const cities =
    /(?:\u57CE\u5E02|\u5168\u56FD|\u5404\u5730)[^\u3002\uFF01\uFF1F\uFF1B\n]{0,12}(?:\u91C7\u96C6|\u540C\u6B65)/
  const operations =
    /\u8865\u91C7|\u91C7\u96C6(?:\u9891\u7387|\u95F4\u9694|\u5B9A\u65F6|\u8BA1\u5212|\u65F6\u95F4)|\u5B9A\u65F6\u91C7\u96C6/
  const direct =
    /\u8BCA\u65AD\u91C7\u96C6|\u91C7\u96C6\u8BCA\u65AD|\u91C7\u96C6\u662F\u5426\u6B63\u5E38|\u91C7\u96C6\u6B63\u5E38\u5417|\u91C7\u96C6\u72B6\u6001|\u91C7\u96C6\u5931\u8D25|\u91C7\u96C6\u62A5\u9519|\u91C7\u96C6\u5F02\u5E38|\u91C7\u96C6\u8FDB\u5EA6|\u89E3\u9501\u91CD\u8BD5|\u89E3\u9664\u4FDD\u62A4|\u5B9A\u65F6\u91C7\u96C6/
  return (
    issue.test(text) ||
    stale.test(text) ||
    question.test(text) ||
    cities.test(text) ||
    operations.test(text) ||
    direct.test(text)
  )
}

const COLLECTION_TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'long',
  timeStyle: 'short',
  hourCycle: 'h23'
})
function describeAccountStatus(status: CollectionAccountStatus): string {
  if (status === 'attention' || status === 'needs_attention') {
    return '需关注'
  }
  return status === 'pending' ? '等待采集' : STATUS_DESCRIPTIONS[status][0]
}
function summarizeAccounts(accounts: CollectionAccountSummary[]): string {
  let normal = 0
  let collecting = 0
  const details = accounts.map((account, index) => {
    if (account.attentionTaskCount === 0) {
      if (account.status === 'normal') {
        normal++
      } else if (account.status === 'collecting') {
        collecting++
      }
    }
    const name = safeMessage(account.agencyName) ?? `已绑定城市${index + 1}`
    const label = safeMessage(account.statusLabel) ?? describeAccountStatus(account.status)
    const time = readTime(account.lastSuccessAt)
    const latest = time
      ? `最近成功同步于${COLLECTION_TIME_FORMAT.format(new Date(time))}`
      : '暂未查到成功同步的时间'
    return `${name}：${label}，${latest}。`
  })
  const attention = accounts.length - normal - collecting
  const inProgress = collecting ? `，采集中${collecting}个` : ''
  return [
    `共${accounts.length}个城市，正常${normal}个${inProgress}，需关注${attention}个。`,
    ...details
  ].join('\n')
}
function summarizeSchedules(tasks: CollectionTaskStatus[]): string {
  const lines: string[] = []
  for (const task of tasks) {
    const { enabled, scheduleMode, intervalMinutes, scheduledTimes } = readTaskSchedule(
      task,
      task.taskKey
    )
    if (
      enabled === undefined &&
      scheduleMode === undefined &&
      intervalMinutes === undefined &&
      scheduledTimes === undefined
    ) {
      continue
    }
    const name = readTaskLabel(task.name) ?? SCHEDULE_TASK_LABELS.get(task.taskKey) ?? '采集任务'
    const details: string[] = []
    if (enabled !== undefined) {
      details.push(enabled ? '已开启' : '已关闭')
    }
    if (scheduleMode !== 'interval' && scheduledTimes?.length) {
      details.push(`每天${scheduledTimes.join('、')}采集`)
    } else if (scheduleMode !== 'times' && typeof intervalMinutes === 'number') {
      details.push(`每隔${intervalMinutes}分钟采集一次`)
    } else if (
      scheduleMode !== undefined ||
      intervalMinutes !== undefined ||
      scheduledTimes !== undefined
    ) {
      details.push('暂未设置采集时间')
    }
    lines.push(`${name}：${details.join('，')}。`)
  }
  return lines.join('\n')
}
export function buildCollectionAdvisorContext(
  status: CollectionStatusPayload
): CollectionAdvisorContext {
  const [label, reason] = STATUS_DESCRIPTIONS[status.overallStatus]
  const [actionReason, nextStep] = ACTION_GUIDANCE[status.diagnosis.suggestedAction]
  const actionCopy = status.canManage ? `可${nextStep}。` : '如需处理，请联系企业管理员。'
  const statusHasSpecificCause =
    status.overallStatus !== 'normal' &&
    status.overallStatus !== 'unknown' &&
    status.overallStatus !== 'collecting'
  const accountsSummary = status.accounts?.length ? summarizeAccounts(status.accounts) : undefined
  const scheduleSummary = summarizeSchedules(status.tasks)
  return {
    summary: `当前数据采集状态：${label}。`,
    reason: statusHasSpecificCause ? reason : actionReason || reason,
    guidance: `请前往左侧「数据采集」页面，${actionCopy}参谋只查看状态，不会代为变更。`,
    ...(accountsSummary && { accountsSummary }),
    ...(scheduleSummary && { scheduleSummary })
  }
}
function appendAdvisorSection(sections: string[], title: string, text?: string): void {
  const lines = text
    ?.split('\n')
    .map((line) => safeMessage(line, 480))
    .filter(Boolean)
  if (lines?.length) {
    sections.push(`## ${title}`, ...lines.map(String))
  }
}
export function syncUserCollectionAdvisorContextFile(
  tenantRoot: string,
  userId: number,
  ctx: CollectionAdvisorContext
): void {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('无效的员工身份。')
  }
  const { workspaceDir } = ensureUserDirectories(tenantRoot, userId)
  const root = realpathSync.native(resolve(tenantRoot))
  const workspace = realpathSync.native(assertPathInsideRoot(root, workspaceDir))
  if (workspace !== resolve(root, relative(resolve(tenantRoot), resolve(workspaceDir)))) {
    throw new Error('无法确认员工工作区。')
  }
  const target = join(workspace, '.guanlan-collection-status.md')
  const temporary = `${target}.${randomUUID()}.tmp`
  const sections = [
    '# 数据采集只读摘要',
    `查看时间（北京时间）：${COLLECTION_TIME_FORMAT.format(new Date())}`,
    ...[ctx.summary, ctx.reason, ctx.guidance]
      .map((paragraph) => safeMessage(paragraph))
      .filter(Boolean)
      .map(String)
  ]
  appendAdvisorSection(sections, '各城市采集进度', ctx.accountsSummary)
  appendAdvisorSection(sections, '采集计划', ctx.scheduleSummary)
  const markdown = `${sections.join('\n\n')}\n`
  writeFileSync(temporary, markdown, { encoding: 'utf8', flag: 'wx', mode: 0o444 })
  try {
    renameSync(temporary, target)
  } finally {
    rmSync(temporary, { force: true })
  }
}
