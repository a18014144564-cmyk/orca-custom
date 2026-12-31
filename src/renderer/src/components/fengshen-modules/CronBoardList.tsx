import { useEffect } from 'react'
import { Plus, X, Zap } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { DingTalkIcon } from './DingTalkIcon'
import { formatScheduleLabel, type ManagedCronJob, type UiBroadcastChannelSummary } from './types'

export type CronBoardFilter = 'all' | 'enabled' | 'paused'

const filters: { key: CronBoardFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'enabled', label: '已启用' },
  { key: 'paused', label: '已暂停' }
]

const actionClass =
  'rounded-lg px-2 py-1.5 text-xs font-medium text-[#444444] transition-colors hover:bg-[#F5F5F5] disabled:opacity-50'

export function CronFloatingToast({
  notice,
  onClose
}: {
  notice: { message: string } | null
  onClose: () => void
}): React.JSX.Element | null {
  useEffect(() => {
    if (!notice) {
      return
    }
    const timer = window.setTimeout(onClose, 4500)
    return () => window.clearTimeout(timer)
  }, [notice, onClose])

  if (!notice) {
    return null
  }

  return (
    <div
      data-testid="cron-floating-toast"
      className="fixed top-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs text-[#0D0D0D] shadow-md"
    >
      <span role="status">{notice.message}</span>
      <button
        type="button"
        aria-label="关闭提示"
        onClick={onClose}
        className="shrink-0 rounded-md p-1 text-[#666666] hover:bg-[#F5F5F5]"
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}

type CronBoardListProps = {
  jobs: ManagedCronJob[]
  channels?: UiBroadcastChannelSummary[]
  filter: CronBoardFilter
  quotaRemaining: number
  runningNow: boolean
  onFilterChange: (filter: CronBoardFilter) => void
  onOpenDingTalk: () => void
  onCreate: () => void
  onRunNow: (job: ManagedCronJob) => Promise<void>
  onOpenDetail: (jobId: string) => void
  onToggle: (jobId: string) => void
}

function resolveBroadcastTargetLabels(
  channelIds: readonly string[] | undefined,
  channels: readonly UiBroadcastChannelSummary[]
): { label: string; isGroup: boolean }[] {
  if (!channelIds || channelIds.length === 0) {
    return [{ label: '仅在观澜内查看', isGroup: false }]
  }
  const byId = new Map(channels.map((ch) => [ch.id, ch]))
  return channelIds.map((id) => {
    const ch = byId.get(id)
    if (!ch) {
      return { label: '钉钉群（已移除）', isGroup: true }
    }
    return {
      label: ch.enabled ? `推群：${ch.name}` : `推群：${ch.name}（已停用）`,
      isGroup: true
    }
  })
}

const EMPTY_CHANNELS: UiBroadcastChannelSummary[] = []

export function CronBoardList({
  jobs,
  channels = EMPTY_CHANNELS,
  filter,
  quotaRemaining,
  runningNow,
  onFilterChange,
  onOpenDingTalk,
  onCreate,
  onRunNow,
  onOpenDetail,
  onToggle
}: CronBoardListProps): React.JSX.Element {
  const enabledJobs = jobs.filter((job) => job.enabled)
  const pausedJobs = jobs.filter((job) => !job.enabled)
  const jobsByFilter = { all: jobs, enabled: enabledJobs, paused: pausedJobs }
  const visibleJobs = jobsByFilter[filter]

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="筛选播报任务" className="flex rounded-full bg-[#F5F5F5] p-1">
          {filters.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => onFilterChange(key)}
              className={cn(
                'rounded-full px-3 py-1.5 text-xs',
                filter === key
                  ? 'bg-white font-medium text-[#0D0D0D] shadow-xs'
                  : 'text-[#666666] hover:text-[#0D0D0D]'
              )}
            >
              {label} {jobsByFilter[key].length}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenDingTalk}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#BBE5CE] bg-[#F3FBF6] px-3 py-1.5 text-xs font-medium text-[#047857] transition-colors hover:bg-[#E7F8EE]"
          >
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[#059669]" />
            钉钉本月免费余量 {quotaRemaining.toLocaleString('zh-CN')} 次
          </button>
          <button
            type="button"
            onClick={onCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C]"
          >
            <Plus aria-hidden className="size-3.5" />
            新建播报任务
          </button>
        </div>
      </div>

      <section aria-label="播报任务列表" className="flex flex-col gap-3">
        {visibleJobs.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-black/[0.12] bg-white px-4 py-10 text-center text-xs text-[#666666]">
            {jobs.length === 0
              ? '暂无播报任务，点击「新建播报任务」开始。'
              : '当前筛选下暂无播报任务。'}
          </p>
        ) : (
          visibleJobs.map((job) => {
            const isReport = job.mode === 'zero_token'
            const Icon = isReport ? Zap : DingTalkIcon
            const latestRun = job.runs[0]
            const targetTags = resolveBroadcastTargetLabels(job.broadcastChannelIds, channels)
            return (
              <article
                key={job.id}
                aria-label={job.name}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.08] bg-white px-4 py-3.5 transition-colors hover:border-black/[0.14]"
              >
                <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3">
                  <div
                    aria-hidden
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-xl border',
                      isReport
                        ? 'border-[#F5C5A6]/60 bg-[#FFF8F4] text-[#EA580C]'
                        : 'border-[#99F6E4]/80 bg-[#F0FDFA] text-[#0D9488]'
                    )}
                  >
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenDetail(job.id)}
                        className="max-w-full truncate text-sm font-semibold text-[#0D0D0D] hover:underline"
                      >
                        {job.name}
                      </button>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10px] font-medium',
                          isReport ? 'bg-[#FFF1E8] text-[#C2410C]' : 'bg-[#F0FDFA] text-[#0F766E]'
                        )}
                      >
                        {isReport ? '定时报表' : '钉钉推送'}
                      </span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10px] font-medium',
                          job.enabled
                            ? 'bg-[#E7F8EE] text-[#047857]'
                            : 'bg-[#F5F5F5] text-[#666666]'
                        )}
                      >
                        {job.enabled ? '已启用' : '已暂停'}
                      </span>
                      {targetTags.map((tag, idx) => (
                        <span
                          key={`${job.id}_target_${idx}`}
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[10px] font-medium',
                            tag.isGroup
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'bg-[#F5F5F5] text-[#666666]'
                          )}
                        >
                          {tag.label}
                        </span>
                      ))}
                    </div>
                    <p className="truncate text-xs text-[#666666]">
                      {formatScheduleLabel(job.preset)} · {job.moduleTitle} ·{' '}
                      {latestRun
                        ? `最近：${latestRun.summary}${latestRun.broadcastSummary ? ` · ${latestRun.broadcastSummary}` : ''}`
                        : '尚未试跑'}
                    </p>
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={runningNow}
                    aria-label={`立即试跑 ${job.name}`}
                    onClick={() => void onRunNow(job)}
                    className={actionClass}
                  >
                    立即试跑
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDetail(job.id)}
                    className={actionClass}
                  >
                    详情
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={job.enabled}
                    aria-label={`启用 ${job.name}`}
                    onClick={() => onToggle(job.id)}
                    className={cn(
                      'relative h-5 w-9 shrink-0 rounded-full transition-colors',
                      job.enabled ? 'bg-[#10B981]' : 'bg-[#E4E4E7]'
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'block size-3.5 rounded-full bg-white shadow-xs transition-transform',
                        job.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      )}
                    />
                  </button>
                </div>
              </article>
            )
          })
        )}
      </section>
    </div>
  )
}
