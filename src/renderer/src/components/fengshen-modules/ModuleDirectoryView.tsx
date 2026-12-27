import React from 'react'
import { ArrowRight, ArrowUpRight, Eye, Search, Sparkles, Zap } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { UiEmployeePrivateShell, UiModuleItem, UiSuperadminGlobalItem } from './types'

export type ModuleDirectoryTab =
  | 'official'
  | 'company'
  | 'private'
  | 'boss_inspect'
  | 'superadmin_global'

export type ModuleTypeFilter = 'all' | 'zero_token' | 'skill'

type ModuleDirectoryContentProps = {
  tab: ModuleDirectoryTab
  search: string
  typeFilter: ModuleTypeFilter
  loadingList: boolean
  isBoss: boolean
  isSuperAdmin: boolean
  officialModules: UiModuleItem[]
  companyModules: UiModuleItem[]
  privateModules: UiModuleItem[]
  employeePrivate: UiEmployeePrivateShell[]
  globalRanking: UiSuperadminGlobalItem[]
  onViewDetail: (mod: UiModuleItem) => void
  onRunReport: (mod: UiModuleItem) => void
  onOpenBossReview: (item: UiEmployeePrivateShell) => void
}

export type ModuleDirectoryViewProps = ModuleDirectoryContentProps & {
  tabs: { id: ModuleDirectoryTab; label: string; count: number; visible: boolean }[]
  onTabChange: (tab: ModuleDirectoryTab) => void
  onSearchChange: (search: string) => void
  onTypeFilterChange: (typeFilter: ModuleTypeFilter) => void
  children?: React.ReactNode
}

const CHINESE_CHARACTER = /[\u4e00-\u9fff]/
const emptyStateClass =
  'rounded-2xl border border-dashed border-[#ECECEC] px-4 py-10 text-center text-xs text-[#666666]'
const inspectCardClass =
  'flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ECECEC] bg-white px-4 py-3 text-xs'

export function resolveTemplateSourceLabel(mod: UiModuleItem): string {
  if (mod.scope === 'official') {
    return '观澜官方精选'
  }
  const authorLabel = typeof mod.authorLabel === 'string' ? mod.authorLabel.trim() : ''
  if (CHINESE_CHARACTER.test(authorLabel)) {
    return authorLabel
  }
  return mod.scope === 'company' ? '本公司共享' : '我的私有'
}

export function ModuleDirectoryView({
  tabs,
  onTabChange,
  onSearchChange,
  onTypeFilterChange,
  children,
  ...content
}: ModuleDirectoryViewProps): React.JSX.Element {
  const { tab, search, typeFilter } = content
  const showFilters = tab === 'official' || tab === 'company' || tab === 'private'

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-black/[0.07]">
        <nav aria-label="模板广场栏目" className="flex flex-wrap items-center gap-x-4">
          {tabs
            .filter((t) => t.visible)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={tab === t.id}
                onClick={() => onTabChange(t.id)}
                className={cn(
                  '-mb-px inline-flex items-center gap-1.5 px-0.5 pt-2 pb-2.5 text-xs whitespace-nowrap transition-colors',
                  tab === t.id
                    ? 'border-b-2 border-[#0D0D0D] font-medium text-[#0D0D0D]'
                    : 'border-b-2 border-transparent text-[#666666] hover:text-[#0D0D0D]'
                )}
              >
                <span>{t.label}</span>
                <span className="text-[12px] text-[#8E8E8E]">{t.count}</span>
              </button>
            ))}
        </nav>

        {showFilters ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 pb-1.5">
            <div className="relative w-48 max-w-full">
              <Search
                className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-3.5 text-[#8E8E8E]"
                aria-hidden
              />
              <input
                type="search"
                aria-label="搜索模板名称或说明"
                value={search}
                onChange={(event) => onSearchChange(event.currentTarget.value)}
                placeholder="搜索模板名称或说明…"
                className="h-8 w-full rounded-full border border-transparent bg-[#F5F5F5] pr-3 pl-8 text-xs outline-none placeholder:text-[#8E8E8E] focus:border-black/[0.15] focus:bg-white"
              />
            </div>
            <div
              role="group"
              aria-label="筛选模板类型"
              className="inline-flex items-center rounded-lg bg-[#F5F5F5] p-0.5"
            >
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
                  aria-pressed={typeFilter === id}
                  onClick={() => onTypeFilterChange(id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] whitespace-nowrap transition-colors',
                    typeFilter === id
                      ? 'bg-white font-medium text-[#0D0D0D] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#666666] hover:text-[#0D0D0D]'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {children}
      <ModuleDirectoryContent {...content} />
    </>
  )
}

function ModuleDirectoryContent({
  tab,
  search,
  typeFilter,
  loadingList,
  isBoss,
  isSuperAdmin,
  officialModules,
  companyModules,
  privateModules,
  employeePrivate,
  globalRanking,
  onViewDetail,
  onRunReport,
  onOpenBossReview
}: ModuleDirectoryContentProps): React.JSX.Element {
  if (tab === 'boss_inspect' && isBoss) {
    return (
      <section className="space-y-3">
        <p className="text-xs text-[#666666]">
          仅展示本公司成员创建的模板名称与使用次数，个人对话与文件保持私密。
        </p>
        {employeePrivate.length === 0 ? (
          <div className={emptyStateClass}>暂未发现成员创建的私有模板。</div>
        ) : (
          <div className="space-y-2">
            {employeePrivate.map((item) => {
              const creator = item.creatorUsername?.trim() ?? ''
              return (
                <div key={`${item.ownerUserId ?? 'u'}-${item.id}`} className={inspectCardClass}>
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold text-[#0D0D0D]">{item.title}</p>
                    <p className="text-[#666666]">
                      创建人：{CHINESE_CHARACTER.test(creator) ? creator : '本公司成员'} · 自用{' '}
                      {item.runCount} 次
                    </p>
                  </div>
                  <button
                    type="button"
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[#C2410C]/20 px-3 font-medium text-[#C2410C] transition-colors hover:bg-[#FFF5EF]"
                    onClick={() => onOpenBossReview(item)}
                  >
                    <ArrowUpRight className="size-3" aria-hidden />
                    审阅提拔
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>
    )
  }

  if (tab === 'superadmin_global' && isSuperAdmin) {
    return (
      <section className="space-y-3">
        <p className="text-xs text-[#666666]">
          平台总管可查看各企业的热门模板，隐去来源企业与站点信息后，统一署名「观澜官方精选」发布。
        </p>
        {globalRanking.length === 0 ? (
          <div className={emptyStateClass}>暂无各企业的模板使用记录。</div>
        ) : (
          <div className="space-y-2">
            {globalRanking.map((item) => (
              <div key={`${item.sourceTenantSlug}-${item.id}`} className={inspectCardClass}>
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-[#0D0D0D]">{item.title}</p>
                  <p className="text-[#666666]">使用 {item.runCount} 次</p>
                </div>
                <button
                  type="button"
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-black/[0.08] px-3 font-medium text-[#555555] transition-colors hover:bg-black/[0.04]"
                >
                  <Eye className="size-3" aria-hidden />
                  审阅发布
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    )
  }

  const baseList =
    tab === 'official'
      ? officialModules
      : tab === 'company'
        ? companyModules
        : tab === 'private'
          ? privateModules
          : []

  const q = search.trim().toLowerCase()
  const filteredList = baseList.filter(
    (mod) =>
      (typeFilter === 'all' || mod.tier === typeFilter) &&
      (!q ||
        mod.title.toLowerCase().includes(q) ||
        (mod.description ?? '').toLowerCase().includes(q))
  )

  if (loadingList && baseList.length === 0) {
    return (
      <div role="status" className={emptyStateClass}>
        正在加载模板列表…
      </div>
    )
  }

  if (filteredList.length === 0) {
    return (
      <div className={emptyStateClass}>
        {baseList.length === 0
          ? '当前栏目暂无模板，可点击右上角「+ 新建模板」添加常用分析思路。'
          : '未找到匹配的模板，请调整搜索词或筛选类型。'}
      </div>
    )
  }

  return (
    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
      {filteredList.map((mod) => {
        const isReport = mod.tier === 'zero_token'
        const TypeIcon = isReport ? Zap : Sparkles
        return (
          <article
            key={mod.id}
            className="group relative flex flex-col justify-between gap-4 rounded-2xl border border-[#ECECEC] bg-white p-5 transition-all duration-150 hover:-translate-y-0.5 hover:border-black/[0.16] hover:shadow-[0_8px_24px_rgba(0,0,0,0.05)] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
          >
            <div className="space-y-1.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1 text-[11px] font-medium',
                    isReport ? 'text-[#C2410C]' : 'text-[#52525B]'
                  )}
                >
                  <TypeIcon className="size-3.5 shrink-0" strokeWidth={1.9} aria-hidden />
                  <span>{isReport ? '即时报表' : '分析模板'}</span>
                </span>
                <span className="truncate text-[11px] font-normal text-[#8E8E8E]">
                  {resolveTemplateSourceLabel(mod)}
                </span>
              </div>
              <h2 className="text-[15px] font-semibold leading-snug tracking-tight text-[#0D0D0D]">
                <button
                  type="button"
                  className="cursor-pointer text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[#0D0D0D]"
                  onClick={() => (isReport ? onRunReport(mod) : onViewDetail(mod))}
                >
                  {mod.title}
                </button>
              </h2>
              {mod.description ? (
                <p className="line-clamp-2 text-xs leading-5 text-[#666666]">{mod.description}</p>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-black/[0.05] pt-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#8E8E8E]">
                <span>{isReport ? '即点即查数据' : '带入参谋分析'}</span>
                {tab === 'private' && isReport ? (
                  <button
                    type="button"
                    aria-label={`${mod.title}详情`}
                    className="relative z-10 cursor-pointer text-[11px] text-[#8E8E8E] hover:text-[#0D0D0D]"
                    onClick={() => onViewDetail(mod)}
                  >
                    详情
                  </button>
                ) : null}
              </div>
              <span
                aria-hidden
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#555555] transition-colors group-hover:text-[#C2410C]"
              >
                打开
                <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </article>
        )
      })}
    </div>
  )
}
