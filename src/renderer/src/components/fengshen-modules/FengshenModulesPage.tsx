import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { callFengshenRpc } from './fengshen-rpc-client'
import { startNewManagedAdvisorChat } from './managed-chat-store'
import { ModuleDetailCreatePage } from './ModuleDetailCreatePage'
import {
  ModuleDirectoryView,
  type ModuleDirectoryTab,
  type ModuleTypeFilter
} from './ModuleDirectoryView'
import { ModulePromotionReviewPage } from './ModulePromotionReviewPage'
import { formatReportCellValue, reportChineseTitle, resolveChineseColumnLabel } from './ModuleReportCharts'
import { ModuleReportPage } from './ModuleReportPage'
import {
  buildBossPromoteConfirmPayload,
  getModuleReportFilterKeys,
  readStoredManagedUserSummary,
  sanitizeModuleRunParams,
  sanitizeUiErrorMessage,
  type UiBossPromoteConfirmPayload,
  type UiBossPromotionPreview,
  type UiEmployeePrivateShell,
  type UiModuleFilterOptions,
  type UiModuleItem,
  type UiModuleTier,
  type UiSuperadminGlobalItem,
  type UiZeroTokenRunResult
} from './types'

type ModuleSubRoute =
  | { view: 'directory' }
  | { view: 'report'; module: UiModuleItem }
  | { view: 'detail'; module: UiModuleItem }
  | { view: 'create' }
  | { view: 'edit'; module: UiModuleItem }
  | { view: 'review'; item: UiEmployeePrivateShell }

type ModulesListRpcResult = {
  official?: UiModuleItem[]
  company?: UiModuleItem[]
  private?: UiModuleItem[]
  companyEmployeePrivate?: UiEmployeePrivateShell[]
}

export type FengshenModulesPageProps = {
  onBossPreviewPromote?: (args: {
    targetUserId: number
    moduleId: string
  }) => Promise<UiBossPromotionPreview>
  onBossPromote?: (payload: UiBossPromoteConfirmPayload) => Promise<UiModuleItem>
}

function buildModulePrompt(
  mod: UiModuleItem,
  result?: UiZeroTokenRunResult | null,
  activeParams?: Record<string, unknown>
): string {
  const scopeText =
    mod.scope === 'official' ? '观澜官方精选' : mod.scope === 'company' ? '本公司共享' : '我的私有'
  const header = `【已带入模板 · ${scopeText}】${mod.title}`
  const context: string[] = []
  const summary = result?.datasets?.summary?.rows[0]
  const keys = getModuleReportFilterKeys(mod)
  if (activeParams && Object.values(keys).some(Boolean)) {
    const start = keys.start ? activeParams[keys.start] : null
    const end = keys.end ? activeParams[keys.end] : null
    const city = keys.city ? activeParams[keys.city] : null
    const business = keys.business ? activeParams[keys.business] : null
    const period = start || end ? `${start || '默认起始日期'} 至 ${end || '默认截止日期'}` : '默认区间'
    const businessLabel = business === 'zs' || business === 'ub' ? formatReportCellValue('business', business) : '全部业务线'
    context.push(`筛选条件：${period}；城市：${city && city !== 'all' ? city : '全部城市'}；业务线：${businessLabel}`)
  }
  if (result) {
    if (summary) {
      const labels = { ...mod.columnLabels, ...result.columnLabels }
      const cardLabels = new Map<string, string>()
      for (const section of mod.reportLayout?.sections ?? []) {
        if (section.type === 'kpi' && section.dataset === 'summary') {
          for (const card of section.cards) cardLabels.set(card.field, card.title)
        }
      }
      const metrics = Object.entries(summary)
        .filter(([key, value]) => key !== 'date_range_text' && (value == null || typeof value !== 'object'))
        .map(([key, value]) => `${reportChineseTitle(cardLabels.get(key), resolveChineseColumnLabel(key, labels))}：${formatReportCellValue(key, value)}`)
      if (summary.date_range_text) context.push(`实际统计区间：${formatReportCellValue('date_range_text', summary.date_range_text)}`)
      if (metrics.length) context.push(`关键指标摘要：${metrics.join('；')}`)
    }
    return [header, ...context, `请基于本次查询到的 ${result.rowCount} 条站点/商圈数据，帮我拆解关键波动原因、异常站队与可执行改进建议。`].join('\n')
  }
  if (context.length) return [header, ...context, '请按当前筛选条件分析我所辖商圈与站点数据。'].join('\n')
  const detail = mod.skillMd?.trim() || mod.description?.trim() || ''
  return detail
    ? `${header}\n请按以下模板思路分析我所辖商圈与站点数据：\n${detail}`
    : `${header}\n请结合我所辖商圈与站点数据展开分析。`
}

/**
 * Multi-page Module Hub for VITE_ORCA_MANAGED=1:
 *   M1 directory -> M2 full-screen report / M3 detail & create / M4 formal review & promote.
 */
export default function FengshenModulesPage({
  onBossPreviewPromote,
  onBossPromote
}: FengshenModulesPageProps = {}): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const isSuperAdmin = Boolean(user.is_superadmin)

  const [tab, setTab] = useState<ModuleDirectoryTab>('official')
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<ModuleTypeFilter>('all')
  const [route, setRoute] = useState<ModuleSubRoute>({ view: 'directory' })

  const [officialModules, setOfficialModules] = useState<UiModuleItem[]>([])
  const [companyModules, setCompanyModules] = useState<UiModuleItem[]>([])
  const [privateModules, setPrivateModules] = useState<UiModuleItem[]>([])
  const [employeePrivate, setEmployeePrivate] = useState<UiEmployeePrivateShell[]>([])
  const [globalRanking] = useState<UiSuperadminGlobalItem[]>([])

  const [loadingList, setLoadingList] = useState(true)
  const [runningReport, setRunningReport] = useState(false)
  const [reportResult, setReportResult] = useState<UiZeroTokenRunResult | null>(null)
  const [reportError, setReportError] = useState<string | null>(null)
  const [reportParams, setReportParams] = useState<Record<string, unknown>>({})
  const [filterOptions, setFilterOptions] = useState<UiModuleFilterOptions | null>(null)
  const [loadingFilterOptions, setLoadingFilterOptions] = useState(false)
  const filterOptionsCache = useRef<Promise<UiModuleFilterOptions> | null>(null)
  const reportRequest = useRef(0)

  const [savingTemplate, setSavingTemplate] = useState(false)
  const [sharingTemplate, setSharingTemplate] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [loadingPreview, setLoadingPreview] = useState(false)
  const [pendingBossPreview, setPendingBossPreview] = useState<UiBossPromotionPreview | null>(null)
  const [promoting, setPromoting] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadModules = useCallback(async (): Promise<void> => {
    setLoadingList(true)
    try {
      const data = await callFengshenRpc<ModulesListRpcResult>('fengshen.modules.list', {}, 15_000)
      setOfficialModules(Array.isArray(data?.official) ? data.official : [])
      setCompanyModules(Array.isArray(data?.company) ? data.company : [])
      setPrivateModules(Array.isArray(data?.private) ? data.private : [])
      setEmployeePrivate(
        Array.isArray(data?.companyEmployeePrivate) ? data.companyEmployeePrivate : []
      )
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '加载模板列表失败，请稍后重试。'))
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    void loadModules()
  }, [loadModules])

  const loadReportFilterOptions = async (): Promise<void> => {
    if (filterOptionsCache.current) return
    setLoadingFilterOptions(true)
    try {
      filterOptionsCache.current = callFengshenRpc<UiModuleFilterOptions>('fengshen.modules.filterOptions', {}, 15_000)
      const options = await filterOptionsCache.current
      if (options?.ok) setFilterOptions(options)
      else filterOptionsCache.current = null
    } catch {
      filterOptionsCache.current = null
    } finally {
      setLoadingFilterOptions(false)
    }
  }

  const runReportModule = useCallback(
    async (mod: UiModuleItem, nextParams?: Record<string, unknown>): Promise<void> => {
      const params = sanitizeModuleRunParams(mod, nextParams ?? mod.defaultParams ?? {})
      const request = ++reportRequest.current
      setReportParams(params)
      setReportError(null)
      setRunningReport(true)
      try {
        const result = await callFengshenRpc<UiZeroTokenRunResult>(
          'fengshen.modules.runZeroToken',
          { scope: mod.scope, moduleId: mod.id, params },
          30_000
        )
        if (request !== reportRequest.current) return
        setReportResult(result)
        void loadModules()
      } catch (err) {
        if (request === reportRequest.current) {
          setReportError(sanitizeUiErrorMessage(err, '报表查询遇到临时波动，请稍后重试。'))
        }
      } finally {
        if (request === reportRequest.current) setRunningReport(false)
      }
    },
    [loadModules]
  )

  const handleSavePrivate = async (payload: {
    id?: string
    title: string
    description: string
    tier: UiModuleTier
    skillMd: string
  }): Promise<void> => {
    setSavingTemplate(true)
    setDetailError(null)
    try {
      const saved = await callFengshenRpc<UiModuleItem>(
        'fengshen.modules.savePrivate',
        payload,
        15_000
      )
      setNotice(`已保存至「我的私有」：${saved.title}`)
      setTab('private')
      setRoute({ view: 'directory' })
      void loadModules()
    } catch (err) {
      setDetailError(sanitizeUiErrorMessage(err, '保存私有模板失败，请检查内容后重试。'))
    } finally {
      setSavingTemplate(false)
    }
  }

  const handleSharePrivate = async (mod: UiModuleItem): Promise<void> => {
    setSharingTemplate(true)
    setDetailError(null)
    try {
      const shared = await callFengshenRpc<UiModuleItem>(
        'fengshen.modules.shareToCompany',
        { moduleId: mod.id },
        15_000
      )
      setNotice(`已自动脱敏并分享至「本公司共享」：${shared.title}`)
      setTab('company')
      setRoute({ view: 'directory' })
      void loadModules()
    } catch (err) {
      setDetailError(sanitizeUiErrorMessage(err, '模板分享失败，请确认不含敏感信息后重试。'))
    } finally {
      setSharingTemplate(false)
    }
  }

  const handleOpenBossReview = async (item: UiEmployeePrivateShell): Promise<void> => {
    if (!item.ownerUserId) {
      setNotice('无法确认模板创建人，暂时无法预览。')
      return
    }
    setRoute({ view: 'review', item })
    setPendingBossPreview(null)
    setReviewError(null)
    setLoadingPreview(true)
    try {
      const previewFn =
        onBossPreviewPromote ??
        ((args: { targetUserId: number; moduleId: string }) =>
          callFengshenRpc<UiBossPromotionPreview>('fengshen.modules.bossPreviewPromote', args))
      setPendingBossPreview(await previewFn({ targetUserId: item.ownerUserId, moduleId: item.id }))
    } catch (err) {
      setReviewError(sanitizeUiErrorMessage(err, '获取脱敏预览失败，请稍后重试。'))
    } finally {
      setLoadingPreview(false)
    }
  }

  const handleConfirmBossPromote = async (): Promise<void> => {
    if (!pendingBossPreview) {
      return
    }
    setPromoting(true)
    setReviewError(null)
    try {
      const payload = buildBossPromoteConfirmPayload(pendingBossPreview)
      const promoteFn =
        onBossPromote ??
        ((p: UiBossPromoteConfirmPayload) =>
          callFengshenRpc<UiModuleItem>('fengshen.modules.bossPromote', p))
      const promoted = await promoteFn(payload)
      setPendingBossPreview(null)
      setNotice(`已核验预览摘要并提拔至「本公司共享」：${promoted.title}`)
      setTab('company')
      setRoute({ view: 'directory' })
      void loadModules()
    } catch (err) {
      setReviewError(
        sanitizeUiErrorMessage(err, '模板内容在预览后可能发生变化，请重新预览后再确认。')
      )
    } finally {
      setPromoting(false)
    }
  }

  const bringToChat = (
    mod: UiModuleItem,
    result?: UiZeroTokenRunResult | null,
    params?: Record<string, unknown>
  ): void => {
    void startNewManagedAdvisorChat({ title: mod.title, prompt: buildModulePrompt(mod, result, params) })
  }

  if (route.view === 'report') {
    return (
      <ModuleReportPage
        module={route.module}
        title={route.module.title}
        result={reportResult}
        loading={runningReport}
        error={reportError}
        filterOptions={filterOptions}
        loadingFilterOptions={loadingFilterOptions}
        activeParams={reportParams}
        onApplyParams={(params) => {
          const changed = Object.keys(params).length !== Object.keys(reportParams).length
            || Object.entries(params).some(([key, value]) => !Object.is(value, reportParams[key]))
          if (changed) setReportResult(null)
          void runReportModule(route.module, params)
        }}
        onBack={() => {
          reportRequest.current += 1
          setRoute({ view: 'directory' })
        }}
        onRerun={() => void runReportModule(route.module, reportParams)}
        onBringToChat={() => bringToChat(route.module, reportResult, reportParams)}
      />
    )
  }

  if (route.view === 'detail' || route.view === 'create' || route.view === 'edit') {
    return (
      <ModuleDetailCreatePage
        mode={route.view}
        module={route.view === 'create' ? null : route.module}
        saving={savingTemplate}
        sharing={sharingTemplate}
        error={detailError}
        onBack={() => {
          setDetailError(null)
          setRoute({ view: 'directory' })
        }}
        onSavePrivate={handleSavePrivate}
        onShareToCompany={handleSharePrivate}
        onBringToChat={(mod) => bringToChat(mod)}
        onStartEdit={
          route.view === 'detail' && route.module.scope === 'private'
            ? () => setRoute({ view: 'edit', module: route.module })
            : undefined
        }
      />
    )
  }

  if (route.view === 'review') {
    return (
      <ModulePromotionReviewPage
        item={route.item}
        preview={pendingBossPreview}
        loading={loadingPreview}
        promoting={promoting}
        error={reviewError}
        onBack={() => {
          setPendingBossPreview(null)
          setReviewError(null)
          setRoute({ view: 'directory' })
        }}
        onConfirmPromote={handleConfirmBossPromote}
      />
    )
  }

  const tabs: { id: ModuleDirectoryTab; label: string; count: number; visible: boolean }[] = [
    { id: 'official', label: '官方精选', count: officialModules.length, visible: true },
    { id: 'company', label: '本公司共享', count: companyModules.length, visible: true },
    { id: 'private', label: '我的私有', count: privateModules.length, visible: true },
    { id: 'boss_inspect', label: '全员巡检', count: employeePrivate.length, visible: isBoss },
    {
      id: 'superadmin_global',
      label: '全网总管反哺',
      count: globalRanking.length,
      visible: isSuperAdmin
    }
  ]

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[#FFFFFF] px-4 py-5 text-[#0D0D0D] sm:px-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-[20px] font-semibold tracking-tight text-[#0D0D0D]">模板广场</h1>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label="刷新模板列表"
              title="刷新"
              className="flex size-9 items-center justify-center rounded-full border border-black/[0.08] bg-white text-[#555555] transition-colors hover:bg-black/[0.04] hover:text-[#0D0D0D] disabled:opacity-50"
              disabled={loadingList}
              onClick={() => void loadModules()}
            >
              <RefreshCw className={cn('size-4', loadingList && 'animate-spin')} />
            </button>
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0D0D0D] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626]"
              onClick={() => {
                setDetailError(null)
                setRoute({ view: 'create' })
              }}
            >
              <Plus className="size-3.5" aria-hidden />
              <span>新建模板</span>
            </button>
          </div>
        </header>

        <ModuleDirectoryView
          tab={tab}
          tabs={tabs}
          search={search}
          typeFilter={typeFilter}
          loadingList={loadingList}
          isBoss={isBoss}
          isSuperAdmin={isSuperAdmin}
          officialModules={officialModules}
          companyModules={companyModules}
          privateModules={privateModules}
          employeePrivate={employeePrivate}
          globalRanking={globalRanking}
          onTabChange={setTab}
          onSearchChange={setSearch}
          onTypeFilterChange={setTypeFilter}
          onViewDetail={(mod) => {
            setDetailError(null)
            setRoute({ view: 'detail', module: mod })
          }}
          onRunReport={(mod) => {
            setRoute({ view: 'report', module: mod })
            setReportResult(null)
            void loadReportFilterOptions()
            void runReportModule(mod)
          }}
          onOpenBossReview={(item) => void handleOpenBossReview(item)}
        >
          {notice ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.08] bg-[#F5F5F5] px-3 py-2 text-xs">
              <span role="status">{notice}</span>
              <button
                type="button"
                className="shrink-0 text-[11px] font-medium text-[#666666] hover:text-[#0D0D0D]"
                onClick={() => setNotice(null)}
              >
                关闭
              </button>
            </div>
          ) : null}
        </ModuleDirectoryView>
      </div>
    </div>
  )
}
