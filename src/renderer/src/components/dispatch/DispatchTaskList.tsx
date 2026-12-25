import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { MessageSquare, PanelLeftClose, PanelLeftOpen, Plus, Rocket, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { formatGeminiShortLabel, type DispatchTask } from './dispatch-model'
import { dispatchStatusMeta } from './dispatch-target-selection'

export type DispatchTaskFilter = 'all' | 'attention' | 'working'

type Props = {
  collapsed: boolean
  width: number
  filter: DispatchTaskFilter
  tasks: DispatchTask[]
  activeTaskId: string | null
  creating: boolean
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
  creating,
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
      className="flex min-h-0 shrink-0 flex-col border-r border-border bg-card/60"
      style={{ width }}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Rocket className="size-3.5 text-primary" />
          <span>{t('dispatch.title', 'Dispatch')}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="default" size="xs" onClick={onNewTask}>
            <Plus className="size-3.5" />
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

      <div className="flex items-center gap-1 border-b border-border px-2.5 py-2">
        {(
          [
            ['all', '全部'],
            ['attention', '待处理'],
            ['working', '干活中']
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onFilterChange(key)}
            className={cn(
              'rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors',
              filter === key
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted/70 text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2">
        {tasks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            {t(
              'dispatch.emptyTasks',
              'No tasks yet. Click New to bind a Gemini notebook and a work window.'
            )}
          </div>
        ) : (
          tasks.map((task) => {
            const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
            const meta = dispatchStatusMeta(win?.status ?? 'idle')
            const isSelected = !creating && task.id === activeTaskId
            return (
              <div
                key={task.id}
                onClick={() => onSelectTask(task.id)}
                className={cn(
                  'group cursor-pointer rounded-lg border p-2.5 transition-colors',
                  isSelected
                    ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/30'
                    : 'border-border bg-background hover:bg-accent/60'
                )}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {task.unread ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-annotation-highlight" />
                    ) : null}
                    <span className="truncate text-xs font-semibold">{task.title}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                        meta.className
                      )}
                    >
                      {meta.label}
                    </span>
                    <button
                      type="button"
                      title={t('dispatch.deleteTask', 'Delete task')}
                      className="hidden rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive group-hover:inline-flex"
                      onClick={(e) => {
                        e.stopPropagation()
                        onRemoveTask(task.id)
                      }}
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-col gap-0.5 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1 truncate">
                    <MessageSquare className="size-3 shrink-0" />
                    <span className="truncate">{formatGeminiShortLabel(task)}</span>
                  </span>
                  <span className="truncate">{resolveWindowLabel(task)}</span>
                </div>
              </div>
            )
          })
        )}
      </div>

      {syncError ? (
        <div
          className="shrink-0 truncate border-t border-annotation-highlight/30 bg-annotation-highlight/10 px-2.5 py-1.5 text-[10px] text-foreground"
          title={syncError}
        >
          {t('dispatch.syncFailed', 'Sync failed: {{error}}', { error: syncError })}
        </div>
      ) : null}
    </aside>
  )
}
