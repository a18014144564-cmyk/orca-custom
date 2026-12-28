import { signHmacHeaders } from './internal-hmac-server'
import type { UpstreamGatewayHealth } from './local-ai-metering-proxy'
import type { FengshenUserContext } from './types'

export type PlatformAdminTier = 'superadmin' | 'ops_readonly'

export type PlatformAdminQuotaWarningLevel = 'normal' | 'warning' | 'exhausted'

export type PlatformAdminTenantQuotaUsage = {
  monthlyQuota: number | null
  usedToday: number
  usedMonth: number
  requestsMonth: number
  remainingMonth: number | null
  usagePercent: number | null
  warningLevel: PlatformAdminQuotaWarningLevel
}

export type PlatformAdminQuotaSummary = {
  quotaConfiguredTenantCount: number
  warningTenantCount: number
  exhaustedTenantCount: number
  totalUsedToday: number
  totalUsedMonth: number
  totalRequestsMonth: number
}

export type PlatformAdminLoopbackOptions = {
  actor: FengshenUserContext
  authGateUrl: string
  hmacSecret: string
  fetchImpl?: typeof fetch
}

type SchedulerTenantIds = string | readonly string[]
type EnvBoolean = boolean | 'true' | 'false' | '1' | '0'

export type PlatformAdminSchedulerUpdateInput = {
  tenantIds?: SchedulerTenantIds
  schedulerTenantIds?: SchedulerTenantIds
  browserPoolEnabled?: EnvBoolean
  browserPoolMaxActive?: number | `${number}`
  allowBrowserRefresh?: EnvBoolean
  schedulerAllowBrowserRefresh?: EnvBoolean
  ORCA_SCHEDULER_TENANT_IDS?: SchedulerTenantIds
  ORCA_BROWSER_POOL_ENABLED?: EnvBoolean
  ORCA_BROWSER_POOL_MAX_ACTIVE?: number | `${number}`
  ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH?: EnvBoolean
}

export class PlatformAdminBridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'PlatformAdminBridgeError'
  }
}

export function resolvePlatformAdminTier(
  user: Pick<FengshenUserContext, 'isSuperAdmin' | 'role' | 'roleCodes'>
): PlatformAdminTier | null {
  if (
    String(user.role || '').trim().toLowerCase() === 'ops_readonly' ||
    (Array.isArray(user.roleCodes) &&
      user.roleCodes.some((role) => String(role).trim().toLowerCase() === 'ops_readonly'))
  ) {
    return 'ops_readonly'
  }
  return user.isSuperAdmin === true ? 'superadmin' : null
}

export function requirePlatformAdminTier(
  user: FengshenUserContext,
  superadminOnly = false
): PlatformAdminTier {
  const tier = resolvePlatformAdminTier(user)
  if (!tier) {
    throw new PlatformAdminBridgeError('platform_admin_forbidden', '当前账号无权访问平台管理。')
  }
  if (superadminOnly && tier !== 'superadmin') {
    throw new PlatformAdminBridgeError(
      'platform_admin_superadmin_required',
      '只有平台超管可以执行此操作。'
    )
  }
  return tier
}

const MIN_PLATFORM_MONTHLY_QUOTA = 10_000
const MAX_PLATFORM_MONTHLY_QUOTA = 1_000_000_000_000
const ADMIN_PATH = '/internal/platform-admin'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOOPBACK = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/

function normalizedUuid(value: unknown): string | undefined {
  return typeof value === 'string' && value.length === 36 && UUID.test(value)
    ? value.toLowerCase()
    : undefined
}

function requireTenantId(value: unknown): string {
  const id = normalizedUuid(value)
  if (!id) {
    throw new PlatformAdminBridgeError('invalid_tenant_id', '企业编号格式不正确。')
  }
  return id
}

function wireQueryActor(actor: FengshenUserContext, tier: PlatformAdminTier) {
  const tenantId = normalizedUuid(actor.tenantId)
  return {
    user_id: actor.userId,
    username: actor.username,
    role: actor.role,
    is_superadmin: tier === 'superadmin',
    ops_readonly: tier === 'ops_readonly',
    ...(tenantId ? { tenant_id: tenantId } : {})
  }
}

function wireActor(actor: FengshenUserContext, tier: PlatformAdminTier) {
  const slug = actor.tenantSlug
  return {
    ...wireQueryActor(actor, tier),
    ...(typeof slug === 'string' && slug.length <= 120 && slug.trim() ? { tenant_slug: slug } : {})
  }
}

function unavailable(): PlatformAdminBridgeError {
  return new PlatformAdminBridgeError('platform_admin_unavailable', '平台运维服务暂不可用，请稍后再试。')
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function nonnegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function isMonthlyQuota(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= MIN_PLATFORM_MONTHLY_QUOTA && value <= MAX_PLATFORM_MONTHLY_QUOTA
}

function retrySeconds(value: unknown): number | undefined {
  return nonnegativeInteger(
    typeof value === 'string' && value.length > 0 && !/[^0-9]/.test(value) ? Number(value) : value
  )
}

function upstreamError(response: Response, body: Record<string, unknown>): PlatformAdminBridgeError {
  const detail = object(body.detail)
  const error = object(body.error)
  const code = body.code ?? detail.code ?? error.code ?? body.detail ?? body.error
  if (response.status === 400 && code === 'invalid_monthly_quota') {
    return new PlatformAdminBridgeError('invalid_monthly_quota', '月额度设置不合法，请重新输入。')
  }
  if (response.status === 404 && code === 'tenant_not_found') {
    return new PlatformAdminBridgeError('tenant_not_found', '未找到对应客户。')
  }
  if (response.status === 409 && code === 'cannot_disable_own_tenant') {
    return new PlatformAdminBridgeError(
      'cannot_disable_own_tenant',
      '禁止停用当前登录的超管所属企业，以防管理锁死。'
    )
  }
  if (response.status === 429) {
    const retryAfterSeconds =
      retrySeconds(response.headers.get('retry-after')) ??
      retrySeconds(body.retry_after_seconds ?? body.retryAfterSeconds ?? body.retry_after) ??
      retrySeconds(detail.retry_after_seconds ?? detail.retryAfterSeconds ?? detail.retry_after) ??
      retrySeconds(error.retry_after_seconds ?? error.retryAfterSeconds ?? error.retry_after)
    return new PlatformAdminBridgeError(
      'platform_admin_rate_limited',
      '操作太频繁，请稍后再试。',
      retryAfterSeconds
    )
  }
  if (response.status === 403) {
    return code === 'platform_admin_superadmin_required' || code === 'superadmin_required'
      ? new PlatformAdminBridgeError('platform_admin_superadmin_required', '只有平台超管可以执行此操作。')
      : new PlatformAdminBridgeError('platform_admin_forbidden', '当前账号无权执行此操作。')
  }
  return unavailable()
}

async function requestPlatformAdmin(
  options: PlatformAdminLoopbackOptions,
  path: string,
  request:
    | { query: ReturnType<typeof wireQueryActor> }
    | { body: Record<string, unknown> }
): Promise<Record<string, unknown>> {
  const endpoint = LOOPBACK.exec(options.authGateUrl)
  const port = Number(endpoint?.[1])
  if (!endpoint || endpoint[0] !== options.authGateUrl || port < 1 || port > 65535) {
    throw new PlatformAdminBridgeError('invalid_platform_admin_endpoint', '平台运维地址配置不正确。')
  }
  if (!options.hmacSecret?.trim()) {
    throw unavailable()
  }

  let response: Response
  try {
    const url = new URL(path, options.authGateUrl)
    const isGet = 'query' in request
    if (isGet) {
      for (const [key, value] of Object.entries(request.query)) {
        url.searchParams.set(key, String(value))
      }
    }
    const method = isGet ? 'GET' : 'POST'
    const body = isGet ? undefined : JSON.stringify(request.body)
    const headers = signHmacHeaders(
      options.hmacSecret,
      method,
      `${path}${url.search}`,
      Buffer.from(body ?? '', 'utf8')
    )
    if (!isGet) {
      headers['content-type'] = 'application/json'
    }
    response = await (options.fetchImpl ?? fetch)(url.href, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
  } catch {
    throw unavailable()
  }

  const json: unknown = await response.json().catch(() => null)
  const body = object(json)
  if (!response.ok || body.ok === false) {
    throw upstreamError(response, body)
  }
  if (body !== json) {
    throw unavailable()
  }
  return body
}

function flag(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function timestamp(value: unknown): string | number | undefined {
  if (typeof value === 'string') {
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      !/\s/.test(value)
      ? value
      : undefined
  }
  return nonnegativeInteger(value)
}

function tenantLabel(value: unknown, secret: string): string | undefined {
  return typeof value === 'string' && value.length <= 120 && !value.includes(secret) &&
    !/[^\p{L}\p{M}\p{N} ._()\uFF08\uFF09\u00B7-]/u.test(value)
    ? value
    : undefined
}

function isoTimestamp(value: unknown): string | null {
  return typeof value === 'string' && timestamp(value) !== undefined && Number.isFinite(Date.parse(value))
    ? value
    : null
}

function shortIdentifier(value: unknown, secret: string): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 &&
    !value.includes(secret) && !/[^a-zA-Z0-9_-]/.test(value)
    ? value
    : undefined
}

function projectCollectionStatus(value: unknown, secret: string) {
  const collection = object(value)
  const status = collection.overall_status ?? collection.overallStatus
  const summary = collection.alert_summary ?? collection.alertSummary
  return {
    overallStatus: status === 'healthy' || status === 'warning' || status === 'locked' ||
      status === 'degraded' || status === 'critical' || status === 'error' ? status : 'unknown',
    alertSummary: typeof summary === 'string' && summary.length <= 120 && !summary.includes(secret) &&
      /\p{Script=Han}/u.test(summary) && !/[^\p{Script=Han}0-9 \uFF0C\u3002\uFF01\uFF1F\u3001\uFF1B\uFF1A\uFF08\uFF09]/u.test(summary)
      ? summary
      : '暂无采集摘要',
    lastSuccessAt: isoTimestamp(collection.last_success_at ?? collection.lastSuccessAt),
    activeAlertKind: shortIdentifier(collection.active_alert_kind ?? collection.activeAlertKind, secret) ?? null
  }
}

function projectQuotaUsage(value: unknown): PlatformAdminTenantQuotaUsage {
  const q = object(value)
  const rawQuota = q.monthlyQuota ?? q.monthly_quota ?? q.monthly_token_quota
  const monthlyQuota = isMonthlyQuota(rawQuota) ? rawQuota : null
  const usedToday = nonnegativeInteger(q.usedToday ?? q.used_today) ?? 0
  const usedMonth = nonnegativeInteger(q.usedMonth ?? q.used_month) ?? 0
  const requestsMonth = nonnegativeInteger(q.requestsMonth ?? q.requests_month) ?? 0
  if (monthlyQuota === null) {
    return {
      monthlyQuota, usedToday, usedMonth, requestsMonth,
      remainingMonth: null, usagePercent: null, warningLevel: 'normal'
    }
  }

  const remainingMonth = nonnegativeInteger(q.remainingMonth ?? q.remaining_month) ??
    Math.max(0, monthlyQuota - usedMonth)
  const rawPercent = q.usagePercent ?? q.usage_percent
  const usagePercent = typeof rawPercent === 'number' && Number.isFinite(rawPercent) && rawPercent >= 0
    ? Math.round(Math.min(100, rawPercent) * 10) / 10
    : Math.round((Math.min(usedMonth, monthlyQuota) / monthlyQuota) * 1000) / 10
  const rawLevel = q.warningLevel ?? q.warning_level
  const warningLevel = rawLevel === 'normal' || rawLevel === 'warning' || rawLevel === 'exhausted'
    ? rawLevel
    : usedMonth >= monthlyQuota ? 'exhausted' : usedMonth * 100 >= monthlyQuota * 80 ? 'warning' : 'normal'
  return { monthlyQuota, usedToday, usedMonth, requestsMonth, remainingMonth, usagePercent, warningLevel }
}

function projectQuotaSummary(value: unknown): PlatformAdminQuotaSummary {
  const q = object(value)
  return {
    quotaConfiguredTenantCount: nonnegativeInteger(q.quotaConfiguredTenantCount ?? q.quota_configured_tenant_count) ?? 0,
    warningTenantCount: nonnegativeInteger(q.warningTenantCount ?? q.warning_tenant_count) ?? 0,
    exhaustedTenantCount: nonnegativeInteger(q.exhaustedTenantCount ?? q.exhausted_tenant_count) ?? 0,
    totalUsedToday: nonnegativeInteger(q.totalUsedToday ?? q.total_used_today) ?? 0,
    totalUsedMonth: nonnegativeInteger(q.totalUsedMonth ?? q.total_used_month) ?? 0,
    totalRequestsMonth: nonnegativeInteger(q.totalRequestsMonth ?? q.total_requests_month) ?? 0
  }
}

function projectTenant(value: unknown, secret: string) {
  const tenant = object(value)
  const tenantId = normalizedUuid(tenant.tenant_id ?? tenant.tenantId ?? tenant.id)
  if (!tenantId) {
    return null
  }
  return {
    tenantId,
    slug: tenantLabel(tenant.slug ?? tenant.tenant_slug ?? tenant.tenantSlug, secret) ?? '',
    name: tenantLabel(tenant.name ?? tenant.tenant_name ?? tenant.tenantName, secret) ?? '',
    enabled: flag(tenant.enabled ?? tenant.is_enabled) ?? false,
    boundCityCount: nonnegativeInteger(tenant.bound_city_count ?? tenant.boundCityCount) ?? 0,
    inGuanlanScheduler: flag(tenant.in_guanlan_scheduler ?? tenant.inGuanlanScheduler) ?? false,
    collectionStatus: projectCollectionStatus(tenant.collection_status ?? tenant.collectionStatus, secret),
    quotaUsage: projectQuotaUsage(tenant.quotaUsage ?? tenant.quota_usage)
  }
}

function projectScheduler(value: unknown) {
  const scheduler = object(value)
  const ids = scheduler.tenant_ids ?? scheduler.tenantIds
  const tenantIds: unknown[] = typeof ids === 'string' ? ids.split(',') : Array.isArray(ids) ? ids : []
  const maxActive = scheduler.browser_pool_max_active ?? scheduler.browserPoolMaxActive
  return {
    tenantIds: tenantIds.map(normalizedUuid).filter((id) => id !== undefined),
    browserPoolEnabled: flag(scheduler.browser_pool_enabled ?? scheduler.browserPoolEnabled) ?? false,
    browserPoolMaxActive: typeof maxActive === 'number' && Number.isSafeInteger(maxActive)
      ? Math.max(1, Math.min(6, maxActive))
      : 4,
    allowBrowserRefresh: flag(scheduler.allow_browser_refresh ?? scheduler.allowBrowserRefresh) ?? false
  }
}

function projectBrowserPoolSlot(value: unknown, secret: string) {
  const slot = object(value)
  const tenantId = normalizedUuid(slot.tenant_id ?? slot.tenantId)
  if (!tenantId) {
    return null
  }
  return {
    tenantId,
    slug: tenantLabel(slot.slug, secret) ?? '',
    active: flag(slot.active) ?? false,
    viewerLocked: flag(slot.viewer_locked ?? slot.viewerLocked) ?? false,
    lastActiveAt: isoTimestamp(slot.last_active_at ?? slot.lastActiveAt),
    lastWokeAt: isoTimestamp(slot.last_woke_at ?? slot.lastWokeAt),
    lastStoppedAt: isoTimestamp(slot.last_stopped_at ?? slot.lastStoppedAt),
    lastReason: shortIdentifier(slot.last_reason ?? slot.lastReason, secret) ?? null
  }
}

function projectBrowserPool(value: unknown, secret: string) {
  const pool = object(value)
  const slots: unknown[] = Array.isArray(pool.slots) ? pool.slots : []
  return {
    enabled: flag(pool.enabled) ?? false,
    maxActive: nonnegativeInteger(pool.max_active ?? pool.maxActive) ?? 4,
    activeCount: nonnegativeInteger(pool.active_count ?? pool.activeCount) ?? 0,
    slots: slots.map((slot) => projectBrowserPoolSlot(slot, secret)).filter((slot) => slot !== null)
  }
}

function projectBackup(value: unknown) {
  const backup = object(value)
  const status = backup.status
  return {
    available: flag(backup.available) ?? false,
    status: status === 'healthy' || status === 'degraded' ? status : 'empty' as const,
    createdAt: isoTimestamp(backup.created_at ?? backup.createdAt),
    databasesOkCount: nonnegativeInteger(backup.databases_ok_count ?? backup.databasesOkCount) ?? 0,
    databasesFailedCount: nonnegativeInteger(backup.databases_failed_count ?? backup.databasesFailedCount) ?? 0,
    hasRuntimeConfig: flag(backup.has_runtime_config ?? backup.hasRuntimeConfig) ?? false
  }
}

function projectGatewayHealth(health: UpstreamGatewayHealth): Readonly<UpstreamGatewayHealth> {
  return {
    hasFallback: health.hasFallback === true,
    activeGateway: health.activeGateway === 'fallback' ? 'fallback' : 'primary',
    primaryConsecutiveFailures: nonnegativeInteger(health.primaryConsecutiveFailures) ?? 0,
    primaryCooldownRemainingMs: nonnegativeInteger(health.primaryCooldownRemainingMs) ?? 0,
    failoverSwitchCount: nonnegativeInteger(health.failoverSwitchCount) ?? 0,
    primaryRecoveryCount: nonnegativeInteger(health.primaryRecoveryCount) ?? 0
  }
}

export type PlatformAdminOverviewResult = {
  generatedAt: string | number | null
  actorTier: PlatformAdminTier
  tenants: NonNullable<ReturnType<typeof projectTenant>>[]
  quotaSummary: PlatformAdminQuotaSummary
  scheduler: ReturnType<typeof projectScheduler>
  browserPool: ReturnType<typeof projectBrowserPool>
  backup: ReturnType<typeof projectBackup>
  aiGatewayHealth?: Readonly<UpstreamGatewayHealth>
}

export async function fetchPlatformAdminOverviewLoopback(
  options: PlatformAdminLoopbackOptions & { aiGatewayHealth?: UpstreamGatewayHealth }
): Promise<PlatformAdminOverviewResult> {
  const actorTier = requirePlatformAdminTier(options.actor)
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/overview`, {
    query: wireQueryActor(options.actor, actorTier)
  })
  const tenants: unknown[] = Array.isArray(result.tenants) ? result.tenants : []
  return {
    generatedAt: timestamp(result.generatedAt ?? result.generated_at) ?? null,
    actorTier,
    tenants: tenants
      .map((tenant) => projectTenant(tenant, options.hmacSecret))
      .filter((tenant) => tenant !== null),
    quotaSummary: projectQuotaSummary(result.quotaSummary ?? result.quota_summary),
    scheduler: projectScheduler(result.scheduler),
    browserPool: projectBrowserPool(result.browser_pool ?? result.browserPool, options.hmacSecret),
    backup: projectBackup(result.backup),
    ...(options.aiGatewayHealth ? { aiGatewayHealth: projectGatewayHealth(options.aiGatewayHealth) } : {})
  }
}

export async function triggerPlatformAdminCollectionLoopback(
  options: PlatformAdminLoopbackOptions & { tenantId: string; taskKey?: string; accountId?: string | number }
) {
  const tier = requirePlatformAdminTier(options.actor)
  const tenantId = requireTenantId(options.tenantId)
  if (
    (options.taskKey !== undefined && typeof options.taskKey !== 'string') ||
    (options.accountId !== undefined &&
      typeof options.accountId !== 'string' &&
      nonnegativeInteger(options.accountId) === undefined)
  ) {
    throw new PlatformAdminBridgeError('invalid_collection_input', '采集任务参数不正确。')
  }
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/trigger-collection`, {
    body: {
      actor: wireActor(options.actor, tier),
      task_key: options.taskKey,
      account_id: options.accountId
    }
  })
  const keys = result.task_keys ?? result.taskKeys
  const taskKeys = Array.isArray(keys)
    ? keys.map((key) => shortIdentifier(key, options.hmacSecret)).filter((key) => key !== undefined)
    : undefined
  return { ok: true as const, tenantId, queued: flag(result.queued), ...(taskKeys?.length ? { taskKeys } : {}) }
}

export async function setPlatformAdminTenantStatusLoopback(
  options: PlatformAdminLoopbackOptions & { tenantId: string; enabled: boolean }
) {
  const tier = requirePlatformAdminTier(options.actor, true)
  const tenantId = requireTenantId(options.tenantId)
  const enabled = options.enabled
  if (typeof enabled !== 'boolean') {
    throw new PlatformAdminBridgeError('invalid_enabled', '企业启用状态不正确。')
  }
  await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/status`, {
    body: { actor: wireActor(options.actor, tier), enabled }
  })
  return { ok: true as const, tenantId, enabled }
}

export async function setPlatformAdminTenantQuotaLoopback(
  options: PlatformAdminLoopbackOptions & { tenantId: string; monthlyQuota: number | null }
) {
  const tier = requirePlatformAdminTier(options.actor, true)
  const tenantId = requireTenantId(options.tenantId)
  const monthlyQuota = options.monthlyQuota
  if (monthlyQuota !== null && !isMonthlyQuota(monthlyQuota)) {
    throw new PlatformAdminBridgeError(
      'invalid_monthly_quota',
      '月额度必须为不限量，或 10000 至 1000000000000 之间的整数。'
    )
  }
  await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/quota`, {
    body: { actor: wireActor(options.actor, tier), monthly_token_quota: monthlyQuota }
  })
  return { ok: true as const, tenantId, monthlyQuota }
}

const CONFIG_KEYS = new Map([
  ['tenantIds', 'ORCA_SCHEDULER_TENANT_IDS'],
  ['schedulerTenantIds', 'ORCA_SCHEDULER_TENANT_IDS'],
  ['ORCA_SCHEDULER_TENANT_IDS', 'ORCA_SCHEDULER_TENANT_IDS'],
  ['browserPoolEnabled', 'ORCA_BROWSER_POOL_ENABLED'],
  ['ORCA_BROWSER_POOL_ENABLED', 'ORCA_BROWSER_POOL_ENABLED'],
  ['browserPoolMaxActive', 'ORCA_BROWSER_POOL_MAX_ACTIVE'],
  ['ORCA_BROWSER_POOL_MAX_ACTIVE', 'ORCA_BROWSER_POOL_MAX_ACTIVE'],
  ['allowBrowserRefresh', 'ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH'],
  ['schedulerAllowBrowserRefresh', 'ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH'],
  ['ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH', 'ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH']
])

function invalidConfigValue(): PlatformAdminBridgeError {
  return new PlatformAdminBridgeError('invalid_config_value', '运维配置的值不正确。')
}

function normalizeConfig(input: unknown): Record<string, string | boolean | number> {
  const source = object(input)
  const keys = Object.keys(source)
  if (source !== input || keys.length === 0) {
    throw invalidConfigValue()
  }
  const config: Record<string, string | boolean | number> = {}
  for (const rawKey of keys) {
    const key = CONFIG_KEYS.get(rawKey)
    if (!key) {
      throw new PlatformAdminBridgeError('forbidden_config_key', '不允许修改这项运维配置。')
    }
    if (Object.prototype.hasOwnProperty.call(config, key)) {
      throw invalidConfigValue()
    }
    const value = source[rawKey]
    if (key === 'ORCA_SCHEDULER_TENANT_IDS') {
      const ids: unknown[] | null = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? value === '' ? [] : value.split(',')
          : null
      if (!ids) {
        throw invalidConfigValue()
      }
      const normalized = Array.from(ids, normalizedUuid)
      if (normalized.includes(undefined)) {
        throw invalidConfigValue()
      }
      config[key] = normalized.join(',')
    } else if (key === 'ORCA_BROWSER_POOL_MAX_ACTIVE') {
      const numberValue = typeof value === 'string' && /^-?\d+$/.test(value) && !/\s/.test(value)
        ? Number(value)
        : value
      if (typeof numberValue !== 'number' || !Number.isSafeInteger(numberValue)) {
        throw invalidConfigValue()
      }
      config[key] = Math.max(1, Math.min(6, numberValue))
    } else if (value === true || value === 'true' || value === '1') {
      config[key] = true
    } else if (value === false || value === 'false' || value === '0') {
      config[key] = false
    } else {
      throw invalidConfigValue()
    }
  }
  return config
}

export async function updatePlatformAdminSchedulerConfigLoopback(
  options: PlatformAdminLoopbackOptions & { config: PlatformAdminSchedulerUpdateInput }
) {
  const tier = requirePlatformAdminTier(options.actor, true)
  const config = normalizeConfig(options.config)
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/scheduler-config`, {
    body: { actor: wireActor(options.actor, tier), config }
  })
  return { ok: true as const, scheduler: projectScheduler(result.scheduler) }
}

export async function syncPlatformAdminTenantSeatsLoopback(
  options: PlatformAdminLoopbackOptions & { tenantId: string }
) {
  const tier = requirePlatformAdminTier(options.actor, true)
  const tenantId = requireTenantId(options.tenantId)
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/sync-seats`, {
    body: { actor: wireActor(options.actor, tier) }
  })
  return {
    ok: true as const,
    syncedCount: nonnegativeInteger(result.syncedCount ?? result.synced_count) ?? 0,
    failedCount: nonnegativeInteger(result.failedCount ?? result.failed_count) ?? 0,
    ddlRebuiltCount: nonnegativeInteger(result.ddlRebuiltCount ?? result.ddl_rebuilt_count) ?? 0,
    scopeRowsUpdatedCount: nonnegativeInteger(result.scopeRowsUpdatedCount ?? result.scope_rows_updated_count) ?? 0
  }
}
