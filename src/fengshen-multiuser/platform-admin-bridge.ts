import { signHmacHeaders } from './internal-hmac-server'
import type { UpstreamGatewayHealth } from './local-ai-metering-proxy'
import { hasSensitiveNameKeyword } from './persona-store'
import type { FengshenUserContext } from './types'

export type PlatformAdminTier = 'superadmin' | 'ops_readonly'

export type PlatformAdminQuotaWarningLevel = 'normal' | 'warning' | 'exhausted'

export type PlatformAdminPlanTierKey = 'solo' | 'small_team' | 'large_team'

export type PlatformAdminPlanPreset = {
  key: PlatformAdminPlanTierKey
  label: string
  monthlyQuotaPoints: number
  recommendedSeats: number
}

export const DEFAULT_PLATFORM_PLAN_PRESETS: readonly PlatformAdminPlanPreset[] = [
  { key: 'solo', label: '单人版', monthlyQuotaPoints: 500, recommendedSeats: 1 },
  { key: 'small_team', label: '小团队版', monthlyQuotaPoints: 2000, recommendedSeats: 5 },
  { key: 'large_team', label: '大团队版', monthlyQuotaPoints: 6000, recommendedSeats: 20 }
]

export type PlatformAdminTenantQuotaUsage = {
  monthlyQuota: number | null
  usedToday: number
  usedMonth: number
  requestsMonth: number
  remainingMonth: number | null
  usagePercent: number | null
  warningLevel: PlatformAdminQuotaWarningLevel
  monthlyQuotaPoints?: number | null
  usedTodayPoints?: number
  usedMonthPoints?: number
  remainingMonthPoints?: number | null
  planTier?: PlatformAdminPlanTierKey | 'custom' | null
  usedTodayTokens?: number
  usedMonthTokens?: number
}

export type PlatformAdminQuotaSummary = {
  quotaConfiguredTenantCount: number
  warningTenantCount: number
  exhaustedTenantCount: number
  totalUsedToday: number
  totalUsedMonth: number
  totalRequestsMonth: number
  totalUsedTodayPoints?: number
  totalUsedMonthPoints?: number
  totalUsedTodayTokens?: number
  totalUsedMonthTokens?: number
}

export type PlatformAdminLoopbackOptions = {
  actor: FengshenUserContext
  authGateUrl: string
  hmacSecret: string
  fetchImpl?: typeof fetch
}

export type PlatformAdminOnboardTenantInput = {
  companyName: string
  slug?: string | null
  tenantSlug?: string | null
  tenant_slug?: string | null
  bossUsername: string
  bossName?: string | null
  boss_name?: string | null
  monthlyQuota?: number | null
  monthlyQuotaPoints?: number | null
  planTier?: PlatformAdminPlanTierKey | 'custom' | null
  agencyId?: string | null
}

export type PlatformAdminOnboardTenantResult = {
  ok: true
  tenantId: string
  slug: string
  companyName: string
  bossUsername: string
  bossName: string
  tempPassword: string
  monthlyQuota: number | null
  monthlyQuotaPoints?: number | null
  planTier?: PlatformAdminPlanTierKey | 'custom' | null
  browserReady: boolean
  schedulerAdded: boolean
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
const MIN_PLATFORM_MONTHLY_POINTS = 1
const MAX_PLATFORM_MONTHLY_POINTS = 100_000_000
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

function nonnegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 10_000) / 10_000
    : undefined
}

function isMonthlyQuota(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= MIN_PLATFORM_MONTHLY_QUOTA && value <= MAX_PLATFORM_MONTHLY_QUOTA
}

function isMonthlyQuotaPoints(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_PLATFORM_MONTHLY_POINTS &&
    value <= MAX_PLATFORM_MONTHLY_POINTS
  )
}

function normalizePlanTier(value: unknown): PlatformAdminPlanTierKey | 'custom' | null {
  if (value === 'solo' || value === 'small_team' || value === 'large_team' || value === 'custom') {
    return value
  }
  return null
}

function projectPlanPresets(value: unknown): PlatformAdminPlanPreset[] {
  const byKey = new Map<PlatformAdminPlanTierKey, PlatformAdminPlanPreset>()
  for (const def of DEFAULT_PLATFORM_PLAN_PRESETS) {
    byKey.set(def.key, { ...def })
  }
  if (Array.isArray(value)) {
    for (const raw of value) {
      const item = object(raw)
      const key = item.key
      if (key !== 'solo' && key !== 'small_team' && key !== 'large_team') {
        continue
      }
      const fallback = byKey.get(key)!
      const rawPoints = item.monthlyQuotaPoints ?? item.monthly_quota_points
      const rawSeats = item.recommendedSeats ?? item.recommended_seats
      const monthlyQuotaPoints = isMonthlyQuotaPoints(rawPoints)
        ? Math.round(rawPoints * 100) / 100
        : fallback.monthlyQuotaPoints
      const recommendedSeats =
        typeof rawSeats === 'number' &&
        Number.isSafeInteger(rawSeats) &&
        rawSeats >= 1 &&
        rawSeats <= 10_000
          ? rawSeats
          : fallback.recommendedSeats
      byKey.set(key, {
        key,
        label: fallback.label,
        monthlyQuotaPoints,
        recommendedSeats
      })
    }
  }
  return ['solo', 'small_team', 'large_team'].map((k) => byKey.get(k as PlatformAdminPlanTierKey)!)
}

function retrySeconds(value: unknown): number | undefined {
  return nonnegativeInteger(
    typeof value === 'string' && value.length > 0 && !/[^0-9]/.test(value) ? Number(value) : value
  )
}

const ONBOARD_PATH = `${ADMIN_PATH}/tenants/onboard`
const ONBOARD_INPUT_MESSAGES = {
  invalid_company_name: '客户名称格式不正确，请输入 2 至 60 个常规字符。',
  invalid_slug: '专属短码仅支持 3 至 29 位小写字母、数字和下划线，且不能使用系统保留名。',
  invalid_boss_username: '老板登录账号支持 11 位手机号，或 3 至 40 位字母数字开头的账号。',
  invalid_boss_name: '老板姓名格式不正确，请填写 1 至 30 个常规字符。',
  invalid_monthly_quota: '初始月度额度必须为不限量，或 10000 至 1000000000000 之间的整数。',
  invalid_agency_id: '代理商编号必须为纯数字。'
}
const ONBOARD_FAILED = '新客户空间开通失败，已自动回滚未生效配置，请稍后重试。'
const ONBOARD_UNAVAILABLE = '开户服务暂不可用，请稍后再试。'
const ONBOARD_ERRORS = new Map<string, readonly [number, string]>([
  ...Object.entries(ONBOARD_INPUT_MESSAGES).map(([code, message]) => [code, [400, message]] as const),
  ['invalid_onboard_input', [400, '开户参数不正确，请检查后重试。']],
  ['invalid_payload', [400, '开户请求格式不正确，请重试。']],
  ['invalid_json', [400, '开户请求格式不正确，请重试。']],
  ['duplicate_slug', [409, '该专属短码已被占用，请更换后重试。']],
  ['duplicate_username', [409, '该老板登录账号已存在，请更换后重试。']],
  ['duplicate_company_name', [409, '该客户名称已存在，请更换后重试。']],
  ['rollback_incomplete', [500, '开户未完成且清理异常，请联系技术支持核查。']],
  ['control_db_failed', [500, ONBOARD_FAILED]],
  ['tenant_db_v12_failed', [500, ONBOARD_FAILED]],
  ['orca_runtime_failed', [500, ONBOARD_FAILED]],
  ['hosted_browser_scheduler_failed', [500, ONBOARD_FAILED]],
  ['boss_seat_failed', [500, ONBOARD_FAILED]],
  ['precheck_failed', [500, ONBOARD_FAILED]],
  ['no_free_ports', [503, '服务器可用端口已满，暂无法开通新客户。']],
  ['onboard_unavailable', [503, ONBOARD_UNAVAILABLE]],
  ['control_db_unavailable', [503, ONBOARD_UNAVAILABLE]],
  ['create_script_unavailable', [503, ONBOARD_UNAVAILABLE]]
])

function invalidOnboardInput(code: keyof typeof ONBOARD_INPUT_MESSAGES): PlatformAdminBridgeError {
  return new PlatformAdminBridgeError(code, ONBOARD_INPUT_MESSAGES[code])
}

const INVALID_BOSS_PASSWORD_MESSAGE = '初始密码长度须为 6～128 位，且不能包含换行或控制字符。'
const BOSS_ERRORS = new Map<string, readonly [number, string]>([
  ['duplicate_username', [409, '该老板登录账号已存在，请更换后重试。']],
  ['invalid_boss_username', [400, ONBOARD_INPUT_MESSAGES.invalid_boss_username]],
  ['invalid_boss_name', [400, ONBOARD_INPUT_MESSAGES.invalid_boss_name]],
  ['invalid_password', [400, INVALID_BOSS_PASSWORD_MESSAGE]],
  ['tenant_not_found', [404, '未找到对应客户。']],
  ['platform_admin_superadmin_required', [403, '只有平台总管可以执行此操作。']]
])

function upstreamError(path: string, response: Response, body: Record<string, unknown>): PlatformAdminBridgeError {
  const detail = object(body.detail)
  const error = object(body.error)
  const code = body.code ?? detail.code ?? error.code ?? body.detail ?? body.error
  if (path === ONBOARD_PATH && typeof code === 'string') {
    const mapped = ONBOARD_ERRORS.get(code)
    if (mapped && mapped[0] === response.status) {
      return new PlatformAdminBridgeError(code, mapped[1])
    }
  }
  if (path.endsWith('/bosses') && typeof code === 'string') {
    const mapped = BOSS_ERRORS.get(code)
    if (mapped && mapped[0] === response.status) {
      return new PlatformAdminBridgeError(code, mapped[1])
    }
  }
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
    | { body: Record<string, unknown> },
  timeoutMs = 10_000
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
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch {
    throw unavailable()
  }

  const json: unknown = await response.json().catch(() => null)
  const body = object(json)
  if (!response.ok || body.ok === false) {
    throw upstreamError(path, response, body)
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
  const rawQuotaPoints = q.monthlyQuotaPoints ?? q.monthly_quota_points
  const monthlyQuotaPoints = isMonthlyQuotaPoints(rawQuotaPoints)
    ? Math.round(rawQuotaPoints * 100) / 100
    : null
  const usedToday = nonnegativeInteger(q.usedToday ?? q.used_today) ?? 0
  const usedMonth = nonnegativeInteger(q.usedMonth ?? q.used_month) ?? 0
  const usedTodayTokens = nonnegativeInteger(q.usedTodayTokens ?? q.used_today_tokens) ?? usedToday
  const usedMonthTokens = nonnegativeInteger(q.usedMonthTokens ?? q.used_month_tokens) ?? usedMonth
  const usedTodayPoints = nonnegativeNumber(q.usedTodayPoints ?? q.used_today_points) ?? 0
  const usedMonthPoints = nonnegativeNumber(q.usedMonthPoints ?? q.used_month_points) ?? 0
  const requestsMonth = nonnegativeInteger(q.requestsMonth ?? q.requests_month) ?? 0
  const planTier = normalizePlanTier(q.planTier ?? q.plan_tier)
  const hasPointsFields =
    q.monthlyQuotaPoints !== undefined ||
    q.monthly_quota_points !== undefined ||
    q.usedMonthPoints !== undefined ||
    q.used_month_points !== undefined

  const remainingMonthPoints =
    monthlyQuotaPoints === null
      ? null
      : (nonnegativeNumber(
          q.remainingMonthPoints ?? q.remaining_month_points ?? q.remainingPoints ?? q.remaining_points
        ) ?? Math.round(Math.max(0, monthlyQuotaPoints - usedMonthPoints) * 100) / 100)

  const pointsOverlay = hasPointsFields
    ? {
        monthlyQuotaPoints,
        usedTodayPoints,
        usedMonthPoints,
        remainingMonthPoints,
        planTier,
        usedTodayTokens,
        usedMonthTokens
      }
    : {}

  if (monthlyQuotaPoints !== null) {
    const remainingMonth =
      monthlyQuota === null
        ? null
        : (nonnegativeInteger(q.remainingMonth ?? q.remaining_month) ??
          Math.max(0, monthlyQuota - usedMonth))
    const rawPercent = q.usagePercent ?? q.usage_percent
    const usagePercent =
      typeof rawPercent === 'number' && Number.isFinite(rawPercent) && rawPercent >= 0
        ? Math.round(Math.min(100, rawPercent) * 10) / 10
        : Math.round((Math.min(usedMonthPoints, monthlyQuotaPoints) / monthlyQuotaPoints) * 1000) /
          10
    const rawLevel = q.warningLevel ?? q.warning_level
    const warningLevel =
      rawLevel === 'normal' || rawLevel === 'warning' || rawLevel === 'exhausted'
        ? rawLevel
        : usedMonthPoints >= monthlyQuotaPoints
          ? 'exhausted'
          : usedMonthPoints * 100 >= monthlyQuotaPoints * 80
            ? 'warning'
            : 'normal'
    return {
      monthlyQuota,
      usedToday,
      usedMonth,
      requestsMonth,
      remainingMonth,
      usagePercent,
      warningLevel,
      ...pointsOverlay
    }
  }

  if (monthlyQuota === null) {
    return {
      monthlyQuota,
      usedToday,
      usedMonth,
      requestsMonth,
      remainingMonth: null,
      usagePercent: null,
      warningLevel: 'normal',
      ...pointsOverlay
    }
  }

  const remainingMonth =
    nonnegativeInteger(q.remainingMonth ?? q.remaining_month) ??
    Math.max(0, monthlyQuota - usedMonth)
  const rawPercent = q.usagePercent ?? q.usage_percent
  const usagePercent =
    typeof rawPercent === 'number' && Number.isFinite(rawPercent) && rawPercent >= 0
      ? Math.round(Math.min(100, rawPercent) * 10) / 10
      : Math.round((Math.min(usedMonth, monthlyQuota) / monthlyQuota) * 1000) / 10
  const rawLevel = q.warningLevel ?? q.warning_level
  const warningLevel =
    rawLevel === 'normal' || rawLevel === 'warning' || rawLevel === 'exhausted'
      ? rawLevel
      : usedMonth >= monthlyQuota
        ? 'exhausted'
        : usedMonth * 100 >= monthlyQuota * 80
          ? 'warning'
          : 'normal'
  return {
    monthlyQuota,
    usedToday,
    usedMonth,
    requestsMonth,
    remainingMonth,
    usagePercent,
    warningLevel,
    ...pointsOverlay
  }
}

function projectQuotaSummary(value: unknown): PlatformAdminQuotaSummary {
  const q = object(value)
  const totalUsedToday = nonnegativeInteger(q.totalUsedToday ?? q.total_used_today) ?? 0
  const totalUsedMonth = nonnegativeInteger(q.totalUsedMonth ?? q.total_used_month) ?? 0
  const hasPoints =
    q.totalUsedTodayPoints !== undefined ||
    q.total_used_today_points !== undefined ||
    q.totalUsedMonthPoints !== undefined ||
    q.total_used_month_points !== undefined
  return {
    quotaConfiguredTenantCount:
      nonnegativeInteger(q.quotaConfiguredTenantCount ?? q.quota_configured_tenant_count) ?? 0,
    warningTenantCount: nonnegativeInteger(q.warningTenantCount ?? q.warning_tenant_count) ?? 0,
    exhaustedTenantCount:
      nonnegativeInteger(q.exhaustedTenantCount ?? q.exhausted_tenant_count) ?? 0,
    totalUsedToday,
    totalUsedMonth,
    totalRequestsMonth: nonnegativeInteger(q.totalRequestsMonth ?? q.total_requests_month) ?? 0,
    ...(hasPoints
      ? {
          totalUsedTodayPoints:
            nonnegativeNumber(q.totalUsedTodayPoints ?? q.total_used_today_points) ?? 0,
          totalUsedMonthPoints:
            nonnegativeNumber(q.totalUsedMonthPoints ?? q.total_used_month_points) ?? 0,
          totalUsedTodayTokens:
            nonnegativeInteger(q.totalUsedTodayTokens ?? q.total_used_today_tokens) ??
            totalUsedToday,
          totalUsedMonthTokens:
            nonnegativeInteger(q.totalUsedMonthTokens ?? q.total_used_month_tokens) ??
            totalUsedMonth
        }
      : {})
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
  planPresets?: PlatformAdminPlanPreset[]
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
  const rawPresets = result.planPresets ?? result.plan_presets
  return {
    generatedAt: timestamp(result.generatedAt ?? result.generated_at) ?? null,
    actorTier,
    tenants: tenants
      .map((tenant) => projectTenant(tenant, options.hmacSecret))
      .filter((tenant) => tenant !== null),
    quotaSummary: projectQuotaSummary(result.quotaSummary ?? result.quota_summary),
    ...(rawPresets !== undefined ? { planPresets: projectPlanPresets(rawPresets) } : {}),
    scheduler: projectScheduler(result.scheduler),
    browserPool: projectBrowserPool(result.browser_pool ?? result.browserPool, options.hmacSecret),
    backup: projectBackup(result.backup),
    ...(options.aiGatewayHealth ? { aiGatewayHealth: projectGatewayHealth(options.aiGatewayHealth) } : {})
  }
}

export async function updatePlatformAdminPlanPresetsLoopback(
  options: PlatformAdminLoopbackOptions & {
    presets: Array<{
      key: PlatformAdminPlanTierKey
      monthlyQuotaPoints: number
      recommendedSeats: number
    }>
  }
): Promise<{ ok: true; planPresets: PlatformAdminPlanPreset[] }> {
  const tier = requirePlatformAdminTier(options.actor, true)
  if (!Array.isArray(options.presets) || options.presets.length === 0) {
    throw new PlatformAdminBridgeError('invalid_plan_presets', '请提供有效的三档套餐算力配置。')
  }
  const seen = new Set<string>()
  const normalized: Array<{
    key: PlatformAdminPlanTierKey
    monthly_quota_points: number
    recommended_seats: number
  }> = []
  for (const item of options.presets) {
    const rec = object(item)
    const key = rec.key
    if (
      (key !== 'solo' && key !== 'small_team' && key !== 'large_team') ||
      seen.has(key)
    ) {
      throw new PlatformAdminBridgeError('invalid_plan_presets', '套餐档位标识不正确。')
    }
    const pts = rec.monthlyQuotaPoints ?? rec.monthly_quota_points
    const seats = rec.recommendedSeats ?? rec.recommended_seats
    if (!isMonthlyQuotaPoints(pts)) {
      throw new PlatformAdminBridgeError(
        'invalid_plan_presets',
        '各档套餐的观澜算力额度必须为 1 至 100000000 之间的正数。'
      )
    }
    if (typeof seats !== 'number' || !Number.isSafeInteger(seats) || seats < 1 || seats > 10_000) {
      throw new PlatformAdminBridgeError(
        'invalid_plan_presets',
        '建议席位数必须为 1 至 10000 之间的整数。'
      )
    }
    seen.add(key)
    normalized.push({
      key,
      monthly_quota_points: Math.round(pts * 100) / 100,
      recommended_seats: seats
    })
  }
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/plan-presets`, {
    body: { actor: wireActor(options.actor, tier), presets: normalized }
  })
  return {
    ok: true,
    planPresets: projectPlanPresets(result.planPresets ?? result.plan_presets)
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
  options: PlatformAdminLoopbackOptions & {
    tenantId: string
    monthlyQuota?: number | null
    monthlyQuotaPoints?: number | null
    planTier?: PlatformAdminPlanTierKey | 'custom' | null
  }
) {
  const tier = requirePlatformAdminTier(options.actor, true)
  const tenantId = requireTenantId(options.tenantId)
  if (options.monthlyQuotaPoints !== undefined) {
    const monthlyQuotaPoints = options.monthlyQuotaPoints
    if (monthlyQuotaPoints !== null && !isMonthlyQuotaPoints(monthlyQuotaPoints)) {
      throw new PlatformAdminBridgeError(
        'invalid_monthly_quota',
        '月度观澜算力必须为不限量，或 1 至 100000000 之间的正数。'
      )
    }
    const planTier = normalizePlanTier(options.planTier)
    const roundedPoints =
      monthlyQuotaPoints === null ? null : Math.round(monthlyQuotaPoints * 100) / 100
    await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/quota`, {
      body: {
        actor: wireActor(options.actor, tier),
        monthly_quota_points: roundedPoints,
        ...(planTier !== null ? { plan_tier: planTier } : { plan_tier: null })
      }
    })
    return {
      ok: true as const,
      tenantId,
      monthlyQuota: options.monthlyQuota ?? null,
      monthlyQuotaPoints: roundedPoints,
      planTier
    }
  }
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

const RESERVED_ONBOARD_SLUGS = new Set([
  'root', 'ubuntu', 'postgres', 'fengshen', 'fs-staging', 'www-data', 'nobody',
  'admin', 'system', 'orca', 'agent_poc', 'platform', 'default'
])

function isSafeOnboardSlug(slug: string): boolean {
  return /^[a-z][a-z0-9_]{2,28}$/.test(slug) &&
    !/_u[0-9]+(?:_|$)/.test(slug) && !RESERVED_ONBOARD_SLUGS.has(slug)
}

function normalizeBossName(value: unknown): string {
  if (value === undefined || value === null) {
    return ''
  }
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (
    typeof value !== 'string' ||
    Array.from(trimmed).length > 30 ||
    (trimmed !== '' && /[\p{Cc}\u2028\u2029]/u.test(value)) ||
    /[`$"';\\\u2018\u2019\u201C\u201D]/.test(trimmed.normalize('NFKC')) ||
    hasSensitiveNameKeyword(trimmed)
  ) {
    throw new PlatformAdminBridgeError('invalid_onboard_input', ONBOARD_INPUT_MESSAGES.invalid_boss_name)
  }
  return trimmed
}

function normalizeOnboardInput(input: PlatformAdminOnboardTenantInput) {
  const source = object(input)
  const companyName = typeof source.companyName === 'string' ? source.companyName.trim() : ''
  if (
    companyName.length < 2 || companyName.length > 60 ||
    Array.from(companyName).some((char) => {
      const code = char.charCodeAt(0)
      return code <= 0x1f || code === 0x7f || code === 0x2028 || code === 0x2029
    }) ||
    /[`$"';\\\u2018\u2019\u201c\u201d]/.test(companyName) ||
    /\u5bc6\u7801|\u5bc6\u94a5|\u53e3\u4ee4|\u4ee4\u724c/.test(companyName)
  ) {
    throw invalidOnboardInput('invalid_company_name')
  }
  const { bossUsername, agencyId: rawAgencyId } = source
  const rawSlug = source.slug ?? source.tenantSlug ?? source.tenant_slug
  let slug = ''
  if (rawSlug !== undefined && rawSlug !== null) {
    if (typeof rawSlug !== 'string') {
      throw invalidOnboardInput('invalid_slug')
    }
    const trimmedSlug = rawSlug.trim()
    if (trimmedSlug !== '') {
      slug = trimmedSlug.toLowerCase()
      if (!isSafeOnboardSlug(slug)) {
        throw invalidOnboardInput('invalid_slug')
      }
    }
  }
  if (
    typeof bossUsername !== 'string' || bossUsername.includes('..') ||
    !/^(?:1[3-9][0-9]{9}|[a-zA-Z0-9][a-zA-Z0-9_.-]{2,39})$/.test(bossUsername)
  ) {
    throw invalidOnboardInput('invalid_boss_username')
  }
  const monthlyQuota = source.monthlyQuota ?? null
  if (monthlyQuota !== null && !isMonthlyQuota(monthlyQuota)) {
    throw invalidOnboardInput('invalid_monthly_quota')
  }
  const rawMonthlyQuotaPoints = source.monthlyQuotaPoints
  let monthlyQuotaPoints: number | null | undefined = undefined
  if (rawMonthlyQuotaPoints !== undefined) {
    if (rawMonthlyQuotaPoints !== null && !isMonthlyQuotaPoints(rawMonthlyQuotaPoints)) {
      throw new PlatformAdminBridgeError(
        'invalid_monthly_quota',
        '初始月度观澜算力必须为不限量，或 1 至 100000000 之间的正数。'
      )
    }
    monthlyQuotaPoints =
      rawMonthlyQuotaPoints === null ? null : Math.round(rawMonthlyQuotaPoints * 100) / 100
  }
  const planTier = normalizePlanTier(source.planTier)
  let agencyId: string | null = null
  if (rawAgencyId !== undefined && rawAgencyId !== null) {
    if (typeof rawAgencyId !== 'string') {
      throw invalidOnboardInput('invalid_agency_id')
    }
    agencyId = rawAgencyId.trim() || null
    if (agencyId !== null && !/^[0-9]{1,32}$/.test(agencyId)) {
      throw invalidOnboardInput('invalid_agency_id')
    }
  }
  const bossName = normalizeBossName(source.bossName === undefined ? source.boss_name : source.bossName)
  return { companyName, slug, bossUsername, bossName, monthlyQuota, monthlyQuotaPoints, planTier, agencyId }
}

export async function onboardPlatformAdminTenantLoopback(
  options: PlatformAdminLoopbackOptions & { input: PlatformAdminOnboardTenantInput }
): Promise<PlatformAdminOnboardTenantResult> {
  const tier = requirePlatformAdminTier(options.actor, true)
  const {
    companyName,
    slug,
    bossUsername,
    bossName,
    monthlyQuota,
    monthlyQuotaPoints,
    planTier,
    agencyId
  } = normalizeOnboardInput(options.input)
  const result = await requestPlatformAdmin(options, ONBOARD_PATH, {
    body: {
      actor: wireActor(options.actor, tier),
      company_name: companyName,
      slug,
      boss_username: bossUsername,
      boss_name: bossName,
      monthly_quota: monthlyQuota,
      ...(monthlyQuotaPoints !== undefined ? { monthly_quota_points: monthlyQuotaPoints } : {}),
      ...(planTier !== null ? { plan_tier: planTier } : {}),
      agency_id: agencyId
    }
  }, 95_000)
  const tenantId = normalizedUuid(result.tenant_id ?? result.tenantId)
  const returnedSlug = typeof result.slug === 'string'
    ? result.slug
    : typeof result.tenant_slug === 'string' ? result.tenant_slug : ''
  const tempPassword = result.temp_password ?? result.tempPassword
  const returnedBossName = result.boss_name ?? result.bossName ?? ''
  const returnedQuota = result.monthly_quota === undefined ? result.monthlyQuota : result.monthly_quota
  const returnedQuotaPoints =
    result.monthly_quota_points === undefined ? result.monthlyQuotaPoints : result.monthly_quota_points
  const returnedPlanTier = normalizePlanTier(result.plan_tier ?? result.planTier)
  const browserReady = flag(result.browser_ready)
  const browserReadyAlias = flag(result.browserReady)
  const schedulerAdded = flag(result.scheduler_added)
  const schedulerAddedAlias = flag(result.schedulerAdded)
  if (
    result.ok !== true || !tenantId ||
    typeof tempPassword !== 'string' || tempPassword.length < 8 || tempPassword.length > 128 ||
    !tempPassword.trim() || /[\p{Cc}\u2028\u2029]/u.test(tempPassword) || tempPassword.includes(options.hmacSecret) ||
    !isSafeOnboardSlug(returnedSlug) || (slug !== '' && returnedSlug !== slug) ||
    (result.company_name ?? result.companyName) !== companyName ||
    (result.boss_username ?? result.bossUsername) !== bossUsername ||
    (monthlyQuotaPoints === undefined && returnedQuota !== monthlyQuota) ||
    (monthlyQuotaPoints !== undefined &&
      returnedQuotaPoints !== undefined &&
      returnedQuotaPoints !== monthlyQuotaPoints) ||
    typeof returnedBossName !== 'string' || (returnedBossName !== '' && returnedBossName !== bossName) ||
    (browserReady === undefined && browserReadyAlias === undefined) ||
    (schedulerAdded === undefined && schedulerAddedAlias === undefined)
  ) {
    throw unavailable()
  }
  return {
    ok: true,
    tenantId,
    slug: returnedSlug,
    companyName,
    bossUsername,
    bossName: returnedBossName,
    tempPassword,
    monthlyQuota,
    ...(monthlyQuotaPoints !== undefined
      ? { monthlyQuotaPoints: (returnedQuotaPoints as number | null | undefined) ?? monthlyQuotaPoints }
      : {}),
    ...(returnedPlanTier !== null || planTier !== null ? { planTier: returnedPlanTier ?? planTier } : {}),
    browserReady: browserReady === true || browserReadyAlias === true,
    schedulerAdded: schedulerAdded === true || schedulerAddedAlias === true
  }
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

export type PlatformAdminTenantBoss = {
  userId: number
  username: string
  displayName: string
  isActive: boolean
  createdAt: string | null
  lastLoginAt: string | null
  mustChangePassword: boolean
}

export type PlatformAdminCreateTenantBossInput = {
  tenantId: string
  username: string
  displayName?: string | null
  password?: string | null
}

export type PlatformAdminCreateTenantBossResult = {
  ok: true
  tenantId: string
  userId: number
  username: string
  displayName: string
  tempPassword: string
  passwordGenerated: boolean
  isActive: boolean
  accessSyncPending: boolean
}

function bossText(value: unknown, secret: string, maxLength: number): string | undefined {
  return typeof value === 'string' && value.length <= maxLength && !value.includes(secret) &&
    !/[\p{Cc}\u2028\u2029]/u.test(value)
    ? value
    : undefined
}

function projectTenantBoss(value: unknown, secret: string): PlatformAdminTenantBoss | null {
  const boss = object(value)
  const rawUserId = boss.user_id ?? boss.userId
  const userId = typeof rawUserId === 'number' && Number.isSafeInteger(rawUserId) && rawUserId > 0
    ? rawUserId
    : undefined
  const username = bossText(boss.username, secret, 64)
  const displayName = bossText(boss.display_name ?? boss.displayName, secret, 120)
  const isActive = flag(boss.is_active ?? boss.isActive)
  const mustChangePassword = flag(boss.must_change_password ?? boss.mustChangePassword)
  if (
    userId === undefined || !username || displayName === undefined ||
    isActive === undefined || mustChangePassword === undefined
  ) {
    return null
  }
  return {
    userId,
    username,
    displayName,
    isActive,
    createdAt: isoTimestamp(boss.created_at ?? boss.createdAt),
    lastLoginAt: isoTimestamp(boss.last_login_at ?? boss.lastLoginAt),
    mustChangePassword
  }
}

export async function listPlatformAdminTenantBossesLoopback(
  options: PlatformAdminLoopbackOptions & { tenantId: string }
): Promise<{ ok: true; tenantId: string; bosses: PlatformAdminTenantBoss[] }> {
  const tier = requirePlatformAdminTier(options.actor, true)
  const tenantId = requireTenantId(options.tenantId)
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/bosses`, {
    query: wireQueryActor(options.actor, tier)
  })
  const rows: unknown[] = Array.isArray(result.bosses) ? result.bosses : []
  return {
    ok: true,
    tenantId,
    bosses: rows
      .map((row) => projectTenantBoss(row, options.hmacSecret))
      .filter((boss) => boss !== null)
  }
}

export async function createPlatformAdminTenantBossLoopback(
  options: PlatformAdminLoopbackOptions & { input: PlatformAdminCreateTenantBossInput }
): Promise<PlatformAdminCreateTenantBossResult> {
  const tier = requirePlatformAdminTier(options.actor, true)
  const source = object(options.input)
  const tenantId = requireTenantId(source.tenantId)
  const username = source.username
  if (
    typeof username !== 'string' || username.includes('..') ||
    !/^(?:1[3-9][0-9]{9}|[a-zA-Z0-9][a-zA-Z0-9_.-]{2,39})$/.test(username)
  ) {
    throw new PlatformAdminBridgeError('invalid_boss_username', ONBOARD_INPUT_MESSAGES.invalid_boss_username)
  }
  const displayName = normalizeBossName(source.displayName)
  const rawPassword = source.password
  let password = ''
  if (rawPassword !== undefined && rawPassword !== null) {
    if (typeof rawPassword !== 'string') {
      throw new PlatformAdminBridgeError('invalid_password', INVALID_BOSS_PASSWORD_MESSAGE)
    }
    if (rawPassword.trim() !== '') {
      if (
        rawPassword.length < 6 || rawPassword.length > 128 ||
        /[\p{Cc}\u2028\u2029]/u.test(rawPassword)
      ) {
        throw new PlatformAdminBridgeError('invalid_password', INVALID_BOSS_PASSWORD_MESSAGE)
      }
      password = rawPassword
    }
  }
  const result = await requestPlatformAdmin(options, `${ADMIN_PATH}/tenants/${tenantId}/bosses`, {
    body: { actor: wireActor(options.actor, tier), username, display_name: displayName, password }
  })
  const rawUserId = result.user_id ?? result.userId
  const userId = typeof rawUserId === 'number' && Number.isSafeInteger(rawUserId) && rawUserId > 0
    ? rawUserId
    : undefined
  const tempPassword = result.temp_password ?? result.tempPassword
  const returnedDisplayName = result.display_name ?? result.displayName ?? ''
  const passwordGenerated = flag(result.password_generated ?? result.passwordGenerated)
  const isActive = flag(result.is_active ?? result.isActive)
  const accessSyncPending = flag(result.access_sync_pending ?? result.accessSyncPending)
  if (
    result.ok !== true || userId === undefined || result.username !== username ||
    typeof tempPassword !== 'string' || tempPassword.length < 6 || tempPassword.length > 128 ||
    !tempPassword.trim() || /[\p{Cc}\u2028\u2029]/u.test(tempPassword) || tempPassword.includes(options.hmacSecret) ||
    typeof returnedDisplayName !== 'string' || (returnedDisplayName !== '' && returnedDisplayName !== displayName) ||
    passwordGenerated === undefined || isActive === undefined || accessSyncPending === undefined
  ) {
    throw unavailable()
  }
  return {
    ok: true,
    tenantId,
    userId,
    username,
    displayName: returnedDisplayName,
    tempPassword,
    passwordGenerated,
    isActive,
    accessSyncPending
  }
}
