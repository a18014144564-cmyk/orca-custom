import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { callFengshenRpc } from './fengshen-rpc-client'
import { GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { startNewManagedAdvisorChat } from './managed-chat-store'
import { ModuleDetailCreatePage } from './ModuleDetailCreatePage'
import {
  ModuleDirectoryView,
  type ModuleDirectoryTab,
  type ModuleTypeFilter
} from './ModuleDirectoryView'
import { ModulePromotionReviewPage } from './ModulePromotionReviewPage'
import { ModuleReportPage } from './ModuleReportPage'
import {
  buildBossPromoteConfirmPayload,
  readStoredManagedUserSummary,
  sanitizeUiErrorMessage,
  type UiBossPromoteConfirmPayload,
  type UiBossPromotionPreview,
  type UiEmployeePrivateShell,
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

function buildModulePrompt(mod: UiModuleItem, result?: UiZeroTokenRunResult | null): string {
  const scopeText =
    mod.scope === 'official' ? '观澜官方精选' : mod.scope === 'company' ? '本公司共享' : '我的私有'
  const header = `【已带入模块 · ${scopeText}】${mod.title}`
  if (result) {
    return `${header}\n请基于本次查询到的 ${result.rowCount} 条站点/商圈数据，帮我拆解关键波动原因、异常站队与可执行改进建议。`
  }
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
  const branding = useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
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
      setNotice(sanitizeUiErrorMessage(err, '加载模块列表失败，请稍后重试。'))
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    void loadModules()
  }, [loadModules])

  const runReportModule = useCallback(
    async (mod: UiModuleItem): Promise<void> => {
      setRoute({ view: 'report', module: mod })
      setReportError(null)
      setRunningReport(true)
      try {
        const result = await callFengshenRpc<UiZeroTokenRunResult>(
          'fengshen.modules.runZeroToken',
          { scope: mod.scope, moduleId: mod.id, params: {} },
          30_000
        )
        setReportResult(result)
        void loadModules()
      } catch (err) {
        setReportError(sanitizeUiErrorMessage(err, '报表查询遇到临时波动，请稍后重试。'))
      } finally {
        setRunningReport(false)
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
      const saved = await callFengshenRpc<UiModuleItem>('fengshen.modules.savePrivate', payload, 15_000)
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
      setDetailError(sanitizeUiErrorMessage(err, '模块分享失败，请确认不含敏感信息后重试。'))
    } finally {
      setSharingTemplate(false)
    }
  }

  const handleOpenBossReview = async (item: UiEmployeePrivateShell): Promise<void> => {
    if (!item.ownerUserId) {
      setNotice('缺少目标员工标识，无法预览。')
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
      setReviewError(sanitizeUiErrorMessage(err, '模块内容在预览后可能发生变化，请重新预览后再确认。'))
    } finally {
      setPromoting(false)
    }
  }

  const bringToChat = (mod: UiModuleItem, result?: UiZeroTokenRunResult | null): void => {
    void startNewManagedAdvisorChat({ title: mod.title, prompt: buildModulePrompt(mod, result) })
  }

  if (route.view === 'report') {
    return (
      <ModuleReportPage
        module={route.module}
        title={route.module.title}
        result={reportResult}
        loading={runningReport}
        error={reportError}
        onBack={() => setRoute({ view: 'directory' })}
        onRerun={() => void runReportModule(route.module)}
        onBringToChat={() => bringToChat(route.module, reportResult)}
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

  const tabs: { id: ModuleDirectoryTab; label: string; count?: number; visible: boolean }[] = [
    { id: 'official', label: '官方精选', count: officialModules.length, visible: true },
    { id: 'company', label: '本公司共享', count: companyModules.length, visible: true },
    { id: 'private', label: '我的私有', count: privateModules.length, visible: true },
    { id: 'boss_inspect', label: '全员私有巡检', count: employeePrivate.length, visible: isBoss },
    { id: 'superadmin_global', label: '全网总管反哺', count: globalRanking.length, visible: isSuperAdmin }
  ]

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
      (!q || mod.title.toLowerCase().includes(q) || (mod.description ?? '').toLowerCase().includes(q))
  )

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-start gap-3">
            <GuanlanSealLogo size={36} className="mt-0.5 rounded-lg shadow-2xs" />
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">模块部</h1>
                <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
                  {branding.documentTitle}
                </span>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                汇集官方与本公司常用经营报表及分析模板，打开即查所辖商圈与站点数据。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 bg-[#18181b] text-xs font-semibold text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
              onClick={() => {
                setDetailError(null)
                setRoute({ view: 'create' })
              }}
            >
              <Plus className="size-3.5" />
              <span>沉淀私有模板</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 text-xs"
              disabled={loadingList}
              onClick={() => void loadModules()}
            >
              <RefreshCw className={cn('size-3', loadingList && 'animate-spin')} />
              <span>刷新</span>
            </Button>
          </div>
        </header>

        <nav className="flex flex-wrap gap-1.5 border-b border-border/70 pb-3">
          {tabs
            .filter((t) => t.visible)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  tab === t.id
                    ? 'bg-[#18181b] text-[#faf8f5] dark:bg-[#ea580c] dark:text-white'
                    : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <span>{t.label}</span>
                {typeof t.count === 'number' ? <span className="ml-1 opacity-75">({t.count})</span> : null}
              </button>
            ))}
        </nav>

        {notice ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/45 px-3 py-2 text-xs text-foreground">
            <span>{notice}</span>
            <button
              type="button"
              className="shrink-0 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setNotice(null)}
            >
              关闭
            </button>
          </div>
        ) : null}

        <ModuleDirectoryView
          tab={tab}
          search={search}
          typeFilter={typeFilter}
          loadingList={loadingList}
          isBoss={isBoss}
          isSuperAdmin={isSuperAdmin}
          baseList={baseList}
          filteredList={filteredList}
          employeePrivate={employeePrivate}
          globalRanking={globalRanking}
          onSearchChange={setSearch}
          onTypeFilterChange={setTypeFilter}
          onViewDetail={(mod) => {
            setDetailError(null)
            setRoute({ view: 'detail', module: mod })
          }}
          onRunReport={(mod) => {
            setReportResult(null)
            void runReportModule(mod)
          }}
          onOpenBossReview={(item) => void handleOpenBossReview(item)}
        />
      </div>
    </div>
  )
}
