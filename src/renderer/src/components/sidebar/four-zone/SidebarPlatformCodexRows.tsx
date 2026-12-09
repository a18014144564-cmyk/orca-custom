import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  Folder,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Pencil,
  SquarePen
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useTranslate } from '@/i18n/use-translate'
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
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  formatCodexRelativeTime,
  type CodexProjectRow,
  type CodexRecentRow
} from './sidebar-codex-types'
import {
  CODEX_PROJECT_DRAG_MIME,
  encodeCodexProjectDragPayload,
  isLiveCodexThread,
  setActiveCodexProjectDrag,
  type CodexProjectGroup
} from './sidebar-codex-project-groups'
import {
  CODEX_THREAD_DRAG_MIME,
  CodexRecentRowItem,
  CodexStatusDot,
  CodexThreadRowItem
} from './SidebarCodexThreadRow'
import { useDesktopProjectVaultSync } from './sidebar-codex-vault-sync'

export { CodexRecentRowItem, CodexStatusDot }

const INITIAL_PROJECT_THREADS = 3

export const CodexProjectRowItem = React.memo(function CodexProjectRowItem({
  project,
  allProjects,
  hostGroups,
  currentGroupId,
  movedThreadKeys,
  isExpanded,
  onlyActive,
  reopeningThreadKey,
  onToggleExpand,
  onActivateWorktree,
  onSelectThread,
  onCreateWorkspace,
  onRenameProject,
  onMoveThread,
  onResetThreadMove,
  onDismissArchivedThread,
  onAssignToGroup,
  onUnassignFromGroup,
  onRequestCreateGroupForProject
}: {
  project: CodexProjectRow
  allProjects: readonly CodexProjectRow[]
  hostGroups: readonly CodexProjectGroup[]
  currentGroupId: string | null
  movedThreadKeys: Readonly<Record<string, string>>
  isExpanded: boolean
  onlyActive: boolean
  reopeningThreadKey: string | null
  onToggleExpand: (projectKey: string, currentlyExpanded: boolean) => void
  onActivateWorktree: (worktreeId: string, hostId: ExecutionHostId) => void
  onSelectThread: (item: CodexRecentRow) => void
  onCreateWorkspace: (project: CodexProjectRow) => void
  onRenameProject: (project: CodexProjectRow, nextName: string) => void | Promise<void>
  onMoveThread: (threadKey: string, targetProjectKey: string) => void
  onResetThreadMove: (threadKey: string) => void
  onDismissArchivedThread: (threadKey: string) => void
  onAssignToGroup: (hostId: ExecutionHostId, projectKey: string, groupId: string) => void
  onUnassignFromGroup: (hostId: ExecutionHostId, projectKey: string) => void
  onRequestCreateGroupForProject: (hostId: ExecutionHostId, projectKey: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [showAllThreads, setShowAllThreads] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(project.name)
  const [dropActive, setDropActive] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  useDesktopProjectVaultSync(project, isExpanded && !onlyActive)

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [renaming])

  const beginRename = () => {
    setDraftName(project.name)
    setRenaming(true)
  }
  const commitRename = () => {
    setRenaming(false)
    const trimmed = draftName.trim()
    if (trimmed && trimmed !== project.name) {
      void onRenameProject(project, trimmed)
    }
  }
  const cancelRename = () => {
    setRenaming(false)
    setDraftName(project.name)
  }

  const filteredThreads = onlyActive ? project.threads.filter(isLiveCodexThread) : project.threads
  const threadWorktreeIds = new Set(filteredThreads.map((t) => t.worktreeId))
  const extraWorktrees =
    project.worktrees.length > 1
      ? project.worktrees.filter(
          (wt) =>
            !threadWorktreeIds.has(wt.id) &&
            (!onlyActive || wt.statusTone !== 'idle' || wt.isActive)
        )
      : []

  const hasChildren = filteredThreads.length > 0 || extraWorktrees.length > 0
  const childrenVisible = hasChildren && isExpanded
  const visibleThreads = showAllThreads
    ? filteredThreads
    : filteredThreads.slice(0, INITIAL_PROJECT_THREADS)
  const hiddenThreadCount = filteredThreads.length - visibleThreads.length
  const collapsedChildCount = filteredThreads.length + extraWorktrees.length

  const hasActiveChild =
    childrenVisible &&
    (visibleThreads.some((t) => t.isActive) || extraWorktrees.some((wt) => wt.isActive))
  const highlightProjectRow = project.isActive && !hasActiveChild

  return (
    <div
      className="flex flex-col"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(CODEX_THREAD_DRAG_MIME)) {
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        if (!dropActive) {
          setDropActive(true)
        }
      }}
      onDragLeave={() => {
        if (dropActive) {
          setDropActive(false)
        }
      }}
      onDrop={(event) => {
        const threadKey = event.dataTransfer.getData(CODEX_THREAD_DRAG_MIME)
        setDropActive(false)
        if (threadKey) {
          event.preventDefault()
          onMoveThread(threadKey, project.key)
        }
      }}
    >
      <ContextMenu onOpenChange={setMenuOpen}>
        <ContextMenuTrigger asChild>
          <div
            draggable={!renaming}
            onDragStart={(event) => {
              if (renaming) {
                event.preventDefault()
                return
              }
              event.stopPropagation()
              const payload = { projectKey: project.key, hostId: project.hostId }
              setActiveCodexProjectDrag(payload)
              event.dataTransfer.setData(
                CODEX_PROJECT_DRAG_MIME,
                encodeCodexProjectDragPayload(payload)
              )
              event.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => {
              setActiveCodexProjectDrag(null)
            }}
            className={cn(
              'group flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors duration-100',
              dropActive
                ? 'bg-primary/12 text-foreground ring-1 ring-primary/60'
                : highlightProjectRow
                  ? 'bg-worktree-sidebar-foreground/10 font-medium text-foreground'
                  : hasActiveChild
                    ? 'font-medium text-foreground/90 hover:bg-worktree-sidebar-foreground/6'
                    : 'text-foreground/78 hover:bg-worktree-sidebar-foreground/6 hover:text-foreground'
            )}
          >
            {renaming ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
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
                  aria-label="修改项目名称"
                  className="h-5 min-w-0 flex-1 rounded bg-background px-1.5 text-[13px] font-normal text-foreground ring-1 ring-ring outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (hasChildren) {
                    onToggleExpand(project.key, isExpanded)
                  } else {
                    onActivateWorktree(project.primaryWorktree.id, project.primaryWorktree.hostId)
                  }
                }}
                className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none"
              >
                {childrenVisible ? (
                  <FolderOpen className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden />
                ) : (
                  <Folder className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
              </button>
            )}

            {!renaming ? (
              <div className="flex shrink-0 items-center gap-1">
                {!childrenVisible && project.statusTone !== 'idle' ? (
                  <CodexStatusDot tone={project.statusTone} />
                ) : null}
                {!childrenVisible && collapsedChildCount > 0 ? (
                  <span className="text-[10.5px] tabular-nums text-muted-foreground/55 group-hover:hidden">
                    {collapsedChildCount}
                  </span>
                ) : null}
                <button
                  type="button"
                  title={`在 ${project.name} 新建对话`}
                  aria-label={`在 ${project.name} 中新建对话`}
                  onClick={(event) => {
                    event.stopPropagation()
                    onCreateWorkspace(project)
                  }}
                  className="hidden size-5 items-center justify-center rounded text-muted-foreground hover:bg-worktree-sidebar-foreground/10 hover:text-foreground group-hover:flex focus-visible:flex"
                >
                  <SquarePen className="size-3" />
                </button>
              </div>
            ) : null}
          </div>
        </ContextMenuTrigger>
        {menuOpen ? (
          <ContextMenuContent className="w-44">
            <ContextMenuItem onSelect={() => setTimeout(beginRename, 0)}>
              <Pencil className="mr-2 size-3.5" />
              重命名项目
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => onCreateWorkspace(project)}>
              <SquarePen className="mr-2 size-3.5" />
              新建对话 / 工作区
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <FolderInput className="mr-2 size-3.5" />
                {t('sidebar.codexProjectGroups.moveToGroup', 'Move to group')}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="scrollbar-sleek max-h-64 w-48 overflow-y-auto">
                {hostGroups.map((group) => {
                  const isCurrent = currentGroupId === group.id
                  return (
                    <ContextMenuItem
                      key={group.id}
                      disabled={isCurrent}
                      onSelect={() => onAssignToGroup(project.hostId, project.key, group.id)}
                    >
                      {isCurrent ? (
                        <Check className="mr-2 size-3.5 shrink-0 text-primary" />
                      ) : (
                        <Folder className="mr-2 size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate">{group.name}</span>
                    </ContextMenuItem>
                  )
                })}
                {hostGroups.length > 0 ? <ContextMenuSeparator /> : null}
                <ContextMenuItem
                  onSelect={() =>
                    setTimeout(() => onRequestCreateGroupForProject(project.hostId, project.key), 0)
                  }
                >
                  <FolderPlus className="mr-2 size-3.5 shrink-0" />
                  {t('sidebar.codexProjectGroups.newGroupAndMove', 'New group…')}
                </ContextMenuItem>
                {currentGroupId ? (
                  <>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      onSelect={() => onUnassignFromGroup(project.hostId, project.key)}
                    >
                      <FolderMinus className="mr-2 size-3.5 shrink-0" />
                      {t('sidebar.codexProjectGroups.removeFromGroup', 'Remove from group')}
                    </ContextMenuItem>
                  </>
                ) : null}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() =>
                onActivateWorktree(project.primaryWorktree.id, project.primaryWorktree.hostId)
              }
            >
              <FolderOpen className="mr-2 size-3.5" />
              打开工作区
            </ContextMenuItem>
          </ContextMenuContent>
        ) : null}
      </ContextMenu>

      {childrenVisible ? (
        <div className="mt-0.5 mb-1 flex flex-col gap-0.5 pl-4">
          {visibleThreads.map((thread) => (
            <CodexThreadRowItem
              key={thread.key}
              thread={thread}
              projectKey={project.key}
              allProjects={allProjects}
              isMoved={thread.key in movedThreadKeys}
              isReopening={reopeningThreadKey === thread.key}
              onSelectThread={onSelectThread}
              onMoveThread={onMoveThread}
              onResetThreadMove={onResetThreadMove}
              onDismissArchivedThread={onDismissArchivedThread}
            />
          ))}

          {extraWorktrees.map((wt) => {
            const relTime = formatCodexRelativeTime(wt.lastActivityAt)
            return (
              <button
                key={wt.id}
                type="button"
                onClick={() => onActivateWorktree(wt.id, wt.hostId)}
                className={cn(
                  'flex h-7 items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors duration-100',
                  wt.isActive
                    ? 'bg-worktree-sidebar-foreground/10 font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-worktree-sidebar-foreground/6 hover:text-foreground'
                )}
              >
                <GitBranch className="size-3 shrink-0 opacity-55" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{wt.label}</span>
                {wt.statusTone !== 'idle' ? <CodexStatusDot tone={wt.statusTone} /> : null}
                {relTime ? (
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/60">
                    {relTime}
                  </span>
                ) : null}
              </button>
            )
          })}

          {hiddenThreadCount > 0 ? (
            <button
              type="button"
              onClick={() => setShowAllThreads(true)}
              className="mt-0.5 rounded-md px-2 py-1 pl-6 text-left text-[11px] text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/6 hover:text-foreground"
            >
              展开全部 ({filteredThreads.length} · 还有 {hiddenThreadCount} 条)
            </button>
          ) : showAllThreads && filteredThreads.length > INITIAL_PROJECT_THREADS ? (
            <button
              type="button"
              onClick={() => setShowAllThreads(false)}
              className="mt-0.5 rounded-md px-2 py-1 pl-6 text-left text-[11px] text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/6 hover:text-foreground"
            >
              收起历史
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
})
