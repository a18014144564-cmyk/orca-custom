import { useCallback, useEffect, useMemo, useState } from 'react'
import { appStoreActions } from '@/store/actions'
import { CronBoardList, CronFloatingToast, type CronBoardFilter } from './CronBoardList'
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
import { startNewManagedAdvisorChat } from './managed-chat-store'
import { ModuleReportPage } from './ModuleReportPage'
import {
  readStoredManagedUserSummary,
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

const dingtalkRunSummary = '钉钉推送状态核验完成 · 当前免费余量正常'
const noReportSummary = '试跑提示：请先在「编辑设置」中选择报表'
const legacyRunSummaries = new Map([
  ['协同状态核验完成 · 当前配额与间隔合规', dingtalkRunSummary],
  ['试跑提示：请先在「编辑设置」中绑定具体报表后再直查数据', noReportSummary]
])

function toDisplayJob(job: ManagedCronJob): ManagedCronJob {
  const { moduleTitle } = job
  return {
    ...job,
    moduleTitle:
      job.mode === 'dws_poll' && typeof moduleTitle === 'string'
        ? moduleTitle.replaceAll('钉钉协同', '钉钉推送')
        : moduleTitle,
    runs: job.runs.map((run) => {
      const summary = legacyRunSummaries.get(run.summary)
      return summary ? { ...run, summary } : run
    })
  }
}

function nowDateTimeLabel(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

export default function FengshenCronPage(): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const jobs = useManagedCronJobs()
  const displayJobs = useMemo(() => jobs.map(toDisplayJob), [jobs])
  const dingtalkStore = useDingTalkStore()

  const [route, setRoute] = useState<CronSubRoute>({ view: 'board' })
  const [filter, setFilter] = useState<CronBoardFilter>('all')
  const [availableModules, setAvailableModules] = useState<UiModuleItem[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [runningNow, setRunningNow] = useState(false)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ message: string } | null>(null)
  const clearNotice = useCallback(() => setNotice(null), [])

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
      .catch(() => undefined)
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
      setNotice({ message: `已保存定时早报：${job.name}` })
      if (route.view === 'create') {
        setFilter('all')
      }
      setRoute({ view: 'board' })
    } catch {
      setEditorError('暂时无法保存，请检查执行间隔与时段后重试。')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRunNow = async (job: ManagedCronJob): Promise<void> => {
    setRunningNow(true)
    clearNotice()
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
        setNotice({ message: `试跑完成：共生成 ${result.rowCount} 条记录，可到详情中查看报表。` })
      } else if (job.mode === 'dws_poll') {
        await refreshDingTalkQuota()
        appendManagedCronRun(job.id, {
          id: `run_${Date.now()}`,
          ranAt: nowDateTimeLabel(),
          ok: true,
          summary: dingtalkRunSummary
        })
        setNotice({ message: '已完成一次钉钉连接状态与免费余量核验。' })
      } else {
        appendManagedCronRun(job.id, {
          id: `run_${Date.now()}`,
          ranAt: nowDateTimeLabel(),
          ok: true,
          summary: noReportSummary
        })
        setNotice({ message: '还没有选择报表，请到「编辑设置」中选择。' })
      }
    } catch {
      const message = '试跑未完成，请稍后重试。'
      appendManagedCronRun(job.id, {
        id: `run_${Date.now()}`,
        ranAt: nowDateTimeLabel(),
        ok: false,
        summary: message
      })
      setNotice({ message })
    } finally {
      setRunningNow(false)
    }
  }

  if (route.view === 'report') {
    const title = route.record.reportTitle || route.record.runResult?.title || '当次报表'
    return (
      <ModuleReportPage
        title={title}
        badgeLabel={`早报记录 · ${route.record.ranAt}`}
        result={route.record.runResult ?? null}
        loading={false}
        error={null}
        backLabel="返回早报详情"
        onBack={() => setRoute({ view: 'detail', jobId: route.jobId })}
        onBringToChat={() =>
          void startNewManagedAdvisorChat({
            title,
            prompt: `【已带入早报 · ${route.record.ranAt}】${title}\n请结合本次 ${route.record.runResult?.rowCount ?? 0} 条站点汇总数据，分析主要波动与改进建议。`
          })
        }
      />
    )
  }

  if (route.view === 'create' || route.view === 'edit') {
    const editingJob =
      route.view === 'edit' ? (jobs.find((item) => item.id === route.jobId) ?? null) : null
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

  const toast = <CronFloatingToast notice={notice} onClose={clearNotice} />
  if (route.view === 'detail') {
    const job = displayJobs.find((item) => item.id === route.jobId)
    if (job) {
      return (
        <>
          <CronDetailPage
            job={job}
            runningNow={runningNow}
            notice={null}
            onBack={() => {
              clearNotice()
              setRoute({ view: 'board' })
            }}
            onRunNow={() => handleRunNow(job)}
            onEdit={() => {
              clearNotice()
              setEditorError(null)
              setRoute({ view: 'edit', jobId: job.id })
            }}
            onToggleEnabled={() => toggleManagedCronJob(job.id)}
            onDelete={() => {
              deleteManagedCronJob(job.id)
              setNotice({ message: `已删除定时早报：${job.name}` })
              setRoute({ view: 'board' })
            }}
            onViewRunReport={(record) => {
              clearNotice()
              setRoute({ view: 'report', jobId: job.id, record })
            }}
          />
          {toast}
        </>
      )
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[#FFFFFF] text-[#0D0D0D]">
      <CronBoardList
        jobs={displayJobs}
        filter={filter}
        quotaRemaining={quotaRemaining}
        runningNow={runningNow}
        onFilterChange={setFilter}
        onOpenDingTalk={() => appStoreActions.openPluginsPage()}
        onCreate={() => {
          clearNotice()
          setEditorError(null)
          setRoute({ view: 'create' })
        }}
        onRunNow={handleRunNow}
        onOpenDetail={(jobId) => {
          clearNotice()
          setRoute({ view: 'detail', jobId })
        }}
        onToggle={toggleManagedCronJob}
      />
      {toast}
    </div>
  )
}
