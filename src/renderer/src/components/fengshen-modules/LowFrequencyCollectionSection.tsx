import React, { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  LOW_FREQUENCY_TASKS,
  formatLowFrequencySchedule,
  isLowFrequencyTaskEnabled,
  matchLowFrequencyTask
} from './collection-schedule-model'
import {
  BADGE_BASE,
  TASK_BADGE_CLASSES,
  TEXT_BUTTON,
  formatTime
} from './collection-status-view-model'
import type { UiCollectionTaskItem } from './fengshen-rpc-client'

export type LowFrequencyCollectionSectionProps = {
  tasks: UiCollectionTaskItem[]
  canManage: boolean
  controlsBusy: boolean
  onRefreshTask: (taskKey: string) => void
}

export function LowFrequencyCollectionSection({
  tasks,
  canManage,
  controlsBusy,
  onRefreshTask
}: LowFrequencyCollectionSectionProps): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const panelId = useId()
  const entries = LOW_FREQUENCY_TASKS.map((entry) => {
    const task = matchLowFrequencyTask(tasks, entry)
    return { entry, task, enabled: isLowFrequencyTaskEnabled(task) }
  })
  const enabledCount = entries.filter(({ enabled }) => enabled).length

  return (
    <section
      aria-labelledby="low-frequency-collection-tasks"
      className="rounded-2xl border border-[#ECECEC] bg-white"
    >
      <h2
        id="low-frequency-collection-tasks"
        aria-label="低频整表同步"
        className="text-[15px] font-semibold text-[#0D0D0D]"
      >
        <button
          type="button"
          aria-labelledby={`${panelId}-title`}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex w-full items-center justify-between gap-3 rounded-2xl p-4 text-left focus-visible:outline-2 focus-visible:outline-[#C2410C]"
          onClick={() => setExpanded((value) => !value)}
        >
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-2">
              <span id={`${panelId}-title`}>低频整表同步</span>
              <span className="rounded-full bg-[#F4F4F5] px-2.5 py-0.5 text-xs font-medium text-[#555555]">
                {entries.length} 项 · 已开启 {enabledCount} 项
              </span>
            </span>
            <span className="block text-xs font-normal text-[#666666]">
              按固定错峰时间点同步，避免午晚高峰限流
            </span>
          </span>
          <span
            aria-hidden
            className="flex shrink-0 items-center gap-1 text-xs font-medium text-[#555555]"
          >
            {expanded ? '收起' : '展开'}
            <ChevronDown
              aria-hidden
              className={cn('size-4 transition-transform duration-200', expanded && 'rotate-180')}
            />
          </span>
        </button>
      </h2>
      {expanded ? (
        <ul
          id={panelId}
          className="grid grid-cols-1 gap-3 border-t border-[#F0F0F0] p-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {entries.map(({ entry, task, enabled }) => (
            <li
              key={entry.taskKey}
              className="flex flex-col gap-2.5 rounded-2xl border border-[#ECECEC] bg-white p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#0D0D0D]">{entry.name}</h3>
                <span
                  className={cn(
                    BADGE_BASE,
                    enabled ? TASK_BADGE_CLASSES.success : TASK_BADGE_CLASSES.disabled
                  )}
                >
                  {enabled ? '已开启' : '未启用'}
                </span>
              </div>
              <p className="text-xs text-[#555555] tabular-nums">
                {formatLowFrequencySchedule(task)}
              </p>
              <div className="mt-auto flex items-center justify-between gap-2 text-xs text-[#666666]">
                <span className="truncate tabular-nums">
                  最近成功：{formatTime(task?.lastSuccessAt ?? null)}
                </span>
                {canManage ? (
                  <button
                    type="button"
                    className={cn(TEXT_BUTTON, 'shrink-0')}
                    disabled={controlsBusy}
                    aria-label={`立即刷新${entry.name}`}
                    onClick={() => onRefreshTask(task?.taskKey ?? entry.taskKey)}
                  >
                    刷新
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
