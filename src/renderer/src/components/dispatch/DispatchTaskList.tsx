import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { PanelLeftClose, PanelLeftOpen, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  formatGeminiShortLabel,
  type DispatchTask,
  type DispatchWindowStatus
} from './dispatch-model'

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
  onRemoveTask: (taskId: string) => void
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
  onRemoveTask,
  onToggleCollapsed
}: Props): React.JSX.Element {
  const t = useTranslate()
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
        {tasks.length === 0 ? (
          <div className="px-3 py-6 text-center text-2xs text-muted-foreground">
            {t(
              'dispatch.emptyTasks',
              'No tasks yet. Click New to bind a Gemini notebook and a work window.'
            )}
          </div>
        ) : (
          tasks.map((task) => {
            const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
            const isSelected = task.id === activeTaskId
            return (
              <div
                key={task.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectTask(task.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelectTask(task.id)
                  }
                }}
                className={cn(
                  'group flex flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
                  isSelected ? 'bg-accent text-foreground' : 'hover:bg-muted/70 text-foreground/90'
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      dispatchStatusDotClass(win?.status ?? 'idle')
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{task.title}</span>
                  {task.unread ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-agent-question" />
                  ) : null}
                  <button
                    type="button"
                    title={t('dispatch.deleteTask', 'Delete task')}
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveTask(task.id)
                    }}
                    className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
                <div className="truncate pl-3 text-2xs text-muted-foreground">
                  {formatGeminiShortLabel(task)}
                </div>
                <div className="truncate pl-3 text-2xs text-muted-foreground/80">
                  {resolveWindowLabel(task)}
                </div>
              </div>
            )
          })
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
