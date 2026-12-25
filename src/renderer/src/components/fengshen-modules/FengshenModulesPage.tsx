import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Eye, Play, RefreshCw, Share2, Sparkles, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { callFengshenRpc } from './fengshen-rpc-client'
import { GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { UbCompactDataTable } from './UbCompactDataTable'
import {
  buildBossPromoteConfirmPayload,
  readStoredManagedUserSummary,
  sanitizeUiErrorMessage,
  type UiBossPromoteConfirmPayload,
  type UiBossPromotionPreview,
  type UiEmployeePrivateShell,
  type UiModuleItem,
  type UiSuperadminGlobalItem,
  type UiZeroTokenRunResult
} from './types'

type ActiveTab = 'official' | 'company' | 'private' | 'boss_inspect' | 'superadmin_global'

type ModulesListRpcResult = {
  official?: UiModuleItem[]
  company?: UiModuleItem[]
  private?: UiModuleItem[]
  companyEmployeePrivate?: UiEmployeePrivateShell[]
}

/**
 * Three-tier Module Hub page for VITE_ORCA_MANAGED=1:
 *   官方精选 -> 本公司共享 -> 我的私有
 *   (+ 全员私有巡检 for boss, + 全网总管反哺 for platform superadmin)
 * Wired directly to live `fengshen.modules.*` WebSocket RPCs.
 */
export type FengshenModulesPageProps = {
  onBossPreviewPromote?: (args: {
    targetUserId: number
    moduleId: string
  }) => Promise<UiBossPromotionPreview>
  onBossPromote?: (payload: UiBossPromoteConfirmPayload) => Promise<UiModuleItem>
}

export default function FengshenModulesPage({
  onBossPreviewPromote,
  onBossPromote
}: FengshenModulesPageProps = {}): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const branding = useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const isSuperAdmin = Boolean(user.is_superadmin)

  const [tab, setTab] = useState<ActiveTab>('official')
  const [officialModules, setOfficialModules] = useState<UiModuleItem[]>([])
  const [companyModules, setCompanyModules] = useState<UiModuleItem[]>([])
  const [privateModules, setPrivateModules] = useState<UiModuleItem[]>([])
  const [employeePrivate, setEmployeePrivate] = useState<UiEmployeePrivateShell[]>([])
  const [globalRanking] = useState<UiSuperadminGlobalItem[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [pendingBossPreview, setPendingBossPreview] = useState<UiBossPromotionPreview | null>(null)
  const [promoting, setPromoting] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [runResult, setRunResult] = useState<UiZeroTokenRunResult | null>(null)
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

  const handleRunZeroToken = async (mod: UiModuleItem): Promise<void> => {
    setNotice(null)
    setRunningId(mod.id)
    try {
      const result = await callFengshenRpc<UiZeroTokenRunResult>(
        'fengshen.modules.runZeroToken',
        { scope: mod.scope, moduleId: mod.id, params: {} },
        30_000
      )
      setRunResult(result)
      void loadModules()
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '模块运行遇到临时波动，请稍后重试。'))
    } finally {
      setRunningId(null)
    }
  }

  const handleSharePrivate = async (mod: UiModuleItem): Promise<void> => {
    setNotice(null)
    try {
      const shared = await callFengshenRpc<UiModuleItem>(
        'fengshen.modules.shareToCompany',
        { moduleId: mod.id },
        15_000
      )
      setNotice(`已通过纯空壳脱敏扫描并分享至「本公司共享」：${shared.title}`)
      void loadModules()
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '模块分享失败，请确认仅含安全只读查询。'))
    }
  }

  const handleRequestBossPreview = async (item: UiEmployeePrivateShell): Promise<void> => {
    if (!item.ownerUserId) {
      setNotice('缺少目标员工标识，无法预览。')
      return
    }
    setNotice(null)
    try {
      const previewFn =
        onBossPreviewPromote ??
        ((args: { targetUserId: number; moduleId: string }) =>
          callFengshenRpc<UiBossPromotionPreview>('fengshen.modules.bossPreviewPromote', args))
      const preview = await previewFn({
        targetUserId: item.ownerUserId,
        moduleId: item.id
      })
      setPendingBossPreview(preview)
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '获取脱敏预览失败，请稍后重试。'))
    }
  }

  const handleConfirmBossPromote = async (): Promise<void> => {
    if (!pendingBossPreview) {
      return
    }
    setPromoting(true)
    setNotice(null)
    try {
      const payload = buildBossPromoteConfirmPayload(pendingBossPreview)
      const promoteFn =
        onBossPromote ??
        ((p: UiBossPromoteConfirmPayload) =>
          callFengshenRpc<UiModuleItem>('fengshen.modules.bossPromote', p))
      const promoted = await promoteFn(payload)
      setPendingBossPreview(null)
      setNotice(`已核验预览摘要并提拔至「本公司共享」：${promoted.title}`)
      void loadModules()
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '模块内容在预览后可能发生变化，请重新预览后再确认。'))
    } finally {
      setPromoting(false)
    }
  }

  const tabs: Array<{ id: ActiveTab; label: string; visible: boolean }> = [
    { id: 'official', label: '官方精选', visible: true },
    { id: 'company', label: '本公司共享', visible: true },
    { id: 'private', label: '我的私有', visible: true },
    { id: 'boss_inspect', label: '全员私有巡检', visible: isBoss },
    { id: 'superadmin_global', label: '全网总管反哺', visible: isSuperAdmin }
  ]

  const activeList =
    tab === 'official'
      ? officialModules
      : tab === 'company'
        ? companyModules
        : tab === 'private'
          ? privateModules
          : []

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-start gap-3">
            <GuanlanSealLogo size={36} className="mt-0.5 rounded-lg shadow-2xs" />
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">模块部</h1>
                <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
                  {branding.documentTitle}
                </span>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                0-Token 秒刷模块直连您当前岗位的安全屏障只读视图，不消耗公司 AI 算力包；所有共享模块强制纯空壳脱敏且禁裸脚本。
              </p>
            </div>
          </div>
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
                {t.label}
              </button>
            ))}
        </nav>

        {notice ? (
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
            {notice}
          </div>
        ) : null}

        {(tab === 'official' || tab === 'company' || tab === 'private') && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {loadingList && activeList.length === 0 ? (
              <div className="col-span-full rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                正在加载模块列表…
              </div>
            ) : activeList.length === 0 ? (
              <div className="col-span-full rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                当前栏目暂无模块，可在对话中沉淀常用查询或业务分析套路。
              </div>
            ) : (
              activeList.map((mod) => (
                <article
                  key={mod.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        {mod.tier === 'zero_token' ? (
                          <>
                            <Zap className="size-3" />
                            <span>0-Token 直跑</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="size-3" />
                            <span>AI 专员套路</span>
                          </>
                        )}
                      </span>
                      <span>已运行 {mod.runCount} 次</span>
                    </div>
                    <h2 className="text-sm font-semibold leading-snug text-foreground">
                      {mod.title}
                    </h2>
                    {mod.description ? (
                      <p className="text-xs leading-5 text-muted-foreground">{mod.description}</p>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                    <span className="truncate text-[11px] text-muted-foreground">
                      {mod.authorLabel || mod.creatorUsername || '本公司'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {tab === 'private' ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => void handleSharePrivate(mod)}
                        >
                          <Share2 className="size-3" />
                          <span>分享公司</span>
                        </Button>
                      ) : null}
                      {mod.tier === 'zero_token' ? (
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 gap-1 px-2.5 text-xs"
                          disabled={runningId === mod.id}
                          onClick={() => void handleRunZeroToken(mod)}
                        >
                          <Play className="size-3" />
                          <span>{runningId === mod.id ? '运行中…' : '立即运行'}</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>
        )}

        {tab === 'boss_inspect' && isBoss ? (
          <section className="space-y-3">
            <p className="text-xs text-muted-foreground">
              仅展示本公司全体员工的私有模块空壳与自用次数，不暴露下属私密聊天记录与未分享文件。
            </p>
            {employeePrivate.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                暂未发现员工创建的私有模块。
              </div>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border bg-card">
                {employeePrivate.map((item) => (
                  <div
                    key={`${item.ownerUserId ?? 'u'}-${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="font-medium text-foreground">{item.title}</p>
                      <p className="text-muted-foreground">
                        创建人：{item.creatorUsername || `员工#${item.ownerUserId}`} · 自用{' '}
                        {item.runCount} 次
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-xs"
                      onClick={() => void handleRequestBossPreview(item)}
                    >
                      <ArrowUpRight className="size-3" />
                      <span>预览并提拔至本公司共享</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {pendingBossPreview ? (
              <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    脱敏预览确认：{pendingBossPreview.title}
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    摘要：{pendingBossPreview.previewDigest.slice(0, 12)}…
                  </span>
                </div>
                {pendingBossPreview.description ? (
                  <p className="text-muted-foreground">{pendingBossPreview.description}</p>
                ) : null}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => setPendingBossPreview(null)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={promoting}
                    onClick={() => void handleConfirmBossPromote()}
                  >
                    {promoting ? '提交中…' : '确认无误并提拔'}
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {tab === 'superadmin_global' && isSuperAdmin ? (
          <section className="space-y-3">
            <p className="text-xs text-muted-foreground">
              平台最高总管专属：跨代理商模块热度巡检，一键执行二次强空壳脱敏（抹除来源企业名、城市站点指纹与固定阈值，统一署名「风神官方精选」）并零重启反哺全平台。
            </p>
            {globalRanking.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                暂无跨租户上报热度记录，也可使用云端 CLI `orca_official_modules_cli.py inspect` 查看。
              </div>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border bg-card">
                {globalRanking.map((item) => (
                  <div
                    key={`${item.sourceTenantSlug}-${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="font-medium text-foreground">{item.title}</p>
                      <p className="text-muted-foreground">
                        热度 {item.runCount} 次 · 省流 {item.savedTokenRuns} 次
                      </p>
                    </div>
                    <Button type="button" size="sm" className="h-7 gap-1 text-xs">
                      <Eye className="size-3" />
                      <span>二次脱敏晋升官方精选</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {runResult ? (
          <section className="space-y-2.5 rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{runResult.title} · 实时直跑结果</h2>
              <span className="text-xs text-muted-foreground">
                共 {runResult.rowCount} 条 · 本次消耗 {runResult.tokensUsed} Token（大模型调用{' '}
                {runResult.llmCalls} 次）
              </span>
            </div>
            <UbCompactDataTable result={runResult} />
          </section>
        ) : null}
      </div>
    </div>
  )
}
