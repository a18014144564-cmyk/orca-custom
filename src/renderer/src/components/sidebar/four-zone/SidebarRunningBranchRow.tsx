import { useTranslate } from '@/i18n/use-translate'
import React, { useEffect, useRef, useState } from 'react'
import { Pencil, Pin, X } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { SidebarRunningSwipeRow } from './SidebarRunningSwipeRow'
import { formatDesktopRunningAge, type DesktopRunningWindowItem } from './sidebar-running-windows'

export const SidebarRunningBranchRow = React.memo(function SidebarRunningBranchRow({
  item,
  now,
  selected,
  onPrewarm,
  onSelect,
  onTogglePin,
  onDismiss,
  onRenameWindow
}: {
  item: DesktopRunningWindowItem
  now: number
  selected: boolean
  onPrewarm?: (item: DesktopRunningWindowItem) => void
  onSelect: (item: DesktopRunningWindowItem) => void
  onTogglePin: (item: DesktopRunningWindowItem) => void
  onDismiss: (item: DesktopRunningWindowItem) => void
  onRenameWindow: (item: DesktopRunningWindowItem, nextName: string) => void
}): React.JSX.Element {
  const t = useTranslate()

  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [renaming])

  const windowRenamable = item.thread !== undefined

  const commitRename = () => {
    setRenaming(false)
    const trimmed = draftName.trim()
    if (trimmed && trimmed !== item.title) {
      onRenameWindow(item, trimmed)
    }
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

  const rowBody = (
    <div
      role="button"
      tabIndex={0}
      onPointerDown={() => {
        if (!renaming) {
          onPrewarm?.(item)
        }
      }}
      onClick={() => {
        if (!renaming) {
          onSelect(item)
        }
      }}
      onKeyDown={(e) => {
        if (renaming) {
          return
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(item)
        }
      }}
      className={cn(
        "group relative flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring before:pointer-events-none before:absolute before:-left-3.5 before:top-1/2 before:h-[1.5px] before:w-3 before:bg-foreground/15 before:content-['']",
        selected
          ? 'border-ring/50 bg-worktree-sidebar-accent shadow-2xs'
          : item.pinned
            ? 'border-blue-500/35 bg-blue-500/[0.04] hover:bg-blue-500/[0.08]'
            : 'border-foreground/[0.07] bg-foreground/[0.02] hover:bg-foreground/[0.055]'
      )}
    >
      <div className="min-w-0 flex-1">
        {renaming ? (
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
                setRenaming(false)
              }
            }}
            aria-label={t('fourZone.renameSubtab', 'Rename subtab')}
            className="h-5 w-full rounded bg-background px-1.5 text-[11.5px] font-medium text-foreground ring-1 ring-ring outline-none"
          />
        ) : (
          <>
            <div
              className={cn(
                'truncate text-[11.5px] text-foreground',
                (item.unread || item.status !== 'idle') && 'font-medium'
              )}
            >
              {item.title}
            </div>
            <div
              className={cn(
                'text-[10.5px] text-muted-foreground',
                item.question && item.question !== item.title && item.status === 'attention'
                  ? 'line-clamp-2 leading-snug text-foreground/75'
                  : 'truncate',
                item.question && item.question !== item.title && item.status !== 'attention'
                  ? 'text-foreground/70'
                  : null
              )}
            >
              {item.question && item.question !== item.title
                ? item.question
                : item.kind === 'bot'
                  ? t('fourZone.subtabs', 'subtabs')
                  : t('fourZone.tabsInThisWorkspace', 'Tabs in this workspace')}
            </div>
          </>
        )}
      </div>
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
          title={item.pinned ? t('fourZone.unpin', 'Unpin') : t('fourZone.pinSubtab', 'Pin subtab')}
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
    </div>
  )

  const clearable = item.status === 'idle' && !item.pinned && !renaming

  return (
    <ContextMenu onOpenChange={setMenuOpen}>
      <ContextMenuTrigger asChild>
        <SidebarRunningSwipeRow
          enabled={clearable}
          onDismiss={() => onDismiss(item)}
          className="rounded-md"
        >
          {rowBody}
        </SidebarRunningSwipeRow>
      </ContextMenuTrigger>
      {menuOpen ? (
        <ContextMenuContent className="w-40">
          <ContextMenuItem onSelect={() => onTogglePin(item)}>
            <Pin className="mr-2 size-3.5" />
            {item.pinned ? t('fourZone.unpin', 'Unpin') : t('fourZone.pinSubtab', 'Pin subtab')}
          </ContextMenuItem>
          {windowRenamable ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onSelect={() =>
                  setTimeout(() => {
                    setDraftName(item.title)
                    setRenaming(true)
                  }, 0)
                }
              >
                <Pencil className="mr-2 size-3.5" />
                {t('fourZone.renameWindow', 'Rename window')}
              </ContextMenuItem>
            </>
          ) : null}
          {item.status === 'idle' && !item.pinned ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onDismiss(item)}>
                <X className="mr-2 size-3.5" />
                {t('fourZone.hideFromList', 'Hide from list')}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  )
})
