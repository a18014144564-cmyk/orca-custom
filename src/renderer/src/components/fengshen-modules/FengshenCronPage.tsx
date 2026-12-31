import { useCallback, useEffect, useMemo, useState } from 'react'
import { cn } from '@/lib/class-names'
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
import {
  consumeRequestedRobotBroadcastTab,
  dispatchCronDingTalkBroadcast,
  refreshDingTalkBroadcastData,
  useDingTalkBroadcastState,
  type RobotBroadcastTabKey
} from './dingtalk-broadcast-store'
import { refreshDingTalkQuota, useDingTalkStore } from './dingtalk-status-store'
import { callFengshenRpc } from './fengshen-rpc-client'
import { startNewManagedAdvisorChat } from './managed-chat-store'
import { ModuleReportPage } from './ModuleReportPage'
import { RobotBroadcastChannelsTab } from './RobotBroadcastChannelsTab'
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

function formatReportBroadcastBody(
  job: ManagedCronJob,
  result: UiZeroTokenRunResult
): string {
  const lines: string[] = [
    `### ${result.title || job.moduleTitle}`,
    `- 播报任务：${job.name}`,
    `- 生成记录：共 ${result.rowCount} 条汇总数据`
  ]
  const sampleRows = Array.isArray(result.rows) ? result.rows.slice(0, 5) : []
  if (sampleRows.length > 0) {
    const labels = result.columnLabels ?? {}
    lines.push('', '**核心摘要（前 5 条）：**')
    for (const row of sampleRows) {
      const pairs = Object.entries(row)
        .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
        .slice(0, 4)
        .map(([key, value]) => `${labels[key] || key}：${String(value)}`)
      if (pairs.length > 0) {
        lines.push(`- ${pairs.join('｜')}`)
      }
    }
  }
  return lines.join('\n')
}

function summarizeBroadcastResult(summary: {
  succeeded: number
  failed: number
  skipped: number
}): string {
  if (summary.succeeded > 0 && summary.failed === 0) {
    return `已推送 ${summary.succeeded} 个钉钉群`
  }
  if (summary.succeeded > 0 && summary.failed > 0) {
    return `推群成功 ${summary.succeeded} 个、失败 ${summary.failed} 个`
  }
  if (summary.failed > 0) {
    return `推群失败 ${summary.failed} 个`
  }
  return '目标播报群均已停用，未外发'
}

async function runOptionalCronBroadcast(
  job: ManagedCronJob,
  title: string,
  content: string
): Promise<string | undefined> {
  const channelIds = (job.broadcastChannelIds ?? []).filter(Boolean)
  if (channelIds.length === 0) {
    return undefined
  }
  try {
    const summary = await dispatchCronDingTalkBroadcast({
      jobId: job.id,
      jobName: job.name,
      title,
      content,
      broadcastChannelIds: channelIds
    })
    return summarizeBroadcastResult(summary)
  } catch {
    return '推群异常（任务结果已留存）'
  }
}

async function executeManagedCronJobNow(job: ManagedCronJob): Promise<string> {
  try {
    if (job.mode === 'zero_token' && job.moduleId) {
      const result = await callFengshenRpc<UiZeroTokenRunResult>(
        'fengshen.modules.runZeroToken',
        { scope: job.moduleScope ?? 'official', moduleId: job.moduleId, params: {} },
        30_000
      )
      const reportTitle = result.title || job.moduleTitle
      const broadcastSummary = await runOptionalCronBroadcast(
        job,
        `${job.name}｜${reportTitle}`,
        formatReportBroadcastBody(job, result)
      )
      appendManagedCronRun(job.id, {
        id: `run_${Date.now()}`,
        ranAt: nowDateTimeLabel(),
        ok: true,
        summary: `执行成功 · 生成 ${result.rowCount} 条汇总记录`,
        broadcastSummary,
        reportModuleId: job.moduleId,
        reportScope: job.moduleScope ?? 'official',
        reportTitle,
        runResult: result
      })
      return broadcastSummary
        ? `试跑完成：共生成 ${result.rowCount} 条记录，${broadcastSummary}。`
        : `试跑完成：共生成 ${result.rowCount} 条记录，可到详情中查看报表。`
    }
    if (job.mode === 'dws_poll') {
      await refreshDingTalkQuota()
      const broadcastSummary = await runOptionalCronBroadcast(
        job,
        `${job.name}｜钉钉状态播报`,
        `### ${job.name}\n- ${dingtalkRunSummary}\n- 关联内容：${job.moduleTitle}`
      )
      appendManagedCronRun(job.id, {
        id: `run_${Date.now()}`,
        ranAt: nowDateTimeLabel(),
        ok: true,
        summary: dingtalkRunSummary,
        broadcastSummary
      })
      return broadcastSummary
        ? `已完成一次钉钉连接状态与免费余量核验，${broadcastSummary}。`
        : '已完成一次钉钉连接状态与免费余量核验。'
    }
    appendManagedCronRun(job.id, {
      id: `run_${Date.now()}`,
      ranAt: nowDateTimeLabel(),
      ok: true,
      summary: noReportSummary
    })
    return '还没有选择报表，请到「编辑设置」中选择。'
  } catch {
    const message = '试跑未完成，请稍后重试。'
    appendManagedCronRun(job.id, {
      id: `run_${Date.now()}`,
      ranAt: nowDateTimeLabel(),
      ok: false,
      summary: message
    })
    return message
  }
}

function RobotBroadcastTabBar({
  activeTab,
  channelCount,
  onSelect
}: {
  activeTab: RobotBroadcastTabKey
  channelCount: number
  onSelect: (tab: RobotBroadcastTabKey) => void
}): React.JSX.Element {
  return (
    <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 border-b border-black/[0.06] px-4 pt-4 sm:px-6">
      <div role="tablist" aria-label="机器人播报" className="flex items-center gap-5">
        {(
          [
            { key: 'tasks', label: '播报任务' },
            { key: 'channels', label: '播报群管理' }
          ] as const
        ).map(({ key, label }) => {
          const selected = activeTab === key
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(key)}
              className={cn(
                'relative pb-3 text-sm transition-colors',
                selected
                  ? 'font-semibold text-[#0D0D0D]'
                  : 'font-medium text-[#666666] hover:text-[#0D0D0D]'
              )}
            >
              {label}
              {key === 'channels' && channelCount > 0 ? (
                <span className="ml-1.5 rounded-full bg-[#F5F5F5] px-1.5 py-0.5 text-[10px] font-medium text-[#666666]">
                  {channelCount}
                </span>
              ) : null}
              {selected ? (
                <span
                  aria-hidden
                  className="absolute right-0 bottom-0 left-0 h-0.5 rounded-full bg-[#EA580C]"
                />
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function FengshenCronPage(): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const jobs = useManagedCronJobs()
  const displayJobs = useMemo(() => jobs.map(toDisplayJob), [jobs])
  const dingtalkStore = useDingTalkStore()
  const broadcastStore = useDingTalkBroadcastState()

  const [activeTab, setActiveTab] = useState<RobotBroadcastTabKey>(
    () => consumeRequestedRobotBroadcastTab() ?? 'tasks'
  )
  const [route, setRoute] = useState<CronSubRoute>({ view: 'board' })
  const [filter, setFilter] = useState<CronBoardFilter>('all')
  const [availableModules, setAvailableModules] = useState<UiModuleItem[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [runningNow, setRunningNow] = useState(false)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ message: string } | null>(null)
  const clearNotice = useCallback(() => setNotice(null), [])

  useEffect(() => {
    const requested = consumeRequestedRobotBroadcastTab()
    if (requested) {
      setActiveTab(requested)
      setRoute({ view: 'board' })
    }
  }, [broadcastStore])

  useEffect(() => {
    void refreshDingTalkQuota()
    void refreshDingTalkBroadcastData()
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
      setNotice({ message: `已保存播报任务：${job.name}` })
      if (route.view === 'create') {
        setFilter('all')
      }
      setActiveTab('tasks')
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
      const message = await executeManagedCronJobNow(job)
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
        badgeLabel={`播报记录 · ${route.record.ranAt}`}
        result={route.record.runResult ?? null}
        loading={false}
        error={null}
        backLabel="返回任务详情"
        onBack={() => setRoute({ view: 'detail', jobId: route.jobId })}
        onBringToChat={() =>
          void startNewManagedAdvisorChat({
            title,
            prompt: `【已带入播报 · ${route.record.ranAt}】${title}\n请结合本次 ${route.record.runResult?.rowCount ?? 0} 条站点汇总数据，分析主要波动与改进建议。`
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
        channels={broadcastStore.channels}
        isBoss={isBoss}
        submitting={submitting}
        error={editorError}
        onBack={() => {
          setEditorError(null)
          setRoute(editingJob ? { view: 'detail', jobId: editingJob.id } : { view: 'board' })
        }}
        onManageChannels={() => {
          setEditorError(null)
          setActiveTab('channels')
          setRoute({ view: 'board' })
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
            channels={broadcastStore.channels}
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
              setNotice({ message: `已删除播报任务：${job.name}` })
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
      <RobotBroadcastTabBar
        activeTab={activeTab}
        channelCount={broadcastStore.channels.length}
        onSelect={setActiveTab}
      />

      {activeTab === 'tasks' ? (
        <CronBoardList
          jobs={displayJobs}
          channels={broadcastStore.channels}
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
      ) : (
        <RobotBroadcastChannelsTab
          isBoss={isBoss}
          channels={broadcastStore.channels}
          logs={broadcastStore.logs}
          loading={broadcastStore.loading}
          error={broadcastStore.error}
          onNotify={(message) => setNotice({ message })}
        />
      )}
      {toast}
    </div>
  )
}
