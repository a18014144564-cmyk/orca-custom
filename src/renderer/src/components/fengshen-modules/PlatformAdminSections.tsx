import type { ManagedUserSummary } from './types'
import type { UiPlatformAdminTier } from './ManagedSidebarNav'
import type {
  PlatformAdminOverview,
  PlatformAdminPlanTierKey,
  PlatformAdminQuotaUsage as QuotaUsage,
  PlatformAdminScheduler as Scheduler,
  PlatformAdminTenant as Tenant,
  PlatformAdminTransport
} from './standalonePlatformAdminClient'

export type Overview = Omit<PlatformAdminOverview, 'actorTier'> & { actorTier: UiPlatformAdminTier }
export type PageTransport = Omit<PlatformAdminTransport, 'fetchOverview'> & {
  fetchOverview(): Promise<Overview>
}
export type StatusChange = { tenant: Tenant; label: string }
export type QuotaEdit = {
  tenantId: string
  label: string
  monthlyQuota: number | null
  monthlyQuotaPoints: number | null
  planTier: PlatformAdminPlanTierKey | 'custom' | null
  usedMonth: number
  usedMonthPoints: number
}
export type RowMenuState = {
  tenant: Tenant
  label: string
  ownEnabledTenant: boolean
  top: number
  right: number
}

export const adminButtonClass =
  'rounded-lg border border-[#E2DDD4] bg-white px-3.5 py-1.5 text-sm text-[#44403C] transition hover:bg-[#FAF8F4] disabled:cursor-not-allowed disabled:opacity-50'
export const adminPrimaryClass =
  'rounded-lg border border-[#A6472C] bg-[#A6472C] px-4 py-1.5 text-sm font-medium text-white transition hover:bg-[#8E3B23] disabled:cursor-not-allowed disabled:opacity-50'
export const adminInputClass =
  'mt-1 w-full rounded-lg border border-[#E2DDD4] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#A8A29E] focus:border-[#A6472C] focus:outline-none disabled:bg-[#F7F5F0]'
export const cellClass = 'px-3 py-3.5 text-center'
export const quotaPresets = [
  { label: '100万', value: '1000000' },
  { label: '500万', value: '5000000' },
  { label: '1000万', value: '10000000' }
] as const

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

export function formatTime(value: string | null): string {
  const timestamp = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(timestamp) ? timeFormat.format(timestamp) : '暂无记录'
}

export function formatCount(value: number): string {
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : '未知'
}

export const PLAN_TIER_LABELS: Record<PlatformAdminPlanTierKey | 'custom', string> = {
  solo: '单人版',
  small_team: '小团队版',
  large_team: '大团队版',
  custom: '自定义'
}

const adminPointsFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const adminFinePointsFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })

export function formatAdminComputePoints(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return '0'
  }
  if (value > 0 && value < 0.1) {
    return adminFinePointsFormat.format(Math.max(0.01, Math.round(value * 100) / 100))
  }
  return adminPointsFormat.format(Math.round(value * 10) / 10)
}

export function formatQuotaAmount(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    return '未知'
  }
  if (value < 10_000) {
    return value.toLocaleString('zh-CN')
  }
  if (value < 100_000_000) {
    return `${(value / 10_000).toFixed(value % 10_000 === 0 ? 0 : 1).replace(/\.0$/, '')} 万`
  }
  return `${(value / 100_000_000).toFixed(2).replace(/\.?0+$/, '')} 亿`
}

export function customerLabel(tenant: Tenant, index: number): string {
  const name = typeof tenant.name === 'string' ? tenant.name.trim() : ''
  const safeName =
    /\p{Script=Han}/u.test(name) &&
    /^[\p{Script=Han}0-9\u3000 ·、()（）《》【】－—]+$/u.test(name) &&
    !/密码|密钥/.test(name) &&
    !(tenant.tenantId && name.includes(tenant.tenantId)) &&
    !(tenant.slug && name.includes(tenant.slug))
  return safeName ? name : `客户 ${index + 1}`
}

export function isOwnTenant(user: ManagedUserSummary, tenant: Tenant): boolean {
  const { tenant_id, tenant_slug, tenantName } = user as ManagedUserSummary & {
    tenant_id?: string
    tenant_slug?: string
  }
  const currentName = tenantName?.trim()
  return Boolean(
    (tenant_id && tenant_id === tenant.tenantId) ||
    (tenant_slug && tenant_slug === tenant.slug) ||
    (currentName && typeof tenant.name === 'string' && currentName === tenant.name.trim())
  )
}

export function resolveCollectionDisplay(tenant: Tenant): {
  dot: string
  textClass: string
  label: string
} {
  if (!tenant.inGuanlanScheduler) {
    return { dot: 'bg-stone-300', textClass: 'text-[#8C857B]', label: '已暂停自动' }
  }
  switch (tenant.collectionStatus.overallStatus) {
    case 'healthy':
      return { dot: 'bg-emerald-500', textClass: 'text-[#18181B]', label: '运行正常' }
    case 'warning':
      return { dot: 'bg-amber-500', textClass: 'text-amber-700', label: '需关注' }
    case 'locked':
      return { dot: 'bg-red-500', textClass: 'text-red-700', label: '已锁定' }
    default:
      return { dot: 'bg-stone-300', textClass: 'text-[#8C857B]', label: '待同步' }
  }
}

export function isSchedulerDirty(saved: Scheduler, draft: Scheduler): boolean {
  if (
    saved.browserPoolEnabled !== draft.browserPoolEnabled ||
    saved.browserPoolMaxActive !== draft.browserPoolMaxActive ||
    saved.allowBrowserRefresh !== draft.allowBrowserRefresh
  ) {
    return true
  }
  const savedIds = [...new Set(saved.tenantIds)].sort()
  const draftIds = [...new Set(draft.tenantIds)].sort()
  return savedIds.length !== draftIds.length || savedIds.some((id, idx) => id !== draftIds[idx])
}

export function SummaryCards({ overview }: { overview: Overview }): React.JSX.Element {
  const { tenants, browserPool, backup, aiGatewayHealth, quotaSummary } = overview
  const warningCount = quotaSummary?.warningTenantCount ?? 0
  const exhaustedCount = quotaSummary?.exhaustedTenantCount ?? 0
  const backupMeta = {
    healthy: { label: '备份正常', dot: 'bg-emerald-500' },
    degraded: { label: '存在异常', dot: 'bg-amber-500' },
    empty: { label: '暂无备份', dot: 'bg-stone-300' }
  }[backup.status]
  const gatewayMeta = !aiGatewayHealth
    ? { label: '暂无状态', dot: 'bg-stone-300', detail: '暂不清楚是否有备用线路' }
    : aiGatewayHealth.activeGateway === 'fallback'
      ? {
          label: '已切备用通道',
          dot: 'bg-amber-500',
          detail: aiGatewayHealth.hasFallback ? '已配备用线路' : '单通道运行'
        }
      : {
          label: '主通道运行中',
          dot: 'bg-emerald-500',
          detail: aiGatewayHealth.hasFallback ? '已配备用线路' : '单通道运行'
        }

  const cards = [
    {
      title: '客户规模',
      value: `${tenants.filter((tenant) => tenant.enabled).length} / ${tenants.length} 家启用`,
      detail: '在服企业空间'
    },
    {
      title: '云端采集浏览器',
      dot: browserPool.enabled ? 'bg-[#D97757]' : 'bg-emerald-500',
      value: browserPool.enabled ? '休眠省内存' : '常驻运行',
      detail: browserPool.enabled
        ? `当前 ${formatCount(browserPool.activeCount)} / 最多 ${formatCount(browserPool.maxActive)} 个运行`
        : `当前 ${formatCount(browserPool.activeCount)} 个运行中`
    },
    {
      title: '每日全量备份',
      dot: backupMeta.dot,
      value: backupMeta.label,
      detail: `最新：${formatTime(backup.createdAt)}`,
      extra: `成功 ${formatCount(backup.databasesOkCount)} 项 · 异常 ${formatCount(backup.databasesFailedCount)} 项`
    },
    {
      title: '参谋对话通道',
      dot: gatewayMeta.dot,
      value: gatewayMeta.label,
      detail: gatewayMeta.detail
    },
    {
      title: '平台观澜算力',
      value: `本月已用 ${formatAdminComputePoints(quotaSummary?.totalUsedMonthPoints ?? 0)} 点`,
      detail: `今日 ${formatAdminComputePoints(quotaSummary?.totalUsedTodayPoints ?? 0)} 点 · Token ${formatQuotaAmount(quotaSummary?.totalUsedMonthTokens ?? quotaSummary?.totalUsedMonth ?? 0)}`,
      extra: `已设上限 ${formatCount(quotaSummary?.quotaConfiguredTenantCount ?? 0)} 家 · 预警 ${formatCount(warningCount)} 家 · 用尽 ${formatCount(exhaustedCount)} 家`,
      extraClass:
        exhaustedCount > 0
          ? 'font-medium text-red-700'
          : warningCount > 0
            ? 'font-medium text-amber-700'
            : 'text-[#8C857B]'
    }
  ]

  return (
    <section
      aria-label="运行总览"
      className="grid grid-cols-2 divide-y divide-[#F0ECE4] rounded-xl border border-[#EAE5DC] bg-white sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-5 lg:divide-x"
    >
      {cards.map(({ title, dot, value, detail, extra, extraClass }, idx) => (
        <div
          key={title}
          className={`p-4 sm:px-5 ${idx === cards.length - 1 ? 'col-span-2 sm:col-span-1' : ''}`}
        >
          <h2 className="text-xs font-normal text-[#8C857B]">{title}</h2>
          <p className="mt-1.5 flex items-center gap-1.5 text-base font-semibold tabular-nums text-[#18181B]">
            {dot && <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${dot}`} />}
            <span>{value}</span>
          </p>
          {detail && <p className="mt-1 text-xs tabular-nums text-[#8C857B]">{detail}</p>}
          {extra && (
            <p className={`mt-0.5 text-xs tabular-nums ${extraClass ?? 'text-[#8C857B]'}`}>
              {extra}
            </p>
          )}
        </div>
      ))}
    </section>
  )
}

export function TenantQuotaCell({
  label,
  usage
}: {
  label: string
  usage: QuotaUsage | undefined
}): React.JSX.Element {
  const {
    monthlyQuotaPoints = null,
    usedMonthPoints = 0,
    remainingMonthPoints = null,
    planTier = null,
    usagePercent,
    warningLevel = 'normal'
  } = usage ?? {}
  const percent =
    typeof usagePercent === 'number' && Number.isFinite(usagePercent)
      ? Math.min(100, Math.max(0, Math.round(usagePercent)))
      : 0
  const tone = {
    exhausted: { bar: 'bg-red-500', textClass: 'font-medium text-red-700', text: '已用尽' },
    warning: { bar: 'bg-amber-500', textClass: 'font-medium text-amber-700', text: '临近上限' },
    normal: { bar: 'bg-[#D97757]', textClass: 'text-[#8C857B]', text: `${percent}%` }
  }[warningLevel]
  const planBadge = planTier ? PLAN_TIER_LABELS[planTier] : null
  const remaining =
    monthlyQuotaPoints === null
      ? null
      : (remainingMonthPoints ?? Math.max(0, monthlyQuotaPoints - usedMonthPoints))
  return (
    <td className={`${cellClass} whitespace-nowrap`}>
      {monthlyQuotaPoints === null ? (
        <div className="flex flex-col items-center">
          <div className="tabular-nums text-[#18181B]">
            本月已用 {formatAdminComputePoints(usedMonthPoints)} 点
          </div>
          <span className="mt-0.5 text-xs text-[#8C857B]">
            不限量{planBadge ? ` · ${planBadge}` : ''}
          </span>
        </div>
      ) : (
        <div className="flex flex-col items-center">
          <div className="tabular-nums font-medium text-[#18181B]">
            剩余 {formatAdminComputePoints(remaining ?? 0)} /{' '}
            {formatAdminComputePoints(monthlyQuotaPoints)}
          </div>
          <div className="mt-1 flex items-center justify-center gap-2">
            <div
              role="progressbar"
              aria-label={`${label}本月观澜算力占比`}
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 w-16 overflow-hidden rounded-full bg-[#EFECE6]"
            >
              <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${percent}%` }} />
            </div>
            <span className={`text-xs tabular-nums ${tone.textClass}`}>
              {tone.text}
              {planBadge ? ` · ${planBadge}` : ''}
            </span>
          </div>
        </div>
      )}
    </td>
  )
}

export function TenantRawTokenCell({
  usage
}: {
  usage: QuotaUsage | undefined
}): React.JSX.Element {
  const monthTokens = usage?.usedMonthTokens ?? usage?.usedMonth ?? 0
  const todayTokens = usage?.usedTodayTokens ?? usage?.usedToday ?? 0
  return (
    <td className={`${cellClass} whitespace-nowrap text-xs tabular-nums text-[#57534E]`}>
      <div>本月 {formatQuotaAmount(monthTokens)}</div>
      <div className="mt-0.5 text-[#8C857B]">今日 {formatQuotaAmount(todayTokens)}</div>
    </td>
  )
}
