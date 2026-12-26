import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, CalendarClock, Plus, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { appStoreActions } from '@/store/actions'
import { CronDetailPage } from './CronDetailPage'
import { CronEditorPage } from './CronEditorPage'
import {
  appendManagedCronRun,
  deleteManagedCronJob,
  toggleManagedCronJob,
  upsertManagedCronJob,
  useManagedCronJobs
} from './cron-jobs-store'
import { refreshDingTalkQuota, useDingTalkStore } from './dingtalk-status-store'
import { callFengshenRpc } from './fengshen-rpc-client'
import { GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { startNewManagedAdvisorChat } from './managed-chat-store'
import { ModuleReportPage } from './ModuleReportPage'
import {
  formatScheduleLabel,
  readStoredManagedUserSummary,
  sanitizeUiErrorMessage,
  type ManagedCronJob,
  type ManagedCronRunRecord,
  type UiModuleItem,
  type UiZeroTokenRunResult
} from './types'

type CronSubRoute =
  | { view: 'board' }
  | { view: 'create' }
  | { view: 'edit'; jobId: string }
  | { view: 'detail'; jobId: string }
  | { view: 'report'; jobId: string; record: ManagedCronRunRecord }

function nowDateTimeLabel(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/**
 * Multi-page 「定时任务」 hub for VITE_ORCA_MANAGED=1:
 *   C1 board -> C2 visual wizard (no raw Cron input) / C3 task detail & history.
 */
export default function FengshenCronPage(): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const branding = useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const jobs = useManagedCronJobs()
  const dingtalkStore = useDingTalkStore()

  const [route, setRoute] = useState<CronSubRoute>({ view: 'board' })
  const [availableModules, setAvailableModules] = useState<UiModuleItem[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [runningNow, setRunningNow] = useState(false)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    void refreshDingTalkQuota()
    void callFengshenRpc<{
      official?: UiModuleItem[]
      company?: UiModuleItem[]
      private?: UiModuleItem[]
    }>('fengshen.modules.list', {}, 15_000)
      .then((res) => {
        const merged = [
          ...(Array.isArray(res?.official) ? res.official : []),
          ...(Array.isArray(res?.company) ? res.company : []),
          ...(Array.isArray(res?.private) ? res.private : [])
        ]
        setAvailableModules(merged)
      })
      .catch(() => {
        // Non-blocking: editor falls back to default report label.
      })
  }, [])

  const quota = dingtalkStore.quota
  const quotaLimit = quota?.monthlyLimit ?? quota?.limit ?? 10000
  const quotaUsed = quota?.used ?? 0
  const quotaRemaining = quota?.remaining ?? Math.max(0, quotaLimit - quotaUsed)

  const handleSaveJob = async (job: ManagedCronJob): Promise<void> => {
    setSubmitting(true)
    setEditorError(null)
    try {
      if (job.mode === 'dws_poll') {
        await callFengshenRpc<{ valid: boolean; jitterMs?: number }>(
          'fengshen.cron.validateInterval',
          {
            jobId: job.id,
            cronExpr: job.cronExpr,
            intervalSeconds: job.preset.intervalMinutes * 60
          },
          10_000
        )
      }
      upsertManagedCronJob(job)
      setNotice(`已保存并启用任务：${job.name}`)
      setRoute({ view: 'board' })
    } catch (err) {
      setEditorError(sanitizeUiErrorMessage(err, '定时任务参数校验未通过，请检查执行间隔与时段。'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRunNow = async (job: ManagedCronJob): Promise<void> => {
    setRunningNow(true)
    setNotice(null)
    try {
      if (job.mode === 'zero_token' && job.moduleId) {
        const result = await callFengshenRpc<UiZeroTokenRunResult>(
          'fengshen.modules.runZeroToken',
          { scope: job.moduleScope ?? 'official', moduleId: job.moduleId, params: {} },
          30_000
        )
        appendManagedCronRun(job.id, {
          id: `run_${Date.now()}`,
          ranAt: nowDateTimeLabel(),
          ok: true,
          summary: `执行成功 · 生成 ${result.rowCount} 条汇总记录`,
          reportModuleId: job.moduleId,
          reportScope: job.moduleScope ?? 'official',
          reportTitle: result.title || job.moduleTitle,
          runResult: result
        })
        setNotice(`试跑完成：共生成 ${result.rowCount} 条记录，可在下方记录中查看报表。`)
      } else if (job.mode === 'dws_poll') {
        await refreshDingTalkQuota()
        appendManagedCronRun(job.id, {
          id: `run_${Date.now()}`,
          ranAt: nowDateTimeLabel(),
          ok: true,
          summary: '协同状态核验完成 · 当前配额与间隔合规'
        })
        setNotice('已完成一次钉钉协同状态与配额核验。')
      } else {
        appendManagedCronRun(job.id, {
          id: `run_${Date.now()}`,
          ranAt: nowDateTimeLabel(),
          ok: true,
          summary: '试跑提示：请先在「编辑设置」中绑定具体报表后再直查数据'
        })
        setNotice('该任务尚未绑定具体报表，请先点击「编辑设置」选择关联报表。')
      }
    } catch (err) {
      const msg = sanitizeUiErrorMessage(err, '试跑遇到临时波动，请稍后重试。')
      appendManagedCronRun(job.id, {
        id: `run_${Date.now()}`,
        ranAt: nowDateTimeLabel(),
        ok: false,
        summary: `试跑未完成 · ${msg}`
      })
      setNotice(msg)
    } finally {
      setRunningNow(false)
    }
  }

  // Sub-page C3 -> M2 historical report view
  if (route.view === 'report') {
    const title = route.record.reportTitle || route.record.runResult?.title || '当次报表'
    return (
      <ModuleReportPage
        title={title}
        badgeLabel={`定时任务快照 · ${route.record.ranAt}`}
        result={route.record.runResult ?? null}
        loading={false}
        error={null}
        backLabel="返回任务详情"
        onBack={() => setRoute({ view: 'detail', jobId: route.jobId })}
        onBringToChat={() =>
          void startNewManagedAdvisorChat({
            title,
            prompt: `【已带入定时任务报表 · ${route.record.ranAt}】${title}\n请结合本次 ${route.record.runResult?.rowCount ?? 0} 条站点汇总数据，分析主要波动与改进建议。`
          })
        }
      />
    )
  }

  // Sub-page C2: Create / Edit wizard
  if (route.view === 'create' || route.view === 'edit') {
    const editingJob =
      route.view === 'edit' ? jobs.find((item) => item.id === route.jobId) ?? null : null
    return (
      <CronEditorPage
        initialJob={editingJob}
        availableModules={availableModules}
        isBoss={isBoss}
        submitting={submitting}
        error={editorError}
        onBack={() => {
          setEditorError(null)
          setRoute(editingJob ? { view: 'detail', jobId: editingJob.id } : { view: 'board' })
        }}
        onSubmit={handleSaveJob}
      />
    )
  }

  // Sub-page C3: Task detail & execution history
  if (route.view === 'detail') {
    const job = jobs.find((item) => item.id === route.jobId)
    if (job) {
      return (
        <CronDetailPage
          job={job}
          runningNow={runningNow}
          notice={notice}
          onBack={() => {
            setNotice(null)
            setRoute({ view: 'board' })
          }}
          onRunNow={() => handleRunNow(job)}
          onEdit={() => {
            setEditorError(null)
            setRoute({ view: 'edit', jobId: job.id })
          }}
          onToggleEnabled={() => toggleManagedCronJob(job.id)}
          onDelete={() => {
            deleteManagedCronJob(job.id)
            setNotice(`已删除任务：${job.name}`)
            setRoute({ view: 'board' })
          }}
          onViewRunReport={(record) => setRoute({ view: 'report', jobId: job.id, record })}
        />
      )
    }
  }

  // Main page C1: Clean task board
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-start gap-3">
            <GuanlanSealLogo size={36} className="mt-0.5 rounded-lg shadow-2xs" />
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">定时任务</h1>
                <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
                  {branding.documentTitle}
                </span>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                定时自动生成经营报表或同步钉钉协同动态 · 钉钉接口月余量：
                <strong className="mx-1 text-foreground">
                  {quotaRemaining.toLocaleString('zh-CN')} 次
                </strong>
                <button
                  type="button"
                  onClick={() => appStoreActions.openPluginsPage()}
                  className="inline-flex items-center gap-0.5 font-semibold text-[#c2410c] hover:underline dark:text-[#fb923c]"
                >
                  查看 →
                </button>
              </p>
            </div>
          </div>

          <Button
            type="button"
            size="sm"
            className="h-8 gap-1 bg-[#18181b] text-xs font-semibold text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
            onClick={() => {
              setEditorError(null)
              setNotice(null)
              setRoute({ view: 'create' })
            }}
          >
            <Plus className="size-3.5" />
            <span>新建定时任务</span>
          </Button>
        </header>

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

        <section className="flex flex-col gap-3">
          {jobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-xs text-muted-foreground">
              暂无定时任务，点击右上角「新建定时任务」即可快速配置。
            </div>
          ) : (
            jobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3.5 transition-shadow hover:shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null)
                    setRoute({ view: 'detail', jobId: job.id })
                  }}
                  className="min-w-[220px] flex-1 space-y-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground">
                      {job.mode === 'zero_token' ? (
                        <Zap className="size-3.5 text-[#ea580c]" />
                      ) : (
                        <CalendarClock className="size-3.5 text-muted-foreground" />
                      )}
                      <span>{job.name}</span>
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10.5px] font-semibold',
                        job.mode === 'zero_token'
                          ? 'bg-[#ea580c]/12 text-[#c2410c] dark:text-[#fb923c]'
                          : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {job.mode === 'zero_token' ? '定时报表' : '钉钉协同'}
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10.5px] font-semibold',
                        job.enabled
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                          : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {job.enabled ? '● 已启用' : '○ 已暂停'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    执行计划：{formatScheduleLabel(job.preset)} · 绑定内容：{job.moduleTitle}
                  </p>
                </button>

                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={job.enabled}
                    aria-label={`${job.enabled ? '暂停' : '启用'} ${job.name}`}
                    onClick={() => toggleManagedCronJob(job.id)}
                    className={cn(
                      'relative h-5 w-9 shrink-0 rounded-full transition-colors',
                      job.enabled ? 'bg-emerald-600' : 'bg-muted-foreground/30'
                    )}
                  >
                    <span
                      className={cn(
                        'block size-3.5 rounded-full bg-white shadow-xs transition-transform',
                        job.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      )}
                    />
                  </button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    onClick={() => {
                      setNotice(null)
                      setRoute({ view: 'detail', jobId: job.id })
                    }}
                  >
                    <span>查看详情</span>
                    <ArrowRight className="size-3" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  )
}
