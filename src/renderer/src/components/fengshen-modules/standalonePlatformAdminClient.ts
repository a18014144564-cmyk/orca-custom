export type StandalonePlatformRole = 'superadmin' | 'ops_readonly'

export type StandalonePlatformAdminUser = {
  id: number
  username: string
  displayName: string
  platformRole: StandalonePlatformRole
  mustChangePassword: boolean
}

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

export type PlatformAdminQuotaUsage = {
  monthlyQuota: number | null
  monthlyQuotaPoints?: number | null
  planTier?: PlatformAdminPlanTierKey | 'custom' | null
  usedToday: number
  usedMonth: number
  usedTodayPoints?: number
  usedMonthPoints?: number
  usedTodayTokens?: number
  usedMonthTokens?: number
  requestsMonth: number
  remainingMonth: number | null
  remainingMonthPoints?: number | null
  usagePercent: number | null
  warningLevel: 'normal' | 'warning' | 'exhausted'
}

export type PlatformAdminTenant = {
  quotaUsage?: PlatformAdminQuotaUsage
  tenantId: string
  slug: string
  name: string
  enabled: boolean
  boundCityCount: number
  inGuanlanScheduler: boolean
  collectionStatus: { overallStatus: string; lastSuccessAt: string | null }
}

export type PlatformAdminScheduler = {
  tenantIds: string[]
  browserPoolEnabled: boolean
  browserPoolMaxActive: number
  allowBrowserRefresh: boolean
}

export type PlatformAdminOverview = {
  actorTier: StandalonePlatformRole
  tenants: PlatformAdminTenant[]
  planPresets?: PlatformAdminPlanPreset[]
  quotaSummary?: {
    quotaConfiguredTenantCount: number
    warningTenantCount: number
    exhaustedTenantCount: number
    totalUsedToday: number
    totalUsedMonth: number
    totalUsedTodayPoints?: number
    totalUsedMonthPoints?: number
    totalUsedTodayTokens?: number
    totalUsedMonthTokens?: number
    totalRequestsMonth: number
  }
  scheduler: PlatformAdminScheduler
  browserPool: { enabled: boolean; maxActive: number; activeCount: number }
  backup: {
    status: 'healthy' | 'degraded' | 'empty'
    createdAt: string | null
    databasesOkCount: number
    databasesFailedCount: number
  }
  aiGatewayHealth?: { hasFallback: boolean; activeGateway: 'primary' | 'fallback' }
}

export type PlatformAdminOnboardResult = {
  ok: true
  tenantId: string
  slug: string
  companyName: string
  bossUsername: string
  bossName?: string
  tempPassword: string
  monthlyQuota: number | null
  monthlyQuotaPoints?: number | null
  planTier?: PlatformAdminPlanTierKey | 'custom' | null
  browserReady: boolean
  schedulerAdded: boolean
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

export interface PlatformAdminTransport {
  fetchOverview(): Promise<PlatformAdminOverview>
  triggerCollection(input: { tenantId: string }): Promise<{ queued?: boolean }>
  syncTenantSeats(input: { tenantId: string }): Promise<{ syncedCount: number; failedCount: number }>
  setTenantStatus(input: { tenantId: string; enabled: boolean }): Promise<void>
  setTenantQuota(input: {
    tenantId: string
    monthlyQuota?: number | null
    monthlyQuotaPoints?: number | null
    planTier?: PlatformAdminPlanTierKey | 'custom' | null
  }): Promise<void>
  updatePlanPresets?(input: {
    presets: Array<{
      key: PlatformAdminPlanTierKey
      monthlyQuotaPoints: number
      recommendedSeats: number
    }>
  }): Promise<{ planPresets: PlatformAdminPlanPreset[] } | void>
  listTenantBosses(input: { tenantId: string }): Promise<{ bosses: PlatformAdminTenantBoss[] }>
  createTenantBoss(input: {
    tenantId: string
    username: string
    displayName: string
    password: string
  }): Promise<PlatformAdminCreateTenantBossResult>
  updateSchedulerConfig(input: {
    config: {
      ORCA_SCHEDULER_TENANT_IDS: string[]
      ORCA_BROWSER_POOL_ENABLED: boolean
      ORCA_BROWSER_POOL_MAX_ACTIVE: number
      ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH: boolean
    }
  }): Promise<void>
  onboardTenant(input: {
    companyName: string
    slug?: string | null
    bossUsername: string
    bossName: string
    monthlyQuota?: number | null
    monthlyQuotaPoints?: number | null
    planTier?: PlatformAdminPlanTierKey | 'custom' | null
    agencyId: string | null
  }): Promise<PlatformAdminOnboardResult>
}

type RequestOptions = { fetchImpl?: typeof fetch; onUnauthorized?: () => void }
type SessionProbe =
  | { status: 'active'; user: StandalonePlatformAdminUser }
  | { status: 'unauthorized' }
  | { status: 'unavailable' }
type JsonRecord = Record<string, unknown>

export const STANDALONE_PLATFORM_ADMIN_STORAGE_KEY = 'orca.managedPlatformAdminSession'
export const STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE = '登录状态已失效，请重新登录。'
export const STANDALONE_PLATFORM_ADMIN_TITLE = '观澜平台总后台'
const sessionEvent = 'orca.managedPlatformAdminSession.changed'
const apiRoot = '/orca-auth/platform-admin'

function record(value: unknown): JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {}
}

function role(value: unknown): value is StandalonePlatformRole {
  return value === 'superadmin' || value === 'ops_readonly'
}

export function parseStandalonePlatformAdminUser(raw: unknown): StandalonePlatformAdminUser | null {
  const { id, username, displayName, platformRole, mustChangePassword } = record(raw)
  if (
    typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 ||
    typeof username !== 'string' || !username.trim() ||
    typeof displayName !== 'string' || !displayName.trim() ||
    !role(platformRole) || typeof mustChangePassword !== 'boolean'
  ) return null
  return { id, username, displayName, platformRole, mustChangePassword }
}

function parseStored(raw: string | null): StandalonePlatformAdminUser | null {
  try {
    return raw === null ? null : parseStandalonePlatformAdminUser(JSON.parse(raw))
  } catch {
    return null
  }
}

function readStorage(storage: 'sessionStorage' | 'localStorage'): string | null {
  try {
    return window[storage].getItem(STANDALONE_PLATFORM_ADMIN_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeStorage(storage: 'sessionStorage' | 'localStorage', raw: string | null): void {
  try {
    if (raw === null) window[storage].removeItem(STANDALONE_PLATFORM_ADMIN_STORAGE_KEY)
    else window[storage].setItem(STANDALONE_PLATFORM_ADMIN_STORAGE_KEY, raw)
  } catch {
    return
  }
}

export function readStoredStandalonePlatformAdmin(): StandalonePlatformAdminUser | null {
  const session = parseStored(readStorage('sessionStorage'))
  if (session) return session
  const local = parseStored(readStorage('localStorage'))
  if (local) writeStorage('sessionStorage', JSON.stringify(local))
  return local
}

function publish(user: StandalonePlatformAdminUser | null): void {
  const raw = user === null ? null : JSON.stringify(user)
  writeStorage('sessionStorage', raw)
  writeStorage('localStorage', raw)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(sessionEvent, { detail: user }))
  }
}

export function writeStoredStandalonePlatformAdmin(user: StandalonePlatformAdminUser): void {
  publish(user)
}

export function clearStoredStandalonePlatformAdmin(): void {
  publish(null)
}

export function subscribeStandalonePlatformAdmin(
  listener: (user: StandalonePlatformAdminUser | null) => void
): () => void {
  function onStorage(event: StorageEvent): void {
    if (event.storageArea !== null && event.storageArea !== window.localStorage) return
    if (event.key !== STANDALONE_PLATFORM_ADMIN_STORAGE_KEY && event.key !== null) return
    const user = parseStored(event.newValue)
    writeStorage('sessionStorage', user === null ? null : JSON.stringify(user))
    listener(user)
  }
  function onSession(event: Event): void {
    listener(parseStandalonePlatformAdminUser((event as CustomEvent<unknown>).detail))
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(sessionEvent, onSession)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(sessionEvent, onSession)
  }
}

function send(fetchImpl: typeof fetch, path: string, body?: object): Promise<Response> {
  return fetchImpl(`${apiRoot}${path}`, {
    credentials: 'same-origin',
    ...(body === undefined
      ? { method: 'GET' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
}

export async function probeStandalonePlatformAdminSession(fetchImpl = fetch): Promise<SessionProbe> {
  try {
    const response = await send(fetchImpl, '/me')
    if (response.status === 401 || response.status === 403) return { status: 'unauthorized' }
    if (response.status === 200) {
      const { ok, mode, user } = record(await response.json())
      const parsed = parseStandalonePlatformAdminUser(user)
      if (ok === true && mode === 'platform_admin_standalone' && parsed) {
        return { status: 'active', user: parsed }
      }
    }
  } catch {
    return { status: 'unavailable' }
  }
  return { status: 'unavailable' }
}

export async function logoutStandalonePlatformAdmin(fetchImpl = fetch): Promise<void> {
  try {
    await send(fetchImpl, '/logout', {})
  } catch {
    return
  } finally {
    clearStoredStandalonePlatformAdmin()
  }
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function errorMessage(status: number, code: string, fallback: string, changingPassword: boolean): string {
  if (changingPassword && (status === 400 || status === 403) &&
    /current_password/.test(code) && /(?:invalid|incorrect|wrong|mismatch)/.test(code)) {
    return '当前密码不正确，请重新输入。'
  }
  if (changingPassword) {
    if (code === 'password_unchanged') return '新密码不能与当前密码相同。'
    if (code === 'invalid_new_password') {
      return '新密码长度须为 6～128 位，且不能包含换行或控制字符。'
    }
  }
  if (status === 403) {
    if (code === 'platform_admin_superadmin_required') return '只有平台总管可以执行此操作。'
    if (/^csrf_/.test(code)) return '请求来源校验未通过，请刷新页面后重试。'
    return '当前账号无权执行此操作。'
  }
  if (status === 429) return '操作过于频繁，请稍后再试。'
  if (status >= 500) return fallback
  if (/(?:duplicate|exists|taken|conflict|in_use|already|unique)/.test(code)) {
    if (/(?:company|tenant_name)/.test(code)) return '客户名称已存在，请换一个。'
    if (/slug/.test(code)) return '专属短码已被使用，请换一个。'
    if (/(?:username|account)/.test(code)) return '登录账号已被使用，请换一个。'
  }
  if (status === 400) {
    if (code === 'invalid_boss_username') {
      return '老板登录账号支持 11 位手机号，或 3 至 40 位字母数字开头的账号。'
    }
    if (code === 'invalid_boss_name') {
      return '老板姓名格式不正确，请填写 1 至 30 个常规字符。'
    }
    if (code === 'invalid_password') {
      return '初始密码长度须为 6～128 位，且不能包含换行或控制字符。'
    }
  }
  if (status === 400 && /plan_presets/.test(code)) {
    return '套餐观澜算力或建议席位数设置不合法，请检查后重试。'
  }
  if (status === 400 && /quota/.test(code)) {
    return '月度观澜算力须为正数，或设为不限量。'
  }
  if (/(?:disable|deactivate)/.test(code)) return '该客户不可停用。'
  if (changingPassword && status === 400 && /password/.test(code)) {
    return '新密码不符合要求，请检查后重试。'
  }
  if (status === 404) return '未找到所请求的记录，请刷新后重试。'
  if (status === 409) return '当前状态已发生变化，请刷新后重试。'
  return fallback
}

async function request(
  options: RequestOptions,
  path: string,
  body?: object,
  fallback = '操作未完成，请稍后重试。'
): Promise<JsonRecord> {
  let response: Response
  try {
    response = await send(options.fetchImpl ?? fetch, path, body)
  } catch {
    throw new Error(fallback)
  }
  if (response.status === 401) {
    clearStoredStandalonePlatformAdmin()
    options.onUnauthorized?.()
    throw new Error(STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE)
  }
  let payload: JsonRecord = {}
  try {
    payload = record(await response.json())
  } catch {
    if (response.ok && response.status !== 204) throw new Error(fallback)
  }
  if (!response.ok || payload.ok === false) {
    const code = text(payload.code ?? payload.error_code) || text(record(payload.error).code) || text(payload.error)
    throw new Error(errorMessage(response.status, code, fallback, path === '/change-password'))
  }
  return payload
}

export async function changeStandalonePlatformAdminPassword(
  input: { currentPassword: string; newPassword: string },
  options: RequestOptions = {}
): Promise<void> {
  await request(options, '/change-password', {
    currentPassword: input.currentPassword,
    newPassword: input.newPassword
  }, '修改密码失败，请稍后重试。')
}

function dataOf(payload: JsonRecord): JsonRecord {
  return record(payload.data ?? payload.result ?? payload)
}

function normalizePlanTier(value: unknown): PlatformAdminPlanTierKey | 'custom' | null {
  return value === 'solo' || value === 'small_team' || value === 'large_team' || value === 'custom'
    ? value
    : null
}

function normalizePlanPresets(value: unknown): PlatformAdminPlanPreset[] {
  const byKey = new Map<PlatformAdminPlanTierKey, PlatformAdminPlanPreset>(
    DEFAULT_PLATFORM_PLAN_PRESETS.map((item) => [item.key, { ...item }])
  )
  if (Array.isArray(value)) {
    for (const raw of value) {
      const item = record(raw)
      const key = item.key
      if (key !== 'solo' && key !== 'small_team' && key !== 'large_team') {
        continue
      }
      const fallback = byKey.get(key)!
      const pts = nullableNumber(item.monthlyQuotaPoints ?? item.monthly_quota_points)
      const seats = nullableNumber(item.recommendedSeats ?? item.recommended_seats)
      byKey.set(key, {
        key,
        label: fallback.label,
        monthlyQuotaPoints: pts !== null && pts >= 1 ? pts : fallback.monthlyQuotaPoints,
        recommendedSeats:
          seats !== null && Number.isSafeInteger(seats) && seats >= 1
            ? seats
            : fallback.recommendedSeats
      })
    }
  }
  return ['solo', 'small_team', 'large_team'].map((k) => byKey.get(k as PlatformAdminPlanTierKey)!)
}

function normalizeTenant(value: unknown): PlatformAdminTenant {
  const tenant = record(value)
  const collection = record(tenant.collection_status)
  const usage = record(tenant.quotaUsage ?? tenant.quota_usage)
  const warning = usage.warningLevel ?? usage.warning_level
  const usedToday = count(usage.usedToday ?? usage.used_today)
  const usedMonth = count(usage.usedMonth ?? usage.used_month)
  return {
    tenantId: text(tenant.tenant_id),
    slug: text(tenant.slug),
    name: text(tenant.name ?? tenant.company_name),
    enabled: tenant.enabled === true,
    boundCityCount: count(tenant.bound_city_count),
    inGuanlanScheduler: tenant.in_guanlan_scheduler === true,
    collectionStatus: {
      overallStatus: text(collection.overall_status),
      lastSuccessAt: nullableText(collection.last_success_at)
    },
    ...(Object.keys(usage).length > 0 ? { quotaUsage: {
      monthlyQuota: nullableNumber(usage.monthlyQuota ?? usage.monthly_quota),
      monthlyQuotaPoints: nullableNumber(usage.monthlyQuotaPoints ?? usage.monthly_quota_points),
      planTier: normalizePlanTier(usage.planTier ?? usage.plan_tier),
      usedToday,
      usedMonth,
      usedTodayPoints: count(usage.usedTodayPoints ?? usage.used_today_points),
      usedMonthPoints: count(usage.usedMonthPoints ?? usage.used_month_points),
      usedTodayTokens: count(usage.usedTodayTokens ?? usage.used_today_tokens ?? usedToday),
      usedMonthTokens: count(usage.usedMonthTokens ?? usage.used_month_tokens ?? usedMonth),
      requestsMonth: count(usage.requestsMonth ?? usage.requests_month),
      remainingMonth: nullableNumber(usage.remainingMonth ?? usage.remaining_month),
      remainingMonthPoints: nullableNumber(
        usage.remainingMonthPoints ?? usage.remaining_month_points ?? usage.remainingPoints ?? usage.remaining_points
      ),
      usagePercent: nullableNumber(usage.usagePercent ?? usage.usage_percent),
      warningLevel: warning === 'warning' || warning === 'exhausted' ? warning : 'normal'
    } } : {})
  }
}

function normalizeQuota(value: unknown): NonNullable<PlatformAdminOverview['quotaSummary']> {
  const quota = record(value)
  const totalUsedToday = count(quota.totalUsedToday ?? quota.total_used_today)
  const totalUsedMonth = count(quota.totalUsedMonth ?? quota.total_used_month)
  return {
    quotaConfiguredTenantCount: count(quota.quotaConfiguredTenantCount ?? quota.quota_configured_tenant_count),
    warningTenantCount: count(quota.warningTenantCount ?? quota.warning_tenant_count),
    exhaustedTenantCount: count(quota.exhaustedTenantCount ?? quota.exhausted_tenant_count),
    totalUsedToday,
    totalUsedMonth,
    totalUsedTodayPoints: count(quota.totalUsedTodayPoints ?? quota.total_used_today_points),
    totalUsedMonthPoints: count(quota.totalUsedMonthPoints ?? quota.total_used_month_points),
    totalUsedTodayTokens: count(quota.totalUsedTodayTokens ?? quota.total_used_today_tokens ?? totalUsedToday),
    totalUsedMonthTokens: count(quota.totalUsedMonthTokens ?? quota.total_used_month_tokens ?? totalUsedMonth),
    totalRequestsMonth: count(quota.totalRequestsMonth ?? quota.total_requests_month)
  }
}

function normalizeBrowserPool(value: unknown): PlatformAdminOverview['browserPool'] {
  const pool = record(value)
  return { enabled: pool.enabled === true, maxActive: count(pool.max_active), activeCount: count(pool.active_count) }
}

function normalizeBackup(value: unknown): PlatformAdminOverview['backup'] {
  const backup = record(value)
  return {
    status: backup.status === 'healthy' || backup.status === 'degraded' ? backup.status : 'empty',
    createdAt: nullableText(backup.created_at),
    databasesOkCount: count(backup.databases_ok_count),
    databasesFailedCount: count(backup.databases_failed_count)
  }
}

function normalizeTenants(value: unknown): PlatformAdminTenant[] {
  return Array.isArray(value) ? value.map(normalizeTenant) : []
}

function normalizeBoss(value: unknown): PlatformAdminTenantBoss {
  const boss = record(value)
  return {
    userId: count(boss.user_id ?? boss.userId),
    username: text(boss.username),
    displayName: text(boss.display_name ?? boss.displayName),
    isActive: (boss.is_active ?? boss.isActive) === true,
    createdAt: nullableText(boss.created_at ?? boss.createdAt),
    lastLoginAt: nullableText(boss.last_login_at ?? boss.lastLoginAt),
    mustChangePassword: (boss.must_change_password ?? boss.mustChangePassword) === true
  }
}

function normalizeBosses(value: unknown): PlatformAdminTenantBoss[] {
  return Array.isArray(value) ? value.map(normalizeBoss) : []
}

export function createStandalonePlatformAdminClient(options: RequestOptions = {}): PlatformAdminTransport & {
  fetchTenants(): Promise<PlatformAdminTenant[]>
  fetchQuota(): Promise<NonNullable<PlatformAdminOverview['quotaSummary']>>
  fetchBrowserPool(): Promise<PlatformAdminOverview['browserPool']>
  fetchBackup(): Promise<PlatformAdminOverview['backup']>
} {
  const get = async (path: string) => dataOf(await request(options, path))
  const post = async (path: string, body: object) => dataOf(await request(options, path, body))
  const tenantPath = (tenantId: string) => `/tenants/${encodeURIComponent(tenantId)}`
  return {
    async fetchOverview() {
      const payload = await request(options, '/overview')
      const data = dataOf(payload)
      const overview = record(data.overview ?? data)
      const actorTier = overview.actor_tier ?? data.actor_tier ?? payload.actor_tier
      if (!role(actorTier) || !Array.isArray(overview.tenants)) {
        throw new Error('未能读取运维状态，请稍后刷新。')
      }
      const scheduler = record(overview.scheduler)
      const quota = overview.quotaSummary ?? overview.quota_summary
      const rawPresets = overview.planPresets ?? overview.plan_presets
      const gateway = record(overview.ai_gateway_health ?? overview.aiGatewayHealth)
      const activeGateway = gateway.active_gateway ?? gateway.activeGateway
      return {
        actorTier,
        tenants: normalizeTenants(overview.tenants),
        ...(rawPresets !== undefined ? { planPresets: normalizePlanPresets(rawPresets) } : {}),
        ...(quota == null ? {} : { quotaSummary: normalizeQuota(quota) }),
        scheduler: {
          tenantIds: Array.isArray(scheduler.tenant_ids)
            ? scheduler.tenant_ids.filter((id): id is string => typeof id === 'string') : [],
          browserPoolEnabled: scheduler.browser_pool_enabled === true,
          browserPoolMaxActive: count(scheduler.browser_pool_max_active),
          allowBrowserRefresh: scheduler.allow_browser_refresh === true
        },
        browserPool: normalizeBrowserPool(overview.browser_pool),
        backup: normalizeBackup(overview.backup),
        ...(activeGateway === 'primary' || activeGateway === 'fallback' ? { aiGatewayHealth: {
          activeGateway, hasFallback: (gateway.has_fallback ?? gateway.hasFallback) === true
        } } : {})
      }
    },
    async fetchTenants() {
      const data = await get('/tenants')
      return normalizeTenants(data.tenants)
    },
    async fetchQuota() {
      const data = await get('/quota')
      return normalizeQuota(data.quotaSummary ?? data.quota_summary ?? data.quota ?? data)
    },
    async fetchBrowserPool() {
      const data = await get('/browser-pool')
      return normalizeBrowserPool(data.browser_pool ?? data)
    },
    async fetchBackup() {
      const data = await get('/backup')
      return normalizeBackup(data.backup ?? data)
    },
    async onboardTenant(input) {
      const slug = typeof input.slug === 'string' ? input.slug.trim().toLowerCase() : ''
      const result = await post('/tenants/onboard', {
        company_name: input.companyName,
        slug,
        boss_username: input.bossUsername,
        boss_name: input.bossName,
        monthly_quota: input.monthlyQuota ?? null,
        ...(input.monthlyQuotaPoints !== undefined
          ? { monthly_quota_points: input.monthlyQuotaPoints }
          : {}),
        ...(input.planTier !== undefined ? { plan_tier: input.planTier } : {}),
        agency_id: input.agencyId
      })
      return {
        ok: true,
        tenantId: text(result.tenant_id),
        slug: text(result.slug ?? result.tenant_slug, slug),
        companyName: text(result.company_name),
        bossUsername: text(result.boss_username),
        bossName: text(result.boss_name),
        tempPassword: text(result.temp_password),
        monthlyQuota: nullableNumber(result.monthly_quota),
        monthlyQuotaPoints: nullableNumber(result.monthly_quota_points ?? result.monthlyQuotaPoints),
        planTier: normalizePlanTier(result.plan_tier ?? result.planTier),
        browserReady: result.browser_ready === true,
        schedulerAdded: result.scheduler_added === true
      }
    },
    async updatePlanPresets({ presets }) {
      const result = await post('/plan-presets', { presets })
      return { planPresets: normalizePlanPresets(result.planPresets ?? result.plan_presets) }
    },
    async updateSchedulerConfig({ config }) {
      await post('/scheduler-config', { config })
    },
    async setTenantStatus({ tenantId, enabled }) {
      await post(`${tenantPath(tenantId)}/status`, { enabled })
    },
    async setTenantQuota({ tenantId, monthlyQuota, monthlyQuotaPoints, planTier }) {
      const body: Record<string, unknown> = {}
      if (monthlyQuotaPoints !== undefined) {
        body.monthly_quota_points = monthlyQuotaPoints
        body.plan_tier = planTier ?? null
      } else {
        body.monthly_token_quota = monthlyQuota ?? null
      }
      await post(`${tenantPath(tenantId)}/quota`, body)
    },
    async triggerCollection({ tenantId }) {
      const result = await post(`${tenantPath(tenantId)}/trigger-collection`, { task_key: 'all' })
      return typeof result.queued === 'boolean' ? { queued: result.queued } : {}
    },
    async syncTenantSeats({ tenantId }) {
      const result = await post(`${tenantPath(tenantId)}/sync-seats`, {})
      return { syncedCount: count(result.synced_count), failedCount: count(result.failed_count) }
    },
    async listTenantBosses({ tenantId }) {
      const data = await get(`${tenantPath(tenantId)}/bosses`)
      return { bosses: normalizeBosses(data.bosses) }
    },
    async createTenantBoss({ tenantId, username, displayName, password }) {
      const result = await post(`${tenantPath(tenantId)}/bosses`, {
        username,
        display_name: displayName,
        password
      })
      return {
        ok: true,
        tenantId: text(result.tenant_id, tenantId),
        userId: count(result.user_id ?? result.userId),
        username: text(result.username, username),
        displayName: text(result.display_name ?? result.displayName),
        tempPassword: text(result.temp_password ?? result.tempPassword),
        passwordGenerated: (result.password_generated ?? result.passwordGenerated) === true,
        isActive: (result.is_active ?? result.isActive) === true,
        accessSyncPending: (result.access_sync_pending ?? result.accessSyncPending) === true
      }
    }
  }
}
