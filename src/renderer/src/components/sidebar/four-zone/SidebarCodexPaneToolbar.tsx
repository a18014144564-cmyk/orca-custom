import { BoundedHostListRows } from '@/components/host-picker/BoundedHostListRows'
import React from 'react'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FolderMinus,
  FolderPlus,
  FolderTree,
  LayoutList,
  Plus,
  SlidersHorizontal
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { CodexHostGroupInfo } from './sidebar-codex-host-groups'
import type { CodexViewMode } from './sidebar-codex-collapse-state'

const EMPTY_HOST_CHOICES: readonly CodexHostGroupInfo[] = []

export const SidebarCodexPaneToolbar = React.memo(function SidebarCodexPaneToolbar({
  viewMode,
  onlyActive,
  hasCollapsibleItems,
  anyCollapsibleExpanded,
  toolbarHostChoices,
  singleToolbarHostId,
  clearableHostChoices = EMPTY_HOST_CHOICES,
  onRequestCreateGroup,
  onClearHostGroups,
  onToggleExpandAll,
  onToggleViewMode,
  onToggleOnlyActive,
  onSwitchClassicList
}: {
  viewMode: CodexViewMode
  onlyActive: boolean
  hasCollapsibleItems: boolean
  anyCollapsibleExpanded: boolean
  toolbarHostChoices: readonly CodexHostGroupInfo[]
  singleToolbarHostId: ExecutionHostId
  clearableHostChoices?: readonly CodexHostGroupInfo[]
  onRequestCreateGroup: (hostId: ExecutionHostId) => void
  onClearHostGroups?: (hostId: ExecutionHostId) => void
  onToggleExpandAll: () => void
  onToggleViewMode: () => void
  onToggleOnlyActive: () => void
  onSwitchClassicList?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const newGroupLabel = t('sidebar.codexProjectGroups.newGroup', 'New group')
  const clearGroupsLabel = t('sidebar.codexProjectGroups.clearAllGroups', 'Ungroup all projects')

  return (
    <div className="mt-0.5 mb-1 flex items-center justify-between px-2 py-1">
      <span className="text-[11px] font-medium text-muted-foreground/85">
        {viewMode === 'tree'
          ? t('fourZone.projectDirectory', 'Project directory')
          : t('fourZone.recentTasks', 'Recent tasks')}
      </span>

      <div className="flex items-center gap-0.5">
        {viewMode === 'tree' ? (
          toolbarHostChoices.length > 1 ? (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={newGroupLabel}
                      className="flex size-5 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
                    >
                      <FolderPlus className="size-3" />
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {newGroupLabel}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-48">
                <BoundedHostListRows
                  rows={toolbarHostChoices}
                  identify={(host) => ({ id: host.hostId, label: host.label })}
                  inMenu
                >
                  {(host) => (
                    <DropdownMenuItem
                      key={host.hostId}
                      onSelect={() => onRequestCreateGroup(host.hostId)}
                    >
                      <FolderPlus className="mr-2 size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{host.label}</span>
                      <span className="ml-1 shrink-0 rounded bg-worktree-sidebar-foreground/6 px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                        {host.tag}
                      </span>
                    </DropdownMenuItem>
                  )}
                </BoundedHostListRows>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={newGroupLabel}
                  onClick={() => onRequestCreateGroup(singleToolbarHostId)}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
                >
                  <FolderPlus className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {newGroupLabel}
              </TooltipContent>
            </Tooltip>
          )
        ) : null}

        {viewMode === 'tree' && onClearHostGroups && clearableHostChoices.length > 0 ? (
          clearableHostChoices.length > 1 ? (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={clearGroupsLabel}
                      className="flex size-5 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
                    >
                      <FolderMinus className="size-3" />
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {clearGroupsLabel}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-52">
                <BoundedHostListRows
                  rows={clearableHostChoices}
                  identify={(host) => ({ id: host.hostId, label: host.label })}
                  inMenu
                >
                  {(host) => (
                    <DropdownMenuItem
                      key={host.hostId}
                      onSelect={() => onClearHostGroups(host.hostId)}
                    >
                      <FolderMinus className="mr-2 size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{host.label}</span>
                      <span className="ml-1 shrink-0 rounded bg-worktree-sidebar-foreground/6 px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                        {host.tag}
                      </span>
                    </DropdownMenuItem>
                  )}
                </BoundedHostListRows>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={clearGroupsLabel}
                  onClick={() => onClearHostGroups(clearableHostChoices[0]!.hostId)}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
                >
                  <FolderMinus className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {clearGroupsLabel}
              </TooltipContent>
            </Tooltip>
          )
        ) : null}

        {viewMode === 'tree' && hasCollapsibleItems ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={
                  anyCollapsibleExpanded
                    ? t('fourZone.collapseAllProjects', 'Collapse all projects')
                    : t('fourZone.expandAllProjects', 'Expand all projects')
                }
                onClick={onToggleExpandAll}
                className="flex size-5 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
              >
                {anyCollapsibleExpanded ? (
                  <ChevronsDownUp className="size-3" />
                ) : (
                  <ChevronsUpDown className="size-3" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {anyCollapsibleExpanded
                ? t('fourZone.collapseAllProjects', 'Collapse all projects')
                : t('fourZone.expandAllProjects', 'Expand all projects')}
            </TooltipContent>
          </Tooltip>
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={
                viewMode === 'tree'
                  ? t('fourZone.switchToRecentTasks', 'Switch to recent tasks')
                  : t('fourZone.switchToProjectDirectory', 'Switch to project directory')
              }
              onClick={onToggleViewMode}
              className="flex size-5 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
            >
              {viewMode === 'tree' ? (
                <Clock className="size-3" />
              ) : (
                <FolderTree className="size-3" />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {viewMode === 'tree'
              ? t('fourZone.viewRecentTasks', 'View recent tasks')
              : t('fourZone.viewProjectDirectory', 'View project directory')}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={
                onlyActive
                  ? t('fourZone.showAll', 'Show all')
                  : t('fourZone.activeOnly', 'Active only')
              }
              aria-pressed={onlyActive}
              onClick={onToggleOnlyActive}
              className={cn(
                'flex size-5 items-center justify-center rounded transition-colors',
                onlyActive
                  ? 'bg-worktree-sidebar-foreground/12 text-foreground'
                  : 'text-muted-foreground/80 hover:bg-worktree-sidebar-foreground/8 hover:text-foreground'
              )}
            >
              <SlidersHorizontal className="size-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {onlyActive
              ? t(
                  'fourZone.showingActiveChatsOnlyClickToShowAll',
                  'Showing active chats only. Click to show all.'
                )
              : t('fourZone.showOnlyActiveChats', 'Show only active chats')}
          </TooltipContent>
        </Tooltip>

        {onSwitchClassicList ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={t('fourZone.switchToClassicCards', 'Switch to classic cards')}
                onClick={onSwitchClassicList}
                className="flex size-5 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
              >
                <LayoutList className="size-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {t('fourZone.switchToClassicCards', 'Switch to classic cards')}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </div>
  )
})

export const SidebarCodexEmptyState = React.memo(function SidebarCodexEmptyState({
  emptyStateMessage,
  onAddProject
}: {
  emptyStateMessage?: string
  onAddProject: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {emptyStateMessage ?? t('fourZone.noHostWorkspaces', 'No host workspaces')}
      </p>
      <button
        type="button"
        onClick={onAddProject}
        className="mt-3 inline-flex items-center gap-1 rounded-md border border-worktree-sidebar-border px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-worktree-sidebar-foreground/6"
      >
        <Plus className="size-3.5" />
        {t('fourZone.addProject', 'Add project')}
      </button>
    </div>
  )
})
