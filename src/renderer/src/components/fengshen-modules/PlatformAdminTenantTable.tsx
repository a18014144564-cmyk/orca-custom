import { MoreHorizontal, Search } from 'lucide-react'
import {
  TenantQuotaCell,
  TenantRawTokenCell,
  cellClass,
  formatCount,
  formatTime,
  resolveCollectionDisplay
} from './PlatformAdminSections'
import type {
  PlatformAdminPlanTierKey,
  PlatformAdminTenant as Tenant
} from './standalonePlatformAdminClient'

const ghostActionClass =
  'rounded-md px-2 py-1 text-xs font-medium text-[#44403C] transition hover:bg-[#F3EFE8] disabled:cursor-not-allowed disabled:opacity-45'

export type FilteredTenantItem = {
  tenant: Tenant
  label: string
  ownEnabledTenant: boolean
}

export function PlatformAdminTenantTable({
  items,
  totalCount,
  searchQuery,
  busy,
  isSuperadmin,
  canTriggerCollection,
  openMenuTenantId,
  onSearchChange,
  onTriggerCollection,
  onManageBosses,
  onEditQuota,
  onOpenMenu
}: {
  items: FilteredTenantItem[]
  totalCount: number
  searchQuery: string
  busy: boolean
  isSuperadmin: boolean
  canTriggerCollection: boolean
  openMenuTenantId: string | null
  onSearchChange: (value: string) => void
  onTriggerCollection: (tenantId: string) => void
  onManageBosses: (tenantId: string, label: string, trigger: HTMLButtonElement) => void
  onEditQuota: (
    tenantId: string,
    label: string,
    monthlyQuota: number | null,
    usedMonth: number,
    trigger: HTMLButtonElement,
    monthlyQuotaPoints?: number | null,
    usedMonthPoints?: number,
    planTier?: PlatformAdminPlanTierKey | 'custom' | null
  ) => void
  onOpenMenu: (
    trigger: HTMLButtonElement,
    tenant: Tenant,
    label: string,
    ownEnabledTenant: boolean
  ) => void
}): React.JSX.Element {
  return (
    <section className="rounded-xl border border-[#EAE5DC] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0ECE4] px-5 py-3.5">
        <h2 className="text-[15px] font-semibold text-[#18181B]">客户列表</h2>
        <div className="relative w-full sm:w-52">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#A8A29E]"
          />
          <input
            type="search"
            aria-label="搜索客户"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索客户…"
            className="w-full rounded-lg border border-[#EAE5DC] bg-[#FAF8F4] py-1.5 pl-8 pr-3 text-xs text-[#18181B] placeholder:text-[#A8A29E] transition focus:border-[#A6472C]/50 focus:bg-white focus:outline-none"
          />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table
          aria-label="客户列表"
          className="w-full min-w-[42rem] border-collapse text-center text-sm"
        >
          <thead>
            <tr className="border-b border-[#F0ECE4] text-xs font-normal text-[#8C857B]">
              {['客户名称', '服务状态', '绑定城市', '自动采集', '观澜算力', '原始 Token', '操作'].map(
                (heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="whitespace-nowrap px-3 py-2.5 font-normal"
                  >
                    {heading}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F4F1EB]">
            {items.map(({ tenant, label, ownEnabledTenant }) => {
              const collection = resolveCollectionDisplay(tenant)
              const isMenuOpen = openMenuTenantId === tenant.tenantId
              return (
                <tr
                  key={tenant.tenantId}
                  className={`transition-colors hover:bg-[#FCFBF8] ${tenant.enabled ? '' : 'opacity-60'}`}
                >
                  <th
                    scope="row"
                    className="min-w-28 max-w-48 break-words px-4 py-3.5 text-center font-medium text-[#18181B]"
                  >
                    {label}
                  </th>
                  <td className={`${cellClass} whitespace-nowrap`}>
                    <span
                      className={`inline-flex items-center justify-center gap-1.5 text-xs ${
                        tenant.enabled ? 'text-[#18181B]' : 'text-[#8C857B]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`size-1.5 rounded-full ${tenant.enabled ? 'bg-emerald-500' : 'bg-stone-300'}`}
                      />
                      {tenant.enabled ? '启用中' : '已停用'}
                    </span>
                  </td>
                  <td className={`${cellClass} whitespace-nowrap tabular-nums text-[#57534E]`}>
                    {formatCount(tenant.boundCityCount)} 个
                  </td>
                  <td className={`${cellClass} whitespace-nowrap`}>
                    <div
                      className={`inline-flex items-center justify-center gap-1.5 text-xs ${collection.textClass}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`size-1.5 rounded-full ${collection.dot}`}
                      />
                      {collection.label}
                    </div>
                    <div className="mt-0.5 text-xs tabular-nums text-[#8C857B]">
                      最近成功：{formatTime(tenant.collectionStatus.lastSuccessAt)}
                    </div>
                  </td>
                  <TenantQuotaCell label={label} usage={tenant.quotaUsage} />
                  <TenantRawTokenCell usage={tenant.quotaUsage} />
                  <td className={`${cellClass} whitespace-nowrap`}>
                    <div className="inline-flex items-center justify-center gap-1">
                      {canTriggerCollection ? (
                        <button
                          type="button"
                          disabled={busy}
                          title="立即补采"
                          onClick={() => onTriggerCollection(tenant.tenantId)}
                          className={ghostActionClass}
                        >
                          补采
                        </button>
                      ) : (
                        <span className="text-xs text-[#8C857B]">仅查看</span>
                      )}
                      {isSuperadmin && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            title="管理老板"
                            onClick={(event) =>
                              onManageBosses(tenant.tenantId, label, event.currentTarget)
                            }
                            className={ghostActionClass}
                          >
                            老板
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            title="调整月度观澜算力"
                            onClick={(event) =>
                              onEditQuota(
                                tenant.tenantId,
                                label,
                                tenant.quotaUsage?.monthlyQuota ?? null,
                                tenant.quotaUsage?.usedMonth ?? 0,
                                event.currentTarget,
                                tenant.quotaUsage?.monthlyQuotaPoints ?? null,
                                tenant.quotaUsage?.usedMonthPoints ?? 0,
                                tenant.quotaUsage?.planTier ?? null
                              )
                            }
                            className={ghostActionClass}
                          >
                            算力
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`更多操作 · ${label}`}
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            onClick={(event) =>
                              onOpenMenu(event.currentTarget, tenant, label, ownEnabledTenant)
                            }
                            className={`rounded-md p-1 text-[#78716C] transition hover:bg-[#F3EFE8] hover:text-[#18181B] disabled:cursor-not-allowed disabled:opacity-45 ${
                              isMenuOpen ? 'bg-[#F3EFE8] text-[#18181B]' : ''
                            }`}
                          >
                            <MoreHorizontal aria-hidden="true" className="size-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#8C857B]">
                  {totalCount === 0 ? '暂无客户' : '暂无匹配客户'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
