import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, FolderMinus, FolderPlus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useTranslate } from '@/i18n/use-translate'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { CodexHostGroupInfo } from './sidebar-codex-host-groups'
import type { CodexProjectRow } from './sidebar-codex-types'
import { resolveCodexProjectGroupExpanded } from './sidebar-codex-collapse-state'
import {
  CODEX_PROJECT_DRAG_MIME,
  decodeCodexProjectDragPayload,
  getActiveCodexProjectDrag,
  setActiveCodexProjectDrag,
  type CodexHostGroupedProjects,
  type CodexHostProjectGroupConfig
} from './sidebar-codex-project-groups'
import { CodexProjectGroupRowItem, isSameHostProjectDragEvent } from './SidebarCodexProjectGroupRow'

const HOST_SECTION_STYLE: React.CSSProperties = { contain: 'layout style' }

export type CodexCreatingGroupTarget = Readonly<{
  hostId: ExecutionHostId
  assignProjectKey: string | null
}>

const CodexNewProjectGroupInput = React.memo(function CodexNewProjectGroupInput({
  onCommit,
  onCancel
}: {
  onCommit: (name: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [name, setName] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const finish = (shouldCommit: boolean) => {
    if (doneRef.current) {
      return
    }
    doneRef.current = true
    const trimmed = name.trim()
    if (shouldCommit && trimmed) {
      onCommit(trimmed)
    } else {
      onCancel()
    }
  }

  return (
    <div className="flex h-7 items-center gap-1.5 rounded-md bg-worktree-sidebar-foreground/6 px-1.5">
      <FolderPlus className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
      <input
        ref={inputRef}
        type="text"
        value={name}
        placeholder={t('sidebar.codexProjectGroups.groupNamePlaceholder', 'Group name…')}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (isImeOwnedKeyboardEvent(event)) {
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            finish(false)
          }
        }}
        aria-label={t('sidebar.codexProjectGroups.newGroup', 'New group')}
        className="h-5 min-w-0 flex-1 rounded bg-background px-1.5 text-[12.5px] font-normal text-foreground ring-1 ring-ring outline-none"
      />
    </div>
  )
})

const CodexUngroupedDropZone = React.memo(function CodexUngroupedDropZone({
  hostId,
  hasGroups,
  ungroupedCount,
  onDropUngroup,
  children
}: {
  hostId: ExecutionHostId
  hasGroups: boolean
  ungroupedCount: number
  onDropUngroup: (hostId: ExecutionHostId, projectKey: string) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [dropActive, setDropActive] = useState(false)

  if (!hasGroups) {
    return <div className="flex flex-col gap-0.5">{children}</div>
  }

  return (
    <div
      data-codex-ungrouped-zone={hostId}
      className={cn(
        'flex flex-col gap-0.5 rounded-md transition-colors duration-100',
        dropActive && 'bg-primary/10 ring-1 ring-primary/50',
        ungroupedCount === 0 && 'min-h-6 justify-center'
      )}
      onDragOver={(event) => {
        if (!isSameHostProjectDragEvent(event, hostId)) {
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
        if (!isSameHostProjectDragEvent(event, hostId)) {
          return
        }
        const payload =
          decodeCodexProjectDragPayload(event.dataTransfer.getData(CODEX_PROJECT_DRAG_MIME)) ??
          getActiveCodexProjectDrag()
        setDropActive(false)
        setActiveCodexProjectDrag(null)
        if (payload && payload.hostId === hostId) {
          event.preventDefault()
          event.stopPropagation()
          onDropUngroup(hostId, payload.projectKey)
        }
      }}
    >
      {children}
      {dropActive && ungroupedCount === 0 ? (
        <div className="px-2 py-1 text-[11px] text-primary">
          {t('sidebar.codexProjectGroups.dropToUngroupHint', 'Drop here to remove from group')}
        </div>
      ) : null}
    </div>
  )
})

export const CodexHostGroupedProjectsBody = React.memo(function CodexHostGroupedProjectsBody({
  grouped,
  hostConfig,
  groupExpandOverrides,
  isCreatingGroup,
  renderProjectRow,
  onToggleGroupExpand,
  onRenameGroup,
  onDeleteGroup,
  onMoveGroup,
  onAssignProjectToGroup,
  onUnassignProjectFromGroup,
  onAddProjectToGroup,
  onCommitNewGroup,
  onCancelNewGroup
}: {
  grouped: CodexHostGroupedProjects
  hostConfig: CodexHostProjectGroupConfig
  groupExpandOverrides: Readonly<Record<string, boolean>>
  isCreatingGroup: boolean
  renderProjectRow: (project: CodexProjectRow, currentGroupId: string | null) => React.ReactNode
  onToggleGroupExpand: (collapseKey: string, currentlyExpanded: boolean) => void
  onRenameGroup: (hostId: ExecutionHostId, groupId: string, nextName: string) => void
  onDeleteGroup: (hostId: ExecutionHostId, groupId: string) => void
  onMoveGroup: (hostId: ExecutionHostId, groupId: string, offset: -1 | 1) => void
  onAssignProjectToGroup: (hostId: ExecutionHostId, projectKey: string, groupId: string) => void
  onUnassignProjectFromGroup: (hostId: ExecutionHostId, projectKey: string) => void
  onAddProjectToGroup?: (hostId: ExecutionHostId, groupId: string) => void
  onCommitNewGroup: (name: string) => void
  onCancelNewGroup: () => void
}): React.JSX.Element {
  const totalGroups = hostConfig.groups.length
  const groupIndexById = new Map(hostConfig.groups.map((group, idx) => [group.id, idx]))

  return (
    <div className="flex flex-col gap-0.5">
      {isCreatingGroup ? (
        <CodexNewProjectGroupInput onCommit={onCommitNewGroup} onCancel={onCancelNewGroup} />
      ) : null}

      {grouped.groups.map((section) => {
        const orderIndex = groupIndexById.get(section.group.id) ?? 0
        return (
          <CodexProjectGroupRowItem
            key={section.group.id}
            section={section}
            isExpanded={resolveCodexProjectGroupExpanded(section.collapseKey, groupExpandOverrides)}
            isFirst={orderIndex <= 0}
            isLast={orderIndex >= totalGroups - 1}
            onToggleExpand={onToggleGroupExpand}
            onRenameGroup={onRenameGroup}
            onDeleteGroup={onDeleteGroup}
            onMoveGroup={onMoveGroup}
            onDropProjectToGroup={onAssignProjectToGroup}
            onAddProjectToGroup={onAddProjectToGroup}
          >
            {section.projects.map((project) => renderProjectRow(project, section.group.id))}
          </CodexProjectGroupRowItem>
        )
      })}

      <CodexUngroupedDropZone
        hostId={grouped.hostId}
        hasGroups={totalGroups > 0}
        ungroupedCount={grouped.ungroupedProjects.length}
        onDropUngroup={onUnassignProjectFromGroup}
      >
        {grouped.ungroupedProjects.map((project) => renderProjectRow(project, null))}
      </CodexUngroupedDropZone>
    </div>
  )
})

export const CodexHostSectionView = React.memo(function CodexHostSectionView({
  host,
  projectCount,
  hasGroups = false,
  hostCollapsed,
  onToggleHostCollapsed,
  onRequestCreateGroup,
  onClearHostGroups,
  children
}: {
  host: CodexHostGroupInfo
  projectCount: number
  hasGroups?: boolean
  hostCollapsed: boolean
  onToggleHostCollapsed: (hostId: ExecutionHostId) => void
  onRequestCreateGroup: (hostId: ExecutionHostId) => void
  onClearHostGroups?: (hostId: ExecutionHostId) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const dotClass =
    host.health === 'local' || host.health === 'available'
      ? 'bg-emerald-500'
      : host.health === 'connecting' || host.health === 'waking' || host.health === 'provisioning'
        ? 'bg-agent-working'
        : 'bg-muted-foreground/45'
  const createLabel = t('sidebar.codexProjectGroups.newGroupOnHost', 'New group on {{host}}', {
    host: host.label
  })

  return (
    <div style={HOST_SECTION_STYLE} className="flex flex-col gap-0.5">
      <ContextMenu onOpenChange={setMenuOpen}>
        <ContextMenuTrigger asChild>
          <div className="group flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] font-semibold text-foreground/85 transition-colors hover:bg-worktree-sidebar-foreground/6 hover:text-foreground">
            <button
              type="button"
              onClick={() => onToggleHostCollapsed(host.hostId)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
            >
              {hostCollapsed ? (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/75" />
              ) : (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground/75" />
              )}
              <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dotClass)} />
              <span className="min-w-0 truncate">{host.label}</span>
              <span className="shrink-0 rounded bg-worktree-sidebar-foreground/6 px-1 py-0.5 text-[10px] leading-none font-medium text-muted-foreground">
                {host.tag}
              </span>
            </button>
            <button
              type="button"
              title={createLabel}
              aria-label={createLabel}
              onClick={(event) => {
                event.stopPropagation()
                onRequestCreateGroup(host.hostId)
              }}
              className="hidden size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-worktree-sidebar-foreground/10 hover:text-foreground group-hover:flex focus-visible:flex"
            >
              <FolderPlus className="size-3" />
            </button>
            <span className="shrink-0 text-[10.5px] font-normal tabular-nums text-muted-foreground/65 group-hover:hidden">
              {projectCount}
            </span>
          </div>
        </ContextMenuTrigger>
        {menuOpen ? (
          <ContextMenuContent className="w-52">
            <ContextMenuItem
              onSelect={() => setTimeout(() => onRequestCreateGroup(host.hostId), 0)}
            >
              <FolderPlus className="mr-2 size-3.5" />
              {createLabel}
            </ContextMenuItem>
            {hasGroups && onClearHostGroups ? (
              <ContextMenuItem onSelect={() => setTimeout(() => onClearHostGroups(host.hostId), 0)}>
                <FolderMinus className="mr-2 size-3.5" />
                {t('sidebar.codexProjectGroups.clearAllGroups', 'Ungroup all projects')}
              </ContextMenuItem>
            ) : null}
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
      {!hostCollapsed ? (
        <div className="ml-2.5 flex flex-col gap-0.5 border-l border-worktree-sidebar-border/70 pl-2">
          {children}
        </div>
      ) : null}
    </div>
  )
})
