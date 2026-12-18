import { preloadArchivedCodexThread } from './sidebar-codex-reopen'
import { projectThreadTitle } from './sidebar-project-chats'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import React, { useMemo, useState } from 'react'
import { Folder, FolderInput, Loader2, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  formatCodexRelativeTime,
  type CodexActivityTone,
  type CodexProjectRow,
  type CodexRecentRow
} from './sidebar-codex-types'

export const CODEX_THREAD_DRAG_MIME = 'application/x-orca-codex-thread'

export const CodexStatusDot = React.memo(function CodexStatusDot({
  tone
}: {
  tone: CodexActivityTone
}): React.JSX.Element | null {
  if (tone === 'idle') {
    return null
  }
  return (
    <span
      aria-hidden
      className={cn(
        'size-1.5 shrink-0 rounded-full',
        tone === 'working' && 'bg-agent-working',
        tone === 'attention' && 'bg-amber-500',
        tone === 'active' && 'bg-emerald-500'
      )}
    />
  )
})

/** Memoized thread row with lazy-mounted ContextMenu content so idle rows carry near-zero Radix overhead. */
export const CodexThreadRowItem = React.memo(function CodexThreadRowItem({
  thread,
  projectKey,
  allProjects,
  isMoved,
  isReopening,
  onSelectThread,
  onMoveThread,
  onResetThreadMove
}: {
  thread: CodexRecentRow
  projectKey: string
  allProjects: readonly CodexProjectRow[]
  isMoved: boolean
  isReopening: boolean
  onSelectThread: (item: CodexRecentRow) => void
  onMoveThread: (threadKey: string, targetProjectKey: string) => void
  onResetThreadMove: (threadKey: string) => void
}): React.JSX.Element {
  const t = useTranslate()

  const title = projectThreadTitle(thread, useIntlLocale())
  const [menuOpen, setMenuOpen] = useState(false)
  const relTime = formatCodexRelativeTime(thread.timestamp)
  const destinationProjects = useMemo(
    () => (menuOpen ? allProjects.filter((candidate) => candidate.key !== projectKey) : []),
    [allProjects, menuOpen, projectKey]
  )

  return (
    <ContextMenu onOpenChange={setMenuOpen}>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          draggable
          onDragStart={(event) => {
            event.stopPropagation()
            event.dataTransfer.setData(CODEX_THREAD_DRAG_MIME, thread.key)
            event.dataTransfer.effectAllowed = 'move'
          }}
          onPointerDown={(event) => {
            if (event.isPrimary && event.button === 0 && !event.ctrlKey && !isReopening) {
              preloadArchivedCodexThread(thread)
            }
          }}
          onClick={() => onSelectThread(thread)}
          title={title === thread.title ? title : `${title}\n${thread.title}`}
          className={cn(
            'flex h-7 items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors duration-100',
            thread.isActive
              ? 'bg-worktree-sidebar-foreground/10 font-medium text-foreground'
              : 'text-foreground/82 hover:bg-worktree-sidebar-foreground/6 hover:text-foreground',
            isReopening && 'opacity-75'
          )}
        >
          <span className="flex w-2.5 shrink-0 items-center justify-center">
            {isReopening ? (
              <Loader2 className="size-2.5 animate-spin text-muted-foreground" aria-hidden />
            ) : (
              <CodexStatusDot tone={thread.statusTone} />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {relTime ? (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/60">
              {relTime}
            </span>
          ) : null}
        </button>
      </ContextMenuTrigger>
      {menuOpen ? (
        <ContextMenuContent className="w-44">
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={destinationProjects.length === 0}>
              <FolderInput className="mr-2 size-3.5" />
              {t('fourZone.moveToProject', 'Move to project')}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="scrollbar-sleek max-h-64 w-48 overflow-y-auto">
              {destinationProjects.map((target) => (
                <ContextMenuItem
                  key={target.key}
                  onSelect={() => onMoveThread(thread.key, target.key)}
                >
                  <Folder className="mr-2 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{target.name}</span>
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          {isMoved ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onResetThreadMove(thread.key)}>
                <RotateCcw className="mr-2 size-3.5" />
                {t('fourZone.returnToOriginalProject', 'Return to original project')}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  )
})

export function ProjectHistoryFooter({
  status,
  deep,
  refresh,
  empty
}: {
  status: 'loading' | 'ready' | 'partial' | 'error'
  deep: boolean
  refresh: (deep?: boolean) => void
  empty: boolean
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-2 px-2 text-2xs text-muted-foreground">
      <span role="status">
        {status === 'loading'
          ? t('fourZone.scanningHistory', 'Scanning history…')
          : status === 'error'
            ? t('fourZone.historyUnavailable', 'History is unavailable. Cached chats are kept.')
            : status === 'partial'
              ? t('fourZone.historyPartial', 'More history may be available.')
              : empty
                ? t('fourZone.noProjectHistory', 'No project chats found.')
                : null}
      </span>
      {status !== 'loading' ? (
        <button
          type="button"
          onClick={() => refresh()}
          className="rounded-md px-2 py-1 hover:bg-sidebar-accent"
        >
          {t('fourZone.rescanHistory', 'Rescan history')}
        </button>
      ) : null}
      {(status === 'partial' || status === 'ready') && !deep ? (
        <button
          type="button"
          onClick={() => refresh(true)}
          className="rounded-md px-2 py-1 hover:bg-sidebar-accent"
        >
          {t('fourZone.scanOlderHistory', 'Scan older history')}
        </button>
      ) : null}
    </div>
  )
}

export const CodexRecentRowItem = React.memo(function CodexRecentRowItem({
  item,
  hostTag,
  onSelect
}: {
  item: CodexRecentRow
  hostTag?: string
  onSelect: (item: CodexRecentRow) => void
}): React.JSX.Element {
  const title = projectThreadTitle(item, useIntlLocale())
  const relTime = formatCodexRelativeTime(item.timestamp)
  const metaHint = hostTag ? `${hostTag} · ${item.projectName}` : item.projectName
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      title={`${metaHint} · ${item.title}`}
      className={cn(
        'flex h-7 items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors duration-100',
        item.isActive
          ? 'bg-worktree-sidebar-foreground/10 font-medium text-foreground'
          : 'text-foreground/82 hover:bg-worktree-sidebar-foreground/6 hover:text-foreground'
      )}
    >
      <span className="flex w-2 shrink-0 items-center justify-center">
        <CodexStatusDot tone={item.statusTone} />
      </span>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {title !== item.projectName ? (
        <span className="max-w-[72px] shrink-0 truncate text-[10.5px] text-muted-foreground/60">
          {item.projectName}
        </span>
      ) : null}
      {relTime ? (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/60">
          {relTime}
        </span>
      ) : null}
    </button>
  )
})

export const CodexRecentListView = React.memo(function CodexRecentListView({
  items,
  onlyActive,
  showAll,
  initialLimit,
  multiHost,
  hostInfoById,
  onSelect,
  onShowAll
}: {
  items: readonly CodexRecentRow[]
  onlyActive: boolean
  showAll: boolean
  initialLimit: number
  multiHost: boolean
  hostInfoById: ReadonlyMap<string, Readonly<{ isLocal: boolean; label: string }>>
  onSelect: (item: CodexRecentRow) => void
  onShowAll: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const visibleItems = showAll ? items : items.slice(0, initialLimit)
  const hiddenCount = items.length - visibleItems.length
  if (visibleItems.length === 0) {
    return (
      <p className="px-2 py-4 text-xs text-muted-foreground/75">
        {onlyActive
          ? t('fourZone.noActiveChats', 'No active chats')
          : t('fourZone.noRecentChats', 'No recent chats')}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-0.5">
      {visibleItems.map((item) => {
        const hostInfo = multiHost ? hostInfoById.get(item.hostId) : undefined
        const hostTag = hostInfo ? (hostInfo.isLocal ? '本地' : hostInfo.label) : undefined
        return (
          <CodexRecentRowItem key={item.key} item={item} hostTag={hostTag} onSelect={onSelect} />
        )
      })}
      {hiddenCount > 0 ? (
        <button
          type="button"
          onClick={onShowAll}
          className="mt-0.5 rounded-md px-2 py-1 text-left text-[11px] text-muted-foreground transition-colors hover:bg-worktree-sidebar-foreground/6 hover:text-foreground"
        >
          {t('fourZone.showRemaining', 'Show remaining')} {hiddenCount}{' '}
          {t('fourZone.items', 'items…')}
        </button>
      ) : null}
    </div>
  )
})
