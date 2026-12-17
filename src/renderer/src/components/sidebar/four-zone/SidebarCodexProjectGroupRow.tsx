import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Trash2
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useTranslate } from '@/i18n/use-translate'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  CODEX_PROJECT_DRAG_MIME,
  decodeCodexProjectDragPayload,
  getActiveCodexProjectDrag,
  setActiveCodexProjectDrag,
  type CodexProjectGroupSection
} from './sidebar-codex-project-groups'
import { CODEX_THREAD_DRAG_MIME, CodexStatusDot } from './SidebarCodexThreadRow'

export function isSameHostProjectDragEvent(
  event: React.DragEvent,
  targetHostId: ExecutionHostId
): boolean {
  const types = event.dataTransfer.types
  if (!types.includes(CODEX_PROJECT_DRAG_MIME) || types.includes(CODEX_THREAD_DRAG_MIME)) {
    return false
  }
  const active = getActiveCodexProjectDrag()
  return !active || active.hostId === targetHostId
}

export const CodexProjectGroupRowItem = React.memo(function CodexProjectGroupRowItem({
  section,
  isExpanded,
  isFirst,
  isLast,
  onToggleExpand,
  onRenameGroup,
  onDeleteGroup,
  onMoveGroup,
  onDropProjectToGroup,
  onAddProjectToGroup,
  children
}: {
  section: CodexProjectGroupSection
  isExpanded: boolean
  isFirst: boolean
  isLast: boolean
  onToggleExpand: (collapseKey: string, currentlyExpanded: boolean) => void
  onRenameGroup: (hostId: ExecutionHostId, groupId: string, nextName: string) => void
  onDeleteGroup: (hostId: ExecutionHostId, groupId: string) => void
  onMoveGroup: (hostId: ExecutionHostId, groupId: string, offset: -1 | 1) => void
  onDropProjectToGroup: (hostId: ExecutionHostId, projectKey: string, groupId: string) => void
  onAddProjectToGroup?: (hostId: ExecutionHostId, groupId: string) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(section.group.name)
  const [dropActive, setDropActive] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const committedRef = useRef(false)

  useEffect(() => {
    if (renaming) {
      committedRef.current = false
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [renaming])

  const beginRename = () => {
    setDraftName(section.group.name)
    setRenaming(true)
  }

  const commitRename = () => {
    if (committedRef.current) {
      return
    }
    committedRef.current = true
    setRenaming(false)
    const trimmed = draftName.trim()
    if (trimmed && trimmed !== section.group.name) {
      onRenameGroup(section.hostId, section.group.id, trimmed)
    }
  }

  const cancelRename = () => {
    committedRef.current = true
    setRenaming(false)
    setDraftName(section.group.name)
  }

  const collapsedTitle =
    section.threadCount > 0
      ? t(
          'sidebar.codexProjectGroups.collapsedSummary',
          '{{projects}} projects · {{threads}} threads',
          {
            projects: section.projectCount,
            threads: section.threadCount
          }
        )
      : t('sidebar.codexProjectGroups.collapsedProjectsOnly', '{{projects}} projects', {
          projects: section.projectCount
        })
  const collapsedCountLabel =
    section.threadCount > 0
      ? `${section.projectCount}·${section.threadCount}`
      : String(section.projectCount)

  return (
    <div
      data-codex-project-group={section.group.id}
      className="flex flex-col"
      onDragOver={(event) => {
        if (!isSameHostProjectDragEvent(event, section.hostId)) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        if (!dropActive) {
          setDropActive(true)
        }
      }}
      onDragLeave={(event) => {
        if (dropActive && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropActive(false)
        }
      }}
      onDrop={(event) => {
        if (!isSameHostProjectDragEvent(event, section.hostId)) {
          return
        }
        const payload =
          decodeCodexProjectDragPayload(event.dataTransfer.getData(CODEX_PROJECT_DRAG_MIME)) ??
          getActiveCodexProjectDrag()
        setDropActive(false)
        setActiveCodexProjectDrag(null)
        if (payload && payload.hostId === section.hostId) {
          event.preventDefault()
          event.stopPropagation()
          onDropProjectToGroup(section.hostId, payload.projectKey, section.group.id)
        }
      }}
    >
      <ContextMenu onOpenChange={setMenuOpen}>
        <ContextMenuTrigger asChild>
          <div
            className={cn(
              'group flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] font-medium transition-colors duration-100',
              dropActive
                ? 'bg-primary/12 text-foreground ring-1 ring-primary/60'
                : !isExpanded && section.hasActiveProject
                  ? 'bg-worktree-sidebar-foreground/8 text-foreground'
                  : 'text-foreground/85 hover:bg-worktree-sidebar-foreground/6 hover:text-foreground'
            )}
          >
            {renaming ? (
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <Folder className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden />
                <input
                  ref={inputRef}
                  type="text"
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (isImeOwnedKeyboardEvent(event)) {
                      return
                    }
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      commitRename()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      cancelRename()
                    }
                  }}
                  aria-label={t('sidebar.codexProjectGroups.renameGroupAria', 'Edit group name')}
                  className="h-5 min-w-0 flex-1 rounded bg-background px-1.5 text-[12.5px] font-normal text-foreground ring-1 ring-ring outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onToggleExpand(section.collapseKey, isExpanded)}
                title={
                  !isExpanded ? `${section.group.name} (${collapsedTitle})` : section.group.name
                }
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
              >
                {isExpanded ? (
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
                ) : (
                  <ChevronRight
                    className="size-3.5 shrink-0 text-muted-foreground/70"
                    aria-hidden
                  />
                )}
                {isExpanded ? (
                  <FolderOpen className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
                ) : (
                  <Folder className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate">{section.group.name}</span>
              </button>
            )}

            {!renaming ? (
              <div className="flex shrink-0 items-center gap-1">
                {onAddProjectToGroup ? (
                  <button
                    type="button"
                    title={t(
                      'sidebar.codexProjectGroups.addProjectToGroup',
                      'Add project to group'
                    )}
                    aria-label={t(
                      'sidebar.codexProjectGroups.addProjectToGroup',
                      'Add project to group'
                    )}
                    onClick={(event) => {
                      event.stopPropagation()
                      onAddProjectToGroup(section.hostId, section.group.id)
                    }}
                    className="hidden size-5 items-center justify-center rounded text-muted-foreground/75 transition-colors hover:bg-worktree-sidebar-foreground/10 hover:text-foreground group-hover:inline-flex"
                  >
                    <Plus className="size-3" />
                  </button>
                ) : null}
                {!isExpanded && section.statusTone !== 'idle' ? (
                  <CodexStatusDot tone={section.statusTone} />
                ) : null}
                <span
                  title={!isExpanded ? collapsedTitle : undefined}
                  className="text-[10.5px] font-normal tabular-nums text-muted-foreground/60"
                >
                  {isExpanded ? section.projectCount : collapsedCountLabel}
                </span>
              </div>
            ) : null}
          </div>
        </ContextMenuTrigger>
        {menuOpen ? (
          <ContextMenuContent className="w-44">
            {onAddProjectToGroup ? (
              <>
                <ContextMenuItem
                  onSelect={() => onAddProjectToGroup(section.hostId, section.group.id)}
                >
                  <FolderPlus className="mr-2 size-3.5" />
                  {t('sidebar.codexProjectGroups.addProjectToGroup', 'Add project to group')}
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            ) : null}
            <ContextMenuItem onSelect={() => setTimeout(beginRename, 0)}>
              <Pencil className="mr-2 size-3.5" />
              {t('sidebar.codexProjectGroups.renameGroup', 'Rename group')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={isFirst}
              onSelect={() => onMoveGroup(section.hostId, section.group.id, -1)}
            >
              <ArrowUp className="mr-2 size-3.5" />
              {t('sidebar.codexProjectGroups.moveUp', 'Move up')}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={isLast}
              onSelect={() => onMoveGroup(section.hostId, section.group.id, 1)}
            >
              <ArrowDown className="mr-2 size-3.5" />
              {t('sidebar.codexProjectGroups.moveDown', 'Move down')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              variant="destructive"
              onSelect={() => onDeleteGroup(section.hostId, section.group.id)}
            >
              <Trash2 className="mr-2 size-3.5" />
              {t('sidebar.codexProjectGroups.deleteGroup', 'Delete group')}
            </ContextMenuItem>
          </ContextMenuContent>
        ) : null}
      </ContextMenu>

      {isExpanded ? (
        <div className="mt-0.5 mb-1 ml-2.5 flex flex-col gap-0.5 border-l border-worktree-sidebar-border/60 pl-1.5">
          {section.projectCount > 0 ? (
            children
          ) : (
            <div className="px-2 py-1 text-[11px] text-muted-foreground/60">
              {t(
                'sidebar.codexProjectGroups.emptyGroupHint',
                'Drop projects here or right-click a project to move'
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
})
