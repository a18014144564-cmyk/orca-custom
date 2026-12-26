import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Trash2,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  dispatchStatusLabel,
  isDispatchTaskClosed
} from '../../../../shared/dispatch/dispatch-model'
import {
  formatGeminiShortLabel,
  type DispatchTask,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from './dispatch-model'

function extractDesktopWindowTitle(win: DispatchWindowRef): string {
  const parts = win.label
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
  const last = parts.at(-1)
  if (last && last !== win.hostLabel && last !== win.repoName && last !== win.worktreeName) {
    return last
  }
  return win.botName || win.repoName || win.worktreeName || win.agent || win.label
}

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
  onRemoveTask,
  onClearClosedTasks,
  onToggleCollapsed
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [closedExpanded, setClosedExpanded] = useState(false)
  const liveTasks = tasks.filter((task) => !isDispatchTaskClosed(task))
  const closedTasks = tasks.filter((task) => isDispatchTaskClosed(task))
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
        {liveTasks.length === 0 && closedTasks.length === 0 ? (
          <div className="px-3 py-6 text-center text-2xs text-muted-foreground">
            {t(
              'dispatch.emptyTasks',
              'No tasks yet. Click New to bind a Gemini notebook and a work window.'
            )}
          </div>
        ) : (
          <>
            {liveTasks.map((task) =>
              renderTaskCard({
                task,
                activeTaskId,
                resolveWindowLabel,
                onSelectTask,
                onSelectWindow,
                onOpenWindow,
                onRemoveWindow,
                onRemoveTask,
                deleteLabel: t('dispatch.deleteTask', 'Delete task')
              })
            )}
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
                  ? closedTasks.map((task) =>
                      renderTaskCard({
                        task,
                        activeTaskId,
                        resolveWindowLabel,
                        onSelectTask,
                        onSelectWindow,
                        onOpenWindow,
                        onRemoveWindow,
                        onRemoveTask,
                        deleteLabel: t('dispatch.deleteTask', 'Delete task')
                      })
                    )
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

function renderTaskCard(args: {
  task: DispatchTask
  activeTaskId: string | null
  resolveWindowLabel: (task: DispatchTask) => string
  onSelectTask: (taskId: string) => void
  onSelectWindow?: (taskId: string, windowIndex: number) => void
  onOpenWindow?: (taskId: string, windowIndex: number, win: DispatchWindowRef) => void
  onRemoveWindow?: (taskId: string, windowId: string) => void
  onRemoveTask: (taskId: string) => void
  deleteLabel: string
}) {
  const {
    task,
    activeTaskId,
    resolveWindowLabel,
    onSelectTask,
    onSelectWindow,
    onOpenWindow,
    onRemoveWindow,
    onRemoveTask,
    deleteLabel
  } = args
  const activeWin = task.windows[task.activeWindowIndex] ?? task.windows[0]
  const isSelected = task.id === activeTaskId
  const geminiLabel = formatGeminiShortLabel(task)
  const subtitle =
    geminiLabel !== task.title
      ? geminiLabel
      : task.geminiTitle && task.geminiTitle !== 'Google Gemini' && task.geminiTitle !== task.title
        ? task.geminiTitle
        : null
  return (
    <div
      key={task.id}
      className={cn(
        'group flex flex-col gap-1 rounded-md px-2 py-2 text-left transition-colors',
        isSelected ? 'bg-accent/70 text-foreground' : 'hover:bg-muted/60 text-foreground/90'
      )}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelectTask(task.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelectTask(task.id)
          }
        }}
        className="flex flex-col gap-0.5"
      >
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              dispatchStatusDotClass(activeWin?.status ?? 'idle')
            )}
          />
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{task.title}</span>
          {task.unread ? (
            <span className="size-1.5 shrink-0 rounded-full bg-agent-question" />
          ) : null}
          <button
            type="button"
            title={deleteLabel}
            onClick={(e) => {
              e.stopPropagation()
              onRemoveTask(task.id)
            }}
            className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
          >
            <Trash2 className="size-3" />
          </button>
        </div>
        {subtitle ? (
          <div className="truncate pl-3 text-2xs text-muted-foreground">{subtitle}</div>
        ) : null}
        {task.windows.length === 0 ? (
          <div className="truncate pl-3 text-2xs text-muted-foreground/80">
            {resolveWindowLabel(task)}
          </div>
        ) : null}
      </div>
      {task.windows.length > 0 ? (
        <div className="ml-1.5 flex flex-col gap-0.5 border-l border-border/70 pl-2">
          {task.windows.map((win, idx) => {
            const isActiveWin = isSelected && idx === task.activeWindowIndex
            const winTitle = extractDesktopWindowTitle(win)
            const place = [win.hostLabel, win.repoName || win.worktreeName || win.botName]
              .filter(Boolean)
              .join(' · ')
            return (
              <div
                key={win.id}
                className={cn(
                  'flex items-center gap-1 rounded px-1.5 py-1 text-2xs transition-colors',
                  win.closed && 'opacity-55',
                  isActiveWin
                    ? 'bg-background text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:bg-background/60 hover:text-foreground'
                )}
              >
                <button
                  type="button"
                  onClick={() =>
                    onSelectWindow ? onSelectWindow(task.id, idx) : onSelectTask(task.id)
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      dispatchStatusDotClass(win.closed ? 'idle' : win.status)
                    )}
                  />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate font-medium',
                      win.closed && 'line-through'
                    )}
                  >
                    {winTitle}
                  </span>
                  <span className="shrink-0 text-[10px] opacity-70">
                    {win.closed ? '已关闭' : dispatchStatusLabel(win.status)}
                  </span>
                </button>
                {win.closed && onRemoveWindow ? (
                  <button
                    type="button"
                    title="移除已关闭窗口"
                    onClick={() => onRemoveWindow(task.id, win.id)}
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                ) : onOpenWindow ? (
                  <button
                    type="button"
                    title={place}
                    onClick={() => onOpenWindow(task.id, idx, win)}
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <ArrowUpRight className="size-3" />
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
