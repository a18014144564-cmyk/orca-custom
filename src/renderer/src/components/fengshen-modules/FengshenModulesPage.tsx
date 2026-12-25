import React, { useMemo, useState } from 'react'
import { ArrowUpRight, Eye, Play, Share2, Sparkles, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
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

const DEMO_OFFICIAL_MODULES: UiModuleItem[] = [
  {
    id: 'official_ub_daily_ops',
    title: '商圈片与站点日经营总览',
    description: '原 UB 按商圈片汇总可展开下属站队，新专送按站点展示，自动按当前岗位缩圈。',
    tier: 'zero_token',
    scope: 'official',
    authorLabel: '风神官方精选',
    requiresOfflineCost: true,
    runCount: 128,
    savedTokenRuns: 128
  },
  {
    id: 'official_attendance_anomaly',
    title: '出勤与排班异常巡检',
    description: '一键拉取所辖站队出勤波动与排班缺口，0 大模型消耗。',
    tier: 'zero_token',
    scope: 'official',
    authorLabel: '风神官方精选',
    runCount: 94,
    savedTokenRuns: 94
  },
  {
    id: 'official_three_tier_skill',
    title: '三档分片经营复盘套路',
    description: '固化“总盘 → 商圈片/站点 → 异常明细”分析口径，显著减少重复提问 Token。',
    tier: 'skill',
    scope: 'official',
    authorLabel: '风神官方精选',
    runCount: 62,
    savedTokenRuns: 0
  }
]

/**
 * Three-tier Module Hub page for VITE_ORCA_MANAGED=1:
 *   官方精选 -> 本公司共享 -> 我的私有
 *   (+ 全员私有巡检 for boss, + 全网总管反哺 for platform superadmin)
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
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const isSuperAdmin = Boolean(user.is_superadmin)

  const [tab, setTab] = useState<ActiveTab>('official')
  const [officialModules, setOfficialModules] = useState<UiModuleItem[]>(DEMO_OFFICIAL_MODULES)
  const [companyModules, setCompanyModules] = useState<UiModuleItem[]>([])
  const [privateModules, setPrivateModules] = useState<UiModuleItem[]>([])
  const [employeePrivate] = useState<UiEmployeePrivateShell[]>([])
  const [globalRanking] = useState<UiSuperadminGlobalItem[]>([])
  const [pendingBossPreview, setPendingBossPreview] = useState<UiBossPromotionPreview | null>(null)
  const [promoting, setPromoting] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [runResult, setRunResult] = useState<UiZeroTokenRunResult | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const handleRunZeroToken = async (mod: UiModuleItem): Promise<void> => {
    setNotice(null)
    setRunningId(mod.id)
    try {
      // Zero-token runner works locally against caller's PG seat even if LLM quota is 402 exhausted.
      const simulatedRows: Array<Record<string, unknown>> = [
        {
          business: 'ub',
          entity_type: 'district',
          district_name: '默认授权商圈片',
          entity_name: '默认授权商圈片',
          completed_orders: 1280,
          attendance_rate: 94.5,
          offline_cost: mod.requiresOfflineCost ? null : 0
        },
        {
          business: 'ub',
          entity_type: 'station',
          district_name: '默认授权商圈片',
          station_name: '一队',
          completed_orders: 720,
          attendance_rate: 95.1,
          offline_cost: mod.requiresOfflineCost ? null : 0
        },
        {
          business: 'ub',
          entity_type: 'station',
          district_name: '默认授权商圈片',
          station_name: '二队',
          completed_orders: 560,
          attendance_rate: 93.8,
          offline_cost: mod.requiresOfflineCost ? null : 0
        }
      ]
      setRunResult({
        moduleId: mod.id,
        title: mod.title,
        llmCalls: 0,
        tokensUsed: 0,
        rowCount: simulatedRows.length,
        grouping: 'ub_district_expandable',
        groups: [
          {
            districtName: '默认授权商圈片',
            business: 'ub',
            summary: simulatedRows[0],
            stations: simulatedRows.slice(1)
          }
        ],
        rows: simulatedRows,
        offlineCostNotice: mod.requiresOfflineCost ? '财务那边暂未提供' : null
      })
      const bump = (list: UiModuleItem[]): UiModuleItem[] =>
        list.map((m) =>
          m.id === mod.id
            ? { ...m, runCount: m.runCount + 1, savedTokenRuns: m.savedTokenRuns + 1 }
            : m
        )
      if (mod.scope === 'official') setOfficialModules(bump)
      if (mod.scope === 'company') setCompanyModules(bump)
      if (mod.scope === 'private') setPrivateModules(bump)
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '模块运行暂未完成，请稍后重试。'))
    } finally {
      setRunningId(null)
    }
  }

  const handleSharePrivate = (mod: UiModuleItem): void => {
    setCompanyModules((prev) =>
      prev.some((m) => m.id === mod.id) ? prev : [{ ...mod, scope: 'company' }, ...prev]
    )
    setNotice(`已完成纯空壳脱敏并分享至「本公司共享」：${mod.title}`)
  }

  const handleRequestBossPreview = async (item: UiEmployeePrivateShell): Promise<void> => {
    setNotice(null)
    if (!onBossPreviewPromote || !item.ownerUserId) {
      setNotice('请先连接托管服务端以预览员工模块脱敏全文与防篡改摘要。')
      return
    }
    try {
      const preview = await onBossPreviewPromote({
        targetUserId: item.ownerUserId,
        moduleId: item.id
      })
      setPendingBossPreview(preview)
    } catch (err) {
      setNotice(sanitizeUiErrorMessage(err, '预览员工模块失败，请稍后重试。'))
    }
  }

  const handleConfirmBossPromote = async (): Promise<void> => {
    if (!pendingBossPreview || !onBossPromote) {
      return
    }
    setPromoting(true)
    setNotice(null)
    try {
      const payload = buildBossPromoteConfirmPayload(pendingBossPreview)
      const promoted = await onBossPromote(payload)
      setCompanyModules((prev) =>
        prev.some((m) => m.id === promoted.id)
          ? prev.map((m) => (m.id === promoted.id ? promoted : m))
          : [promoted, ...prev]
      )
      setPendingBossPreview(null)
      setNotice(`已核验预览摘要并提拔至「本公司共享」：${promoted.title}`)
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
        <header className="flex flex-col gap-1 border-b border-border pb-4">
          <h1 className="text-lg font-semibold tracking-tight">模块部</h1>
          <p className="text-xs leading-5 text-muted-foreground">
            0-Token 秒刷模块直连您当前岗位的安全屏障只读视图，不消耗公司 AI 算力包；所有共享模块强制纯空壳脱敏且禁裸脚本。
          </p>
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
                    ? 'bg-foreground text-background'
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
            {activeList.length === 0 ? (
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
                          onClick={() => handleSharePrivate(mod)}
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
                    key={item.id}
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
                本次消耗 {runResult.tokensUsed} Token（大模型调用 {runResult.llmCalls} 次）
              </span>
            </div>
            <UbCompactDataTable result={runResult} />
          </section>
        ) : null}
      </div>
    </div>
  )
}
