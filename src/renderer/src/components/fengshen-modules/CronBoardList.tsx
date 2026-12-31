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
  runningNow: boolean
  onFilterChange: (filter: CronBoardFilter) => void
  onOpenChannels?: () => void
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
  runningNow,
  onFilterChange,
  onOpenChannels,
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
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="筛选播报任务" className="inline-flex rounded-full bg-[#F5F5F5] p-1">
          {filters.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => onFilterChange(key)}
              className={cn(
                'rounded-full px-3 py-1 text-xs transition-colors',
                filter === key
                  ? 'bg-white font-medium text-[#0D0D0D] shadow-xs'
                  : 'text-[#666666] hover:text-[#0D0D0D]'
              )}
            >
              {label} {jobsByFilter[key].length}
            </button>
          ))}
        </div>

        {channels.length === 0 && onOpenChannels ? (
          <button
            type="button"
            onClick={onOpenChannels}
            className="inline-flex items-center gap-1 rounded-full border border-[#F5C5A6] bg-[#FFF8F4] px-3 py-1 text-xs font-medium text-[#C2410C] transition-colors hover:bg-[#FFF0E8]"
          >
            尚未配置播报群，去添加一个 →
          </button>
        ) : (
          <span className="text-[11px] text-[#8E8E8E]">定时生成经营简报并自动推送到勾选群</span>
        )}
      </div>

      <section aria-label="播报任务列表" className="flex flex-col gap-3">
        {visibleJobs.length === 0 ? (
          jobs.length === 0 ? (
            <div className="space-y-2.5 rounded-2xl border border-dashed border-black/[0.12] bg-[#FAFAFA] px-6 py-12 text-center">
              <p className="text-sm font-medium text-[#0D0D0D]">暂无播报任务</p>
              <p className="text-xs text-[#666666]">
                先在「播报群管理」配好钉钉群，再新建定时播报任务，即可每日定时把经营简报推到群里。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onCreate}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-[#EA580C] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C]"
                >
                  <Plus aria-hidden className="size-3.5" />
                  新建播报任务
                </button>
                {channels.length === 0 && onOpenChannels ? (
                  <button
                    type="button"
                    onClick={onOpenChannels}
                    className="inline-flex h-8 items-center rounded-full border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#444444] transition-colors hover:bg-[#F5F5F5]"
                  >
                    先去配置播报群
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-black/[0.12] bg-white px-4 py-10 text-center text-xs text-[#666666]">
              当前筛选下暂无播报任务。
            </p>
          )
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
                      'flex size-10 shrink-0 items-center justify-center rounded-xl border',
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
                            ? 'bg-[#ECFDF5] text-[#047857]'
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
