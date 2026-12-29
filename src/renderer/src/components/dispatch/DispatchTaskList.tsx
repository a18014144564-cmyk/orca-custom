import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ChevronDown, ChevronRight, PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  isDispatchTaskClosed,
  sortDispatchTasksForDisplay
} from '../../../../shared/dispatch/dispatch-model'
import type { DispatchTask, DispatchWindowRef, DispatchWindowStatus } from './dispatch-model'
import { DispatchTaskCard } from './DispatchTaskCard'

export type DispatchTaskFilter = 'all' | 'attention' | 'working'

export function dispatchStatusDotClass(status: DispatchWindowStatus): string {
  if (status === 'done') {
    return 'bg-status-success'
  }
  if (status === 'working') {
    return 'bg-agent-working'
  }
  if (status === 'waiting') {
    return 'bg-agent-question'
  }
  return 'bg-muted-foreground/40'
}

type Props = {
  collapsed: boolean
  width: number
  filter: DispatchTaskFilter
  tasks: DispatchTask[]
  activeTaskId: string | null
  syncError: string | null
  resolveWindowLabel: (task: DispatchTask) => string
  onFilterChange: (next: DispatchTaskFilter) => void
  onNewTask: () => void
  onSelectTask: (taskId: string) => void
  onSelectWindow?: (taskId: string, windowIndex: number) => void
  onOpenWindow?: (taskId: string, windowIndex: number, win: DispatchWindowRef) => void
  onRemoveWindow?: (taskId: string, windowId: string) => void
  onRenameTask?: (taskId: string, nextTitle: string) => void
  onRemoveTask: (taskId: string) => void
  onClearClosedTasks?: () => void
  onToggleCollapsed: (collapsed: boolean) => void
}

export function DispatchTaskList({
  collapsed,
  width,
  filter,
  tasks,
  activeTaskId,
  syncError,
  resolveWindowLabel,
  onFilterChange,
  onNewTask,
  onSelectTask,
  onSelectWindow,
  onOpenWindow,
  onRemoveWindow,
  onRenameTask,
  onRemoveTask,
  onClearClosedTasks,
  onToggleCollapsed
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [closedExpanded, setClosedExpanded] = useState(false)
  const liveTasks = sortDispatchTasksForDisplay(tasks.filter((task) => !isDispatchTaskClosed(task)))
  const closedTasks = tasks.filter((task) => isDispatchTaskClosed(task))
  const deleteLabel = t('dispatch.deleteTask', 'Delete task')

  if (collapsed) {
    return (
      <div className="flex shrink-0 flex-col border-r border-border bg-card/40 p-1">
        <Button
          variant="ghost"
          size="icon-xs"
          title={t('dispatch.expandTaskList', 'Expand task list')}
          onClick={() => onToggleCollapsed(false)}
        >
          <PanelLeftOpen className="size-3.5" />
        </Button>
      </div>
    )
  }

  const cardProps = {
    activeTaskId,
    resolveWindowLabel,
    dotClass: dispatchStatusDotClass,
    deleteLabel,
    onSelectTask,
    onSelectWindow,
    onOpenWindow,
    onRemoveWindow,
    onRenameTask,
    onRemoveTask
  }

  return (
    <aside
      className="flex min-h-0 shrink-0 flex-col border-r border-border bg-card/50"
      style={{ width }}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="text-xs font-semibold">{t('dispatch.title', 'Dispatch')}</span>
        <div className="flex items-center gap-1">
          <Button variant="default" size="xs" onClick={onNewTask}>
            <Plus className="size-3" />
            <span>{t('dispatch.newTask', 'New')}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            title={t('dispatch.collapseTaskList', 'Collapse task list')}
            onClick={() => onToggleCollapsed(true)}
          >
            <PanelLeftClose className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-border px-2.5 py-1.5">
        {(
          [
            ['all', t('dispatch.filterAll', 'All')],
            ['attention', t('dispatch.filterAttention', 'Needs you')],
            ['working', t('dispatch.filterWorking', 'Working')]
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onFilterChange(key)}
            className={cn(
              'rounded px-2 py-0.5 text-2xs font-medium transition-colors',
              filter === key
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
        {liveTasks.length === 0 && closedTasks.length === 0 ? (
          <div className="px-3 py-6 text-center text-2xs text-muted-foreground">
            {t(
              'dispatch.emptyTasks',
              'No tasks yet. Click New to bind a Gemini notebook and a work window.'
            )}
          </div>
        ) : (
          <>
            {liveTasks.map((task) => (
              <DispatchTaskCard key={task.id} task={task} {...cardProps} />
            ))}
            {closedTasks.length > 0 ? (
              <div className="mt-1 border-t border-border/70 pt-1">
                <div className="flex items-center justify-between px-1.5 py-1 text-2xs text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => setClosedExpanded((prev) => !prev)}
                    className="flex items-center gap-1 hover:text-foreground"
                  >
                    {closedExpanded ? (
                      <ChevronDown className="size-3" />
                    ) : (
                      <ChevronRight className="size-3" />
                    )}
                    <span>{`已关闭窗口的任务 (${closedTasks.length})`}</span>
                  </button>
                  {onClearClosedTasks ? (
                    <button
                      type="button"
                      onClick={onClearClosedTasks}
                      className="rounded px-1.5 py-0.5 text-[10px] hover:bg-muted hover:text-foreground"
                    >
                      清理
                    </button>
                  ) : null}
                </div>
                {closedExpanded
                  ? closedTasks.map((task) => (
                      <DispatchTaskCard key={task.id} task={task} {...cardProps} />
                    ))
                  : null}
              </div>
            ) : null}
          </>
        )}
      </div>

      {syncError ? (
        <div className="border-t border-border px-2.5 py-1.5 text-2xs text-muted-foreground">
          {t('dispatch.syncErrorBanner', 'Sync paused: {{reason}}', { reason: syncError })}
        </div>
      ) : null}
    </aside>
  )
}
