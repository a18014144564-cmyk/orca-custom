/**
 * Core types and environment configuration for Fengshen single-orcad multi-user mode (R2 Hardened).
 * Completely inactive unless ORCA_MANAGED_MULTI_USER=1 is set.
 */

export type FengshenUserContext = {
  tenantId: string
  tenantSlug: string
  userId: number
  username: string
  displayName?: string
  role: string
  roleCodes: string[]
  isBoss: boolean
  canManageAccounts?: boolean
  isSuperAdmin: boolean
  mustChangePassword?: boolean
  scopeMode: 'unrestricted' | 'station_scoped'
  allowedViews: string[]
  scopePredicates?: Record<string, unknown>
  scopeHash: string
}

export type PersistedDeviceBinding = {
  deviceId: string
  deviceTokenHash?: string
  userContext: FengshenUserContext
  seatDatabaseUrl?: string
  boundAt: number
  lastSeenAt: number
}

export type MultiUserRuntimeConfig = {
  enabled: boolean
  tenantRoot: string
  internalPort: number
  internalHmacSecret: string
  bwrapEnabled: boolean
  bwrapUnshareNet: boolean
  bwrapBinary: string
  sharedSkillsDir: string
  pyRendererDir: string
  playwrightBrowsersDir: string
  runtimesDir: string
  opencodeDir: string
  sandboxBridgeDir: string
  sandboxBridgeScript: string
  sandboxCollectionCliScript: string
  sandboxNodeBinary: string
  maxHeavyConcurrency: number
  globalSlotsDir: string
  globalMaxSlots: number
  warmStandbyEnabled: boolean
  warmStandbyIdleMs: number
  warmStandbyOpencodeBin: string
  cronHourlyMaxJitterSec: number
  dailyTokenSoftCap: number
  monthlyTokenQuota?: number | null
  subprocessTimeoutMs: number
  agentTaskTimeoutMs: number
  subprocessMemLimitKb: number
  subprocessNodeMaxOldSpaceMb: number
  userWorkspaceQuotaMb: number
  tenantAiKey: string
  upstreamAiBaseUrl: string
  upstreamAiFallbackBaseUrl?: string
  upstreamAiFallbackApiKey?: string
  upstreamAiFailoverCooldownMs?: number
  upstreamAiConnectTimeoutMs?: number
  egressAllowlist: string[]
  activeRevalidateTtlMs: number
  authGateUrl: string
  modelTierRoutes: Record<string, string[]>
}

export const COMPANY_QUOTA_EXHAUSTED_MESSAGE =
  '本公司当月参谋对话额度已用尽（模板广场常用报表仍可正常查询），请联系企业管理员补充额度'

export const SANDBOX_AI_PORT = 18080
export const SANDBOX_EGRESS_PORT = 18081
export const SANDBOX_COLLECTION_PORT = 18082
export const SANDBOX_PG_PORT = 5432

// Phase 2 P1-4: Exclude oapi.dingtalk.com by default to prevent blind CONNECT tunnels to /robot/send.
// Legitimate group notifications are sent under host-side controls, not via sandbox CONNECT.
export const DEFAULT_EGRESS_ALLOWLIST_HOSTS = [
  'api.dingtalk.com',
  'alidocs.dingtalk.com',
  'login.dingtalk.com',
  'gw.dingtalk.com',
  'mcp.dingtalk.com'
]

export const DEFAULT_MODEL_TIER_ROUTES: Readonly<Record<string, readonly string[]>> = {
  'guanlan-simple': ['Deepseek-V4.1-Flash-1214', 'Deepseek-v4.1-flash-1017'],
  'guanlan-pro': ['Qwen4-Max', 'DeepSeek-V4-Pro'],
  'guanlan-ultra': ['TokenSwitch-Ultra']
}

export function cloneDefaultModelTierRoutes(): Record<string, string[]> {
  const cloned: Record<string, string[]> = {}
  for (const [tier, models] of Object.entries(DEFAULT_MODEL_TIER_ROUTES)) {
    cloned[tier] = [...models]
  }
  return cloned
}

export function parseModelTierRoutes(raw: string | undefined): Record<string, string[]> {
  if (!raw || raw.trim().length === 0) {
    return cloneDefaultModelTierRoutes()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim())
  } catch {
    return cloneDefaultModelTierRoutes()
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return cloneDefaultModelTierRoutes()
  }
  const overrides: Record<string, string[]> = {}
  for (const [rawKey, rawValue] of Object.entries(parsed)) {
    const key = rawKey.trim()
    if (!key || !Array.isArray(rawValue)) {
      continue
    }
    const seen = new Set<string>()
    const deduped: string[] = []
    for (const item of rawValue) {
      if (typeof item !== 'string') {
        continue
      }
      const trimmed = item.trim()
      if (trimmed.length === 0 || seen.has(trimmed)) {
        continue
      }
      seen.add(trimmed)
      deduped.push(trimmed)
    }
    if (deduped.length > 0) {
      overrides[key] = deduped
    }
  }
  if (Object.keys(overrides).length === 0) {
    return cloneDefaultModelTierRoutes()
  }
  return { ...cloneDefaultModelTierRoutes(), ...overrides }
}

export function isFengshenMultiUserEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORCA_MANAGED_MULTI_USER === '1'
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) {
    return fallback
  }
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n)) {
    return fallback
  }
  return Math.max(min, Math.min(max, n))
}

function parseMemoryLimitEnv(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return fallback
  }
  if (trimmed === '0') {
    return 0
  }
  const n = Number(trimmed)
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    return fallback
  }
  return Math.max(min, Math.min(max, n))
}

export function readMultiUserRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env
): MultiUserRuntimeConfig {
  const enabled = isFengshenMultiUserEnabled(env)
  const tenantRoot = (env.ORCA_TENANT_ROOT || env.HOME || process.cwd()).trim()
  const rawAllowlist = (env.ORCA_EGRESS_ALLOWLIST || '').trim()
  const egressAllowlist = rawAllowlist
    ? rawAllowlist
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [...DEFAULT_EGRESS_ALLOWLIST_HOSTS]

  const rawMonthlyQuota = env.ORCA_MONTHLY_TOKEN_QUOTA?.trim() ?? ''
  const monthlyQuota = /^\d+$/.test(rawMonthlyQuota) ? Number(rawMonthlyQuota) : 0
  const sandboxBridgeDir = (env.ORCA_SANDBOX_BRIDGE_DIR || '/opt/orca-runtime/sandbox').trim()

  return {
    enabled,
    tenantRoot,
    internalPort: parseIntEnv(env.ORCA_INTERNAL_PORT, 16768, 1024, 65535),
    internalHmacSecret: (env.ORCA_INTERNAL_HMAC_SECRET || '').trim(),
    bwrapEnabled: env.ORCA_BWRAP_ENABLED !== '0',
    bwrapUnshareNet: env.ORCA_BWRAP_UNSHARE_NET !== '0',
    bwrapBinary: (env.ORCA_BWRAP_BIN || '/usr/bin/bwrap').trim(),
    sharedSkillsDir: (env.ORCA_SHARED_SKILLS_DIR || '/opt/orca-runtime/shared-skills').trim(),
    pyRendererDir: (env.ORCA_PY_RENDERER_DIR || '/opt/orca-runtime/py-renderer').trim(),
    playwrightBrowsersDir: (
      env.PLAYWRIGHT_BROWSERS_PATH || '/opt/orca-runtime/ms-playwright'
    ).trim(),
    runtimesDir: (env.ORCA_RUNTIMES_DIR || '/opt/orca-runtime/runtimes').trim(),
    opencodeDir: (env.ORCA_OPENCODE_DIR || '/opt/orca-runtime/opencode').trim(),
    sandboxBridgeDir,
    sandboxBridgeScript: (
      env.ORCA_SANDBOX_BRIDGE_SCRIPT || '/opt/orca-runtime/sandbox/sandbox-uds-bridge.mjs'
    ).trim(),
    sandboxCollectionCliScript: (
      env.ORCA_SANDBOX_COLLECTION_CLI ||
      `${sandboxBridgeDir.replace(/\/+$/, '')}/guanlan-collection-cli.mjs`
    ).trim(),
    sandboxNodeBinary: (env.ORCA_SANDBOX_NODE_BIN || '').trim(),
    maxHeavyConcurrency: parseIntEnv(env.ORCA_MAX_HEAVY_CONCURRENCY, 3, 1, 4),
    globalSlotsDir: (env.ORCA_GLOBAL_SLOTS_DIR || '/run/orca-global-slots').trim(),
    globalMaxSlots: parseIntEnv(env.ORCA_GLOBAL_MAX_SLOTS, 9, 1, 64),
    warmStandbyEnabled: env.ORCA_WARM_STANDBY_ENABLED !== '0',
    warmStandbyIdleMs: parseIntEnv(env.ORCA_WARM_STANDBY_IDLE_MS, 180_000, 5_000, 600_000),
    warmStandbyOpencodeBin: (
      env.ORCA_WARM_STANDBY_OPENCODE_BIN || '/usr/local/bin/opencode'
    ).trim(),
    cronHourlyMaxJitterSec: parseIntEnv(env.ORCA_CRON_HOURLY_JITTER_SEC, 180, 0, 600),
    dailyTokenSoftCap: parseIntEnv(env.ORCA_DAILY_TOKEN_SOFT_CAP, 200_000, 1_000, 100_000_000),
    monthlyTokenQuota:
      monthlyQuota > 0 ? Math.max(10_000, Math.min(1_000_000_000_000, monthlyQuota)) : null,
    subprocessTimeoutMs: parseIntEnv(env.ORCA_SUBPROCESS_TIMEOUT_MS, 180_000, 5_000, 600_000),
    agentTaskTimeoutMs: parseIntEnv(env.ORCA_AGENT_TASK_TIMEOUT_MS, 900_000, 30_000, 3_600_000),
    subprocessMemLimitKb: parseMemoryLimitEnv(
      env.ORCA_SUBPROCESS_MEM_LIMIT_KB,
      16_777_216,
      131_072,
      67_108_864
    ),
    subprocessNodeMaxOldSpaceMb: parseMemoryLimitEnv(
      env.ORCA_SUBPROCESS_NODE_MAX_OLD_SPACE_MB,
      1024,
      128,
      4096
    ),
    userWorkspaceQuotaMb: parseIntEnv(env.ORCA_USER_WORKSPACE_QUOTA_MB, 512, 16, 10_240),
    tenantAiKey: (env.ORCA_TENANT_AI_KEY || '').trim(),
    upstreamAiBaseUrl: (env.ORCA_UPSTREAM_AI_BASE_URL || 'http://127.0.0.1:3010/v1').trim(),
    upstreamAiFallbackBaseUrl: (env.ORCA_UPSTREAM_AI_FALLBACK_BASE_URL || '').trim(),
    upstreamAiFallbackApiKey: (env.ORCA_UPSTREAM_AI_FALLBACK_API_KEY || '').trim(),
    upstreamAiFailoverCooldownMs: parseIntEnv(
      env.ORCA_UPSTREAM_AI_FAILOVER_COOLDOWN_MS,
      60_000,
      5_000,
      600_000
    ),
    upstreamAiConnectTimeoutMs: parseIntEnv(
      env.ORCA_UPSTREAM_AI_CONNECT_TIMEOUT_MS,
      15_000,
      2_000,
      120_000
    ),
    egressAllowlist,
    activeRevalidateTtlMs: parseIntEnv(env.ORCA_ACTIVE_REVALIDATE_TTL_MS, 30_000, 100, 30_000),
    authGateUrl: (env.ORCA_AUTH_GATE_URL || 'http://127.0.0.1:6790').trim(),
    modelTierRoutes: parseModelTierRoutes(env.ORCA_MODEL_TIER_ROUTES)
  }
}

export function normalizeIncomingUserContext(raw: unknown): FengshenUserContext | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Record<string, unknown>
  const userId =
    typeof obj.userId === 'number'
      ? obj.userId
      : typeof obj.user_id === 'number'
        ? obj.user_id
        : Number.NaN
  if (!Number.isInteger(userId) || userId <= 0) {
    return null
  }
  const username = String(obj.username ?? '').trim()
  const tenantId = String(obj.tenantId ?? obj.tenant_id ?? '').trim()
  const tenantSlug = String(obj.tenantSlug ?? obj.tenant_slug ?? '').trim()
  if (!username || !tenantSlug) {
    return null
  }
  const role = String(obj.role ?? 'operator')
    .trim()
    .toLowerCase()
  const rawRoleCodes = obj.roleCodes ?? obj.role_codes
  const roleCodes = Array.isArray(rawRoleCodes)
    ? rawRoleCodes.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
    : []
  const isBoss =
    Boolean(obj.isBoss ?? obj.is_boss) || role === 'owner' || roleCodes.includes('boss')
  const isSuperAdmin = Boolean(obj.isSuperAdmin ?? obj.is_superadmin)
  const rawScopeMode = String(obj.scopeMode ?? obj.scope_mode ?? 'station_scoped')
  const scopeMode: 'unrestricted' | 'station_scoped' =
    rawScopeMode === 'unrestricted' ? 'unrestricted' : 'station_scoped'
  const rawViews = obj.allowedViews ?? obj.allowed_views
  const allowedViews = Array.isArray(rawViews)
    ? rawViews.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : []
  const rawPreds = obj.scopePredicates ?? obj.scope_predicates ?? obj.scope_predicate_map
  const scopePredicates =
    rawPreds && typeof rawPreds === 'object' && !Array.isArray(rawPreds)
      ? (rawPreds as Record<string, unknown>)
      : undefined
  const scopeHash = String(obj.scopeHash ?? obj.scope_hash ?? '').trim()
  const rawDisplayName = obj.displayName ?? obj.display_name
  const displayName =
    typeof rawDisplayName === 'string'
      ? Array.from(rawDisplayName.replace(/[\p{Cc}\u2028\u2029]/gu, '').trim())
          .slice(0, 60)
          .join('')
          .trimEnd()
      : ''
  return {
    tenantId,
    tenantSlug,
    userId,
    username,
    displayName: displayName || username,
    role,
    roleCodes,
    isBoss,
    canManageAccounts:
      role !== 'ops_readonly' &&
      !roleCodes.some((code) => code.trim().toLowerCase() === 'ops_readonly') &&
      (isBoss || Boolean(obj.canManageAccounts ?? obj.can_manage_accounts)),
    isSuperAdmin,
    mustChangePassword: Boolean(obj.mustChangePassword ?? obj.must_change_password),
    scopeMode,
    allowedViews,
    ...(scopePredicates ? { scopePredicates } : {}),
    scopeHash
  }
}
