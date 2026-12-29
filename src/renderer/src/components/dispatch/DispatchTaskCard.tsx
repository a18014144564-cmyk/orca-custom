import React, { useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, Pencil, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  toggleDispatchTaskCollapsed,
  useIsDispatchTaskCollapsed
} from '../../../../shared/dispatch/dispatch-collapsed-tasks'
import {
  dispatchStatusLabel,
  resolveDispatchTaskStatus,
  sortDispatchWindowsForDisplay
} from '../../../../shared/dispatch/dispatch-model'
import { formatDispatchWindowShortTitle } from '../../../../shared/dispatch/dispatch-session-binding'
import {
  formatGeminiShortLabel,
  type DispatchTask,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from './dispatch-model'

function cleanGeminiSubtitle(task: DispatchTask): string | null {
  const geminiLabel = formatGeminiShortLabel(task)
  const raw =
    geminiLabel !== task.title
      ? geminiLabel
      : task.geminiTitle && task.geminiTitle !== 'Google Gemini' && task.geminiTitle !== task.title
        ? task.geminiTitle
        : null
  if (!raw) {
    return null
  }
  const cleaned = raw.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim()
  return cleaned && cleaned !== task.title ? cleaned : null
}

export function DispatchTaskCard({
  task,
  activeTaskId,
  resolveWindowLabel,
  dotClass,
  deleteLabel,
  onSelectTask,
  onSelectWindow,
  onOpenWindow,
  onRemoveWindow,
  onRenameTask,
  onRemoveTask
}: {
  task: DispatchTask
  activeTaskId: string | null
  resolveWindowLabel: (task: DispatchTask) => string
  dotClass: (status: DispatchWindowStatus) => string
  deleteLabel: string
  onSelectTask: (taskId: string) => void
  onSelectWindow?: (taskId: string, windowIndex: number) => void
  onOpenWindow?: (taskId: string, windowIndex: number, win: DispatchWindowRef) => void
  onRemoveWindow?: (taskId: string, windowId: string) => void
  onRenameTask?: (taskId: string, nextTitle: string) => void
  onRemoveTask: (taskId: string) => void
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(task.title)
  const taskStatus = resolveDispatchTaskStatus(task)
  const isSelected = task.id === activeTaskId
  const subtitle = cleanGeminiSubtitle(task)
  const hasWindows = task.windows.length > 0
  const isCollapsed = useIsDispatchTaskCollapsed(task.id)

  const commitRename = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== task.title) {
      onRenameTask?.(task.id, trimmed)
    }
  }

  const startRename = () => {
    setDraft(task.title)
    setEditing(true)
  }

  return (
    <div
      className={cn(
        'group flex flex-col gap-1 rounded-md px-2 py-2 text-left transition-colors',
        isSelected ? 'bg-accent/70 text-foreground' : 'hover:bg-muted/60 text-foreground/90'
      )}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if (!editing) {
            onSelectTask(task.id)
          }
        }}
        onKeyDown={(e) => {
          if (!editing && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            onSelectTask(task.id)
          }
        }}
        className="flex flex-col gap-0.5"
      >
        <div className="flex items-center gap-1.5">
          {hasWindows ? (
            <button
              type="button"
              title={isCollapsed ? '展开子窗口' : '折叠子窗口'}
              aria-label={isCollapsed ? '展开子窗口' : '折叠子窗口'}
              aria-expanded={!isCollapsed}
              onClick={(e) => {
                e.stopPropagation()
                toggleDispatchTaskCollapsed(task.id)
              }}
              className="-ml-1 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              {isCollapsed ? (
                <ChevronRight className="size-3" />
              ) : (
                <ChevronDown className="size-3" />
              )}
            </button>
          ) : null}
          <span className={cn('size-1.5 shrink-0 rounded-full', dotClass(taskStatus))} />
          {editing ? (
            <input
              autoFocus
              value={draft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') {
                  commitRename()
                } else if (e.key === 'Escape') {
                  setEditing(false)
                  setDraft(task.title)
                }
              }}
              className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-0.5 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          ) : (
            <span
              onDoubleClick={(e) => {
                if (onRenameTask) {
                  e.stopPropagation()
                  startRename()
                }
              }}
              className="min-w-0 flex-1 truncate text-xs font-medium"
            >
              {task.title}
            </span>
          )}
          {hasWindows && isCollapsed && !editing ? (
            <button
              type="button"
              title="展开子窗口"
              onClick={(e) => {
                e.stopPropagation()
                toggleDispatchTaskCollapsed(task.id)
              }}
              className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-background hover:text-foreground"
            >
              {task.windows.length}
            </button>
          ) : null}
          {task.unread ? (
            <span className="size-1.5 shrink-0 rounded-full bg-agent-question" />
          ) : null}
          {!editing && onRenameTask ? (
            <button
              type="button"
              title="重命名任务"
              onClick={(e) => {
                e.stopPropagation()
                startRename()
              }}
              className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
            >
              <Pencil className="size-3" />
            </button>
          ) : null}
          {!editing ? (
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
          ) : null}
        </div>
        {subtitle || task.geminiGenerating || task.geminiReplyReady ? (
          <div className="flex items-center gap-1.5 pl-3 text-2xs text-muted-foreground">
            {subtitle ? <span className="min-w-0 truncate">{subtitle}</span> : null}
            {task.geminiGenerating ? (
              <span className="shrink-0 font-medium text-amber-600 dark:text-amber-400">
                Gemini 思考中…
              </span>
            ) : task.geminiReplyReady ? (
              <span className="shrink-0 font-medium text-emerald-600 dark:text-emerald-400">
                Gemini 已回复
              </span>
            ) : null}
          </div>
        ) : null}
        {task.windows.length === 0 ? (
          <div className="truncate pl-3 text-2xs text-muted-foreground/80">
            {resolveWindowLabel(task)}
          </div>
        ) : null}
      </div>
      {hasWindows && !isCollapsed ? (
        <div className="ml-1.5 flex flex-col gap-0.5 border-l border-border/70 pl-2">
          {sortDispatchWindowsForDisplay(task.windows).map(({ win, index: idx }) => {
            const isActiveWin = isSelected && idx === task.activeWindowIndex
            const winTitle = formatDispatchWindowShortTitle(win)
            const place = [win.hostLabel, win.repoName || win.worktreeName || win.botName]
              .filter(Boolean)
              .join(' · ')
            return (
              <div
                key={win.id}
                className={cn(
                  'group/win flex items-center gap-1 rounded px-1.5 py-1 text-2xs transition-colors',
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
                      dotClass(win.closed ? 'idle' : win.status)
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
                {!win.closed && onOpenWindow ? (
                  <button
                    type="button"
                    title={place}
                    onClick={() => onOpenWindow(task.id, idx, win)}
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <ArrowUpRight className="size-3" />
                  </button>
                ) : null}
                {onRemoveWindow ? (
                  <button
                    type="button"
                    title={win.closed ? '移除已关闭窗口' : '从此任务移除窗口（不删除原对话）'}
                    onClick={() => onRemoveWindow(task.id, win.id)}
                    className={cn(
                      'shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground',
                      !win.closed && 'hidden group-hover/win:block'
                    )}
                  >
                    <X className="size-3" />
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
