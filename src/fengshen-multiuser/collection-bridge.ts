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
export type CollectionTaskStatus = {
  taskKey: string
  name: string
  status: 'success' | 'running' | 'pending' | 'failed' | 'paused' | 'disabled' | 'unknown'
  lastSuccessAt: string | null
  failureSummary: string | null
}
export type CollectionDiagnosis = {
  reason: string | null
  suggestion: string | null
  suggestedAction: CollectionSuggestedAction
}
export type CollectionStatusPayload = {
  overallStatus: CollectionOverallStatus
  mode: CollectionMode | null
  lastSuccessAt: string | null
  canManage: boolean
  diagnosis: CollectionDiagnosis
  tasks: CollectionTaskStatus[]
}
export type CollectionActionInput =
  | { action: 'unlock_and_retry' }
  | { action: 'trigger'; taskKey?: string }
  | { action: 'switch_mode'; mode: CollectionMode }
export type CollectionActionResult = { ok: true; message?: string }
export type CollectionAdvisorContext = { summary: string; reason: string; guidance: string }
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

export class CollectionBridgeError extends Error {
  constructor(
    readonly code: string,
    message: string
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
function safeMessage(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim()
  return /^[\p{Script=Han}0-9 \uFF0C\u3002\uFF01\uFF1F\uFF1B\u3001\uFF1A\u201C\u201D\u2018\u2019\uFF08\uFF09\u300A\u300B\u300C\u300D\u2026\u2014,.!?:;()-]{1,180}$/u.test(
    text
  ) &&
    /\p{Script=Han}/u.test(text) &&
    !/4403|4409|\u6570\u636E\u5E93|\u5806\u6808|\u5BC6\u94A5|\u9274\u6743|\u4EE4\u724C|\u8FDE\u63A5\u5668|\u5BB9\u5668|\u811A\u672C|\u63A5\u53E3/.test(
      text
    )
    ? text
    : null
}
function readTime(value: unknown): string | null {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null
}
function upstreamError(
  status: number,
  payload: JsonObject,
  remoteLogin = false
): CollectionBridgeError {
  const defaults: Record<number, [string, string]> = {
    400: ['invalid_collection_request', '这项采集操作无法执行，请检查选项后重试。'],
    401: ['unauthorized', '登录身份已失效，请重新登录。'],
    403: ['forbidden', '只有企业管理员可以执行这项采集操作。'],
    404: ['collection_not_found', '未找到对应的采集任务，请刷新状态后重试。'],
    409: ['collection_conflict', '当前状态不适合执行此操作，请刷新状态后重试。'],
    429: ['collection_rate_limited', '操作太频繁，请稍等片刻再试。']
  }
  const [fallbackCode, fallbackMessage] =
    remoteLogin && status === 403
      ? ['forbidden', '只有企业管理员可以远程登录风神或复检采集状态。']
      : remoteLogin && status === 503
        ? ['collection_unavailable', '远程登录服务暂不可用，请稍后重试。']
        : (defaults[status] ?? ['collection_unavailable', UNAVAILABLE_MESSAGE])
  if (status >= 500 && !(remoteLogin && status === 503)) {
    return new CollectionBridgeError(fallbackCode, fallbackMessage)
  }
  const error = asObject(payload.error)
  const code = payload.code ?? error.code ?? payload.error
  return new CollectionBridgeError(
    typeof code === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(code) ? code : fallbackCode,
    safeMessage(payload.message) ??
      safeMessage(error.message) ??
      safeMessage(payload.error) ??
      safeMessage(payload.detail) ??
      fallbackMessage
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
  route: 'status' | 'diagnose' | 'action' | 'remote-login/ticket' | 'remote-login/recheck',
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
      throw upstreamError(response.status, payload, route.startsWith('remote-login/'))
    }
    if (response.status === 204 && route === 'action') {
      return {}
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw unavailable()
    }
    if (payload.ok === false) {
      throw upstreamError(400, payload)
    }
    const result = asObject(payload.data ?? payload.result ?? payload)
    return payload.message === undefined ? result : { message: payload.message, ...result }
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
  success: ['ok', 'normal'],
  running: ['collecting'],
  pending: ['idle', 'queued'],
  failed: ['error', 'locked'],
  paused: ['reauth_required', 'enterprise_mismatch'],
  disabled: []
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
function readTask(task: unknown): CollectionTaskStatus | null {
  const item = asObject(task)
  const taskKey = item.taskKey ?? item.task_key ?? item.key ?? item.id
  if (!isTaskKey(taskKey)) {
    return null
  }
  const name = item.name ?? item.taskLabel ?? item.taskName ?? item.task_name ?? item.label
  return {
    taskKey,
    name:
      typeof name === 'string' && /^KA\s*\u95E8\u5E97\u8FBE\u6807$/i.test(name.trim())
        ? 'KA门店达标'
        : (safeMessage(name) ?? ''),
    status: TASK_STATUS.get(item.status) ?? 'unknown',
    lastSuccessAt: readTime(item.lastSuccessAt ?? item.last_success_at),
    failureSummary: safeMessage(
      item.failureSummary ??
        item.failure_summary ??
        item.lastErrorSummary ??
        item.last_error_summary
    )
  }
}

export async function fetchCollectionStatusLoopback(
  options: CollectionLoopbackOptions
): Promise<CollectionStatusPayload> {
  const payload = await requestCollection(options, 'status')
  const status = payload.overallStatus ?? payload.overall_status ?? payload.status
  if (typeof status !== 'string' && !Array.isArray(payload.tasks)) {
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
    tasks: Array.isArray(payload.tasks)
      ? payload.tasks.map(readTask).filter((task): task is CollectionTaskStatus => task !== null)
      : []
  }
}
export async function diagnoseCollectionLoopback(
  options: CollectionLoopbackOptions
): Promise<CollectionDiagnosis> {
  return readDiagnosis(await requestCollection(options, 'diagnose'))
}
export async function performCollectionActionLoopback({
  input,
  ...options
}: CollectionLoopbackOptions & { input: unknown }): Promise<CollectionActionResult> {
  const { action, taskKey, mode } = asObject(input)
  const upstreamMode = ACTION_MODE.get(mode)
  let fields: JsonObject
  if (action === 'unlock_and_retry') {
    fields = { action }
  } else if (action === 'trigger' && (taskKey === undefined || isTaskKey(taskKey))) {
    fields = { action, task_key: taskKey }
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
  return message ? { ok: true, message } : { ok: true }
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
  return issue.test(text) || stale.test(text) || question.test(text)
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
  return {
    summary: `当前数据采集状态：${label}。`,
    reason: statusHasSpecificCause ? reason : actionReason || reason,
    guidance: `请前往左侧「数据采集」页面，${actionCopy}参谋只查看状态，不会代为变更。`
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
  const checkedAt = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
  const markdown = `# 数据采集只读摘要\n\n查看时间（北京时间）：${checkedAt}\n\n${ctx.summary}\n\n${ctx.reason}\n\n${ctx.guidance}\n`
  writeFileSync(temporary, markdown, { encoding: 'utf8', flag: 'wx', mode: 0o444 })
  try {
    renameSync(temporary, target)
  } finally {
    rmSync(temporary, { force: true })
  }
}
