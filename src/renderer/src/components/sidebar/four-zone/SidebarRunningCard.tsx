import { useTranslate } from '@/i18n/use-translate'
import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, FolderPen, Pencil, Pin, X } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { RunningDeviceBadge } from './SidebarRunningExpiredList'
import { AgentMarkIcon } from '../workspace-card/activity/AgentMarkIcon'
import { SidebarRunningSwipeRow } from './SidebarRunningSwipeRow'
import { formatDesktopRunningAge, type DesktopRunningWindowItem } from './sidebar-running-windows'

const KIND_LABELS = { project: '项目', bot: 'Bot', team: '团队' } as const

type RenameMode = 'window' | 'project' | null

function canRenameProject(item: DesktopRunningWindowItem): boolean {
  return (
    item.kind === 'project' &&
    Boolean(
      item.thread?.repo ||
      (item.thread && parseWorkspaceKey(item.thread.worktree.id)?.type === 'folder')
    )
  )
}

export const SidebarRunningCard = React.memo(function SidebarRunningCard({
  item,
  now,
  showDeviceBadge,
  embedded = false,
  selected,
  branchCount = 0,
  activeBranchCount = 0,
  collapsed = false,
  groupKey,
  onToggleCollapse,
  onTogglePin,
  onPrewarm,
  onSelect,
  onDismiss,
  onRenameWindow,
  onRenameProject
}: {
  item: DesktopRunningWindowItem
  now: number
  showDeviceBadge: boolean
  embedded?: boolean
  selected: boolean
  branchCount?: number
  activeBranchCount?: number
  collapsed?: boolean
  groupKey: string
  onToggleCollapse?: (key: string) => void
  onTogglePin: (item: DesktopRunningWindowItem) => void
  onPrewarm?: (item: DesktopRunningWindowItem) => void
  onSelect: (item: DesktopRunningWindowItem) => void
  onDismiss: (item: DesktopRunningWindowItem) => void
  onRenameWindow: (item: DesktopRunningWindowItem, nextName: string) => void
  onRenameProject: (item: DesktopRunningWindowItem, nextName: string) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()

  const [menuOpen, setMenuOpen] = useState(false)
  const [renameMode, setRenameMode] = useState<RenameMode>(null)
  const [draftName, setDraftName] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (renameMode) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [renameMode])

  const windowRenamable = item.thread !== undefined
  const projectRenamable = canRenameProject(item)

  const beginRename = (mode: Exclude<RenameMode, null>) => {
    setDraftName(mode === 'window' ? item.title : item.subtitle)
    setRenameMode(mode)
  }

  const commitRename = () => {
    const mode = renameMode
    setRenameMode(null)
    const trimmed = draftName.trim()
    const current = mode === 'window' ? item.title : item.subtitle
    if (!mode || !trimmed || trimmed === current) {
      return
    }
    void (mode === 'window' ? onRenameWindow(item, trimmed) : onRenameProject(item, trimmed))
  }

  const completed = item.status === 'idle' && item.completedUnseen === true
  const statusChipClass =
    item.status === 'attention'
      ? 'bg-red-500/12 text-red-600 dark:text-red-400'
      : item.status === 'working'
        ? 'bg-amber-500/14 text-amber-700 dark:text-amber-400'
        : completed
          ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-400'
          : 'bg-foreground/[0.06] text-muted-foreground'
  const dotClass =
    item.status === 'attention'
      ? 'bg-red-500'
      : item.status === 'working'
        ? 'bg-agent-working'
        : completed
          ? 'bg-emerald-500'
          : 'bg-muted-foreground/60'

  const statusActions = (
    <div className="flex shrink-0 items-center gap-1">
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
          statusChipClass
        )}
      >
        <span className={cn('size-1.5 rounded-full', dotClass)} />
        {formatDesktopRunningAge(item, now)}
      </span>
      <button
        type="button"
        title={item.pinned ? t('fourZone.unpin', 'Unpin') : t('fourZone.pinWindow', 'Pin window')}
        aria-label={
          item.pinned
            ? t('fourZone.unpinValue', 'Unpin {{title}}', { title: item.title })
            : t('fourZone.pinValue', 'Pin {{title}}', { title: item.title })
        }
        onClick={(e) => {
          e.stopPropagation()
          onTogglePin(item)
        }}
        className={cn(
          'size-4 items-center justify-center rounded transition-colors hover:bg-foreground/10',
          item.pinned
            ? 'inline-flex text-blue-600 dark:text-blue-400'
            : 'hidden text-muted-foreground hover:text-foreground group-hover:inline-flex'
        )}
      >
        <Pin className="size-3" />
      </button>
      {item.status === 'idle' && !item.pinned ? (
        <button
          type="button"
          title={t(
            'fourZone.closeWindowOrSwipeRightToClose',
            'Close window or swipe right to close'
          )}
          aria-label={t('fourZone.closeValue', 'Close {{title}}', { title: item.title })}
          onClick={(e) => {
            e.stopPropagation()
            onDismiss(item)
          }}
          className="hidden size-4 items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground group-hover:inline-flex"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  )

  const renderRenameInput = (ariaLabel: string, className: string) => (
    <input
      ref={inputRef}
      type="text"
      value={draftName}
      onChange={(e) => setDraftName(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={commitRename}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (isImeOwnedKeyboardEvent(e)) {
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          commitRename()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setRenameMode(null)
        }
      }}
      aria-label={ariaLabel}
      className={className}
    />
  )

  const question = item.question && item.question !== item.title ? item.question : ''
  const showSubtitle =
    Boolean(item.subtitle) &&
    item.subtitle !== item.title &&
    item.subtitle !== question &&
    (item.kind === 'project' || item.isPrimaryInGroup === false || !question)

  const cardBody = (
    <div
      role="button"
      tabIndex={0}
      onPointerDown={() => !renameMode && onPrewarm?.(item)}
      onClick={() => !renameMode && onSelect(item)}
      onKeyDown={(e) => {
        if (!renameMode && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onSelect(item)
        }
      }}
      className={cn(
        'group relative flex cursor-pointer flex-col gap-1 px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
        embedded
          ? selected
            ? 'bg-worktree-sidebar-accent'
            : item.pinned
              ? 'bg-blue-500/[0.04] hover:bg-blue-500/[0.08]'
              : 'hover:bg-foreground/[0.04]'
          : cn(
              'rounded-lg border',
              selected
                ? 'border-ring/50 bg-worktree-sidebar-accent shadow-2xs'
                : item.pinned
                  ? 'border-blue-500/35 bg-blue-500/[0.04] hover:bg-blue-500/[0.08]'
                  : 'border-foreground/[0.07] bg-foreground/[0.025] hover:bg-foreground/[0.055]'
            )
      )}
    >
      {embedded ? (
        <div className="flex min-w-0 items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {renameMode === 'window' ? (
              renderRenameInput(
                '修改窗口名称',
                'h-5 w-full rounded bg-background px-1.5 text-xs font-medium text-foreground ring-1 ring-ring outline-none'
              )
            ) : (
              <>
                {item.thread?.agentType ? (
                  <AgentMarkIcon
                    agentType={item.thread.agentType}
                    active={item.status !== 'idle'}
                  />
                ) : null}
                <span
                  className={cn(
                    'min-w-0 truncate text-xs text-foreground',
                    (item.unread || item.status !== 'idle') && 'font-medium'
                  )}
                >
                  {item.title}
                </span>
                {showDeviceBadge ? <RunningDeviceBadge item={item} compact /> : null}
                {item.kind === 'team' ? (
                  <span className="shrink-0 rounded bg-foreground/[0.06] px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t('fourZone.teams', 'Teams')}
                  </span>
                ) : null}
              </>
            )}
          </div>
          {statusActions}
        </div>
      ) : (
        <>
          <div className="flex min-w-0 items-center justify-between gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
              {showDeviceBadge ? <RunningDeviceBadge item={item} /> : null}
              <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {KIND_LABELS[item.kind]}
              </span>
            </div>
            {statusActions}
          </div>
          {renameMode === 'window' ? (
            renderRenameInput(
              '修改窗口名称',
              'h-5 w-full rounded bg-background px-1.5 text-xs font-medium text-foreground ring-1 ring-ring outline-none'
            )
          ) : (
            <div className="flex min-w-0 items-center gap-1.5">
              {item.thread?.agentType ? (
                <AgentMarkIcon agentType={item.thread.agentType} active={item.status !== 'idle'} />
              ) : null}
              <div
                className={cn(
                  'min-w-0 truncate text-xs text-foreground',
                  (item.unread || item.status !== 'idle') && 'font-medium'
                )}
              >
                {item.title}
              </div>
            </div>
          )}
        </>
      )}
      {question ? (
        <div
          className={cn(
            'text-[11px] leading-snug text-foreground/75',
            item.status === 'attention' ? 'line-clamp-2' : 'truncate'
          )}
        >
          {question}
        </div>
      ) : null}
      {renameMode === 'project' ? (
        renderRenameInput(
          '修改项目名称',
          'h-5 w-full rounded bg-background px-1.5 text-[11px] text-foreground ring-1 ring-ring outline-none'
        )
      ) : showSubtitle ? (
        <div
          className={cn(
            'truncate',
            question
              ? 'text-[10.5px] text-muted-foreground/75'
              : 'text-[11px] text-muted-foreground'
          )}
        >
          {item.subtitle}
        </div>
      ) : null}
      {branchCount > 0 && onToggleCollapse ? (
        <div className="mt-0.5 flex items-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleCollapse(groupKey)
            }}
            title={
              collapsed
                ? t('fourZone.expandBranches', 'Expand branches')
                : t('fourZone.collapseBranches', 'Collapse branches')
            }
            className={cn(
              'inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
              activeBranchCount > 0
                ? 'bg-amber-500/14 text-amber-700 hover:bg-amber-500/22 dark:text-amber-400'
                : 'bg-foreground/[0.06] text-muted-foreground hover:bg-foreground/[0.11] hover:text-foreground'
            )}
          >
            <ChevronDown
              className={cn('size-2.5 shrink-0 transition-transform', collapsed && '-rotate-90')}
            />
            <span className="truncate tabular-nums">
              {branchCount} {t('fourZone.subtabs', 'subtabs')}
              {activeBranchCount > 0
                ? t('fourZone.valueRunning', ' · {{activeBranchCount}} running', {
                    activeBranchCount
                  })
                : ''}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  )

  const clearable = item.status === 'idle' && !item.pinned && !renameMode

  return (
    <ContextMenu onOpenChange={setMenuOpen}>
      <ContextMenuTrigger asChild>
        <SidebarRunningSwipeRow
          enabled={clearable}
          onDismiss={() => onDismiss(item)}
          className={embedded ? undefined : 'rounded-lg'}
        >
          {cardBody}
        </SidebarRunningSwipeRow>
      </ContextMenuTrigger>
      {menuOpen ? (
        <ContextMenuContent className="w-40">
          <ContextMenuItem onSelect={() => onTogglePin(item)}>
            <Pin className="mr-2 size-3.5" />
            {item.pinned ? t('fourZone.unpin', 'Unpin') : t('fourZone.pinWindow', 'Pin window')}
          </ContextMenuItem>
          {windowRenamable || projectRenamable ? <ContextMenuSeparator /> : null}
          {windowRenamable ? (
            <ContextMenuItem onSelect={() => setTimeout(() => beginRename('window'), 0)}>
              <Pencil className="mr-2 size-3.5" />
              {t('fourZone.renameWindow', 'Rename window')}
            </ContextMenuItem>
          ) : null}
          {projectRenamable ? (
            <ContextMenuItem onSelect={() => setTimeout(() => beginRename('project'), 0)}>
              <FolderPen className="mr-2 size-3.5" />
              {t('fourZone.renameProject', 'Rename project')}
            </ContextMenuItem>
          ) : null}
          {item.status === 'idle' && !item.pinned ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onDismiss(item)}>
                <X className="mr-2 size-3.5" />
                {t('fourZone.hideInList', 'Hide in list')}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  )
})
