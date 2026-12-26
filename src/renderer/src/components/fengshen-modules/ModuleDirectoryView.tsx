import React from 'react'
import { ArrowRight, ArrowUpRight, Eye, Search, Sparkles, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type {
  UiEmployeePrivateShell,
  UiModuleItem,
  UiSuperadminGlobalItem
} from './types'

export type ModuleDirectoryTab =
  | 'official'
  | 'company'
  | 'private'
  | 'boss_inspect'
  | 'superadmin_global'

export type ModuleTypeFilter = 'all' | 'zero_token' | 'skill'

export type ModuleDirectoryViewProps = {
  tab: ModuleDirectoryTab
  search: string
  typeFilter: ModuleTypeFilter
  loadingList: boolean
  isBoss: boolean
  isSuperAdmin: boolean
  baseList: UiModuleItem[]
  filteredList: UiModuleItem[]
  employeePrivate: UiEmployeePrivateShell[]
  globalRanking: UiSuperadminGlobalItem[]
  onSearchChange: (val: string) => void
  onTypeFilterChange: (val: ModuleTypeFilter) => void
  onViewDetail: (mod: UiModuleItem) => void
  onRunReport: (mod: UiModuleItem) => void
  onOpenBossReview: (item: UiEmployeePrivateShell) => void
}

/**
 * M1 directory wall content: search/filter bar, clean module cards, and role-gated inspect lists.
 */
export function ModuleDirectoryView({
  tab,
  search,
  typeFilter,
  loadingList,
  isBoss,
  isSuperAdmin,
  baseList,
  filteredList,
  employeePrivate,
  globalRanking,
  onSearchChange,
  onTypeFilterChange,
  onViewDetail,
  onRunReport,
  onOpenBossReview
}: ModuleDirectoryViewProps): React.JSX.Element {
  if (tab === 'boss_inspect' && isBoss) {
    return (
      <section className="space-y-3">
        <p className="text-xs text-muted-foreground">
          仅展示本公司成员沉淀的模块名称与使用次数，个人对话与文件保持私密。
        </p>
        {employeePrivate.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-muted-foreground">
            暂未发现成员创建的私有模块。
          </div>
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border bg-card">
            {employeePrivate.map((item) => (
              <div
                key={`${item.ownerUserId ?? 'u'}-${item.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-foreground">{item.title}</p>
                  <p className="text-muted-foreground">
                    创建人：{item.creatorUsername || `成员#${item.ownerUserId}`} · 自用{' '}
                    {item.runCount} 次
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 gap-1 bg-[#ea580c] text-xs text-white hover:bg-[#c2410c]"
                  onClick={() => onOpenBossReview(item)}
                >
                  <ArrowUpRight className="size-3" />
                  <span>审阅提拔</span>
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    )
  }

  if (tab === 'superadmin_global' && isSuperAdmin) {
    return (
      <section className="space-y-3">
        <p className="text-xs text-muted-foreground">
          平台最高总管专属：跨企业模块热度巡检，脱敏抹除来源企业与站点信息后，统一署名「观澜官方精选」发布。
        </p>
        {globalRanking.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-muted-foreground">
            暂无跨租户上报热度记录。
          </div>
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border bg-card">
            {globalRanking.map((item) => (
              <div
                key={`${item.sourceTenantSlug}-${item.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-foreground">{item.title}</p>
                  <p className="text-muted-foreground">热度 {item.runCount} 次</p>
                </div>
                <Button type="button" size="sm" className="h-7 gap-1 text-xs">
                  <Eye className="size-3" />
                  <span>二次脱敏晋升</span>
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    )
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索模块名称或说明…"
            className="h-8 pl-8 text-xs"
          />
        </div>

        <div className="flex items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['zero_token', '即时报表'],
              ['skill', '分析模板']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onTypeFilterChange(id)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors',
                typeFilter === id
                  ? 'border-[#18181b] bg-[#18181b] text-[#faf8f5] dark:border-[#ea580c] dark:bg-[#ea580c] dark:text-white'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {loadingList && baseList.length === 0 ? (
          <div className="col-span-full rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-muted-foreground">
            正在加载模块列表…
          </div>
        ) : filteredList.length === 0 ? (
          <div className="col-span-full rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-muted-foreground">
            {baseList.length === 0
              ? '当前栏目暂无模块，可点击右上角「沉淀私有模板」添加常用分析思路。'
              : '未找到匹配的模块，请调整搜索词或筛选类型。'}
          </div>
        ) : (
          filteredList.map((mod) => (
            <article
              key={mod.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-shadow hover:shadow-xs"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 font-semibold',
                      mod.tier === 'zero_token'
                        ? 'text-[#c2410c] dark:text-[#fb923c]'
                        : 'text-foreground'
                    )}
                  >
                    {mod.tier === 'zero_token' ? (
                      <>
                        <Zap className="size-3" />
                        <span>即时报表</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="size-3" />
                        <span>分析模板</span>
                      </>
                    )}
                  </span>
                  <span>已用 {mod.runCount} 次</span>
                </div>
                <h2 className="text-sm font-bold leading-snug text-foreground">{mod.title}</h2>
                {mod.description ? (
                  <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                    {mod.description}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                <span className="truncate text-[11px] text-muted-foreground">
                  {mod.authorLabel || mod.creatorUsername || '本公司'}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {tab === 'private' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => onViewDetail(mod)}
                    >
                      详情
                    </Button>
                  ) : null}
                  {mod.tier === 'zero_token' ? (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 gap-1 bg-[#18181b] px-2.5 text-xs text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
                      onClick={() => onRunReport(mod)}
                    >
                      <span>查看报表</span>
                      <ArrowRight className="size-3" />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 gap-1 bg-[#ea580c] px-2.5 text-xs text-white hover:bg-[#c2410c]"
                      onClick={() => onViewDetail(mod)}
                    >
                      <span>带入问询</span>
                      <ArrowRight className="size-3" />
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ))
        )}
      </div>
    </>
  )
}
