import { useTranslate } from '@/i18n/use-translate'
import { BoundedHostListRows } from '@/components/host-picker/BoundedHostListRows'
import React, { useCallback, useMemo, useState } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store/index'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { resolveDefaultAgentForWorktreeNewTab } from '@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts'
import { createActivityThreadActions } from '@/components/activity/thread-list/activity-thread-actions'
import { launchAgentTabShortcut } from '@/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch'
import { readNewAgentTabDefault } from '@/components/terminal/keyboard-shortcuts/terminal-agent-tab-shortcut'
import { openHeaderCreateComposer } from '../worktree-list/rows/header-create-workspace-target'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { CodexProjectRow, CodexRecentRow } from './sidebar-codex-model'
import {
  ensureCodexExpanded,
  resolveCodexProjectExpanded,
  setCodexAllProjectsExpanded,
  setCodexViewMode,
  toggleCodexHostCollapsed,
  toggleCodexOnlyActive,
  toggleCodexProjectExpanded,
  toggleCodexProjectGroupExpanded,
  useCodexCollapseState
} from './sidebar-codex-collapse-state'
import {
  assignCodexProjectToGroup,
  clearCodexProjectGroupsForHost,
  createCodexProjectGroup,
  deleteCodexProjectGroup,
  getHostProjectGroupConfig,
  moveCodexProjectGroup,
  renameCodexProjectGroup,
  unassignCodexProjectFromGroup,
  useCodexProjectGroups,
  type CodexHostGroupedProjects,
  type CodexHostProjectGroupConfig
} from './sidebar-codex-project-groups'
import { useCodexArchivedThreads } from './sidebar-codex-thread-archive'
import { reopenArchivedCodexThread } from './sidebar-codex-reopen'
import {
  moveCodexThreadToProject,
  resetCodexThreadProject,
  useCodexThreadProjectMap
} from './sidebar-codex-thread-moves'
import { CodexProjectRowItem } from './SidebarPlatformCodexRows'
import { CodexRecentListView } from './SidebarCodexThreadRow'
import {
  CodexHostGroupedProjectsBody,
  CodexHostSectionView,
  type CodexCreatingGroupTarget
} from './SidebarCodexHostProjectsList'
import { SidebarCodexEmptyState, SidebarCodexPaneToolbar } from './SidebarCodexPaneToolbar'
import { CodexClearGroupsConfirmDialog } from './CodexClearGroupsConfirmDialog'
import { useCodexAddProjectToGroup } from './use-codex-add-project-to-group'
import { useSidebarCodexPaneModel } from './use-sidebar-codex-pane-model'
import { useRemoteCodexProjectGroups } from './use-remote-codex-project-groups'

const INITIAL_RECENT_LIMIT = 24
const NO_MARK_ALL_READ_THREADS = (): [] => []

type SidebarPlatformCodexPaneProps = {
  hostIds: readonly ExecutionHostId[]
  alwaysGroupByHost?: boolean
  emptyStateMessage?: string
  onWorktreeClick?: () => void
  onSwitchClassicList?: () => void
}

export const SidebarPlatformCodexPane = React.memo(function SidebarPlatformCodexPane({
  hostIds,
  alwaysGroupByHost = false,
  emptyStateMessage,
  onWorktreeClick,
  onSwitchClassicList
}: SidebarPlatformCodexPaneProps): React.JSX.Element {
  const t = useTranslate()

  const { openModal, updateRepo, updateFolderWorkspace, acknowledgeAgents, unacknowledgeAgents } =
    appStoreActions

  const { viewMode, projectExpandOverrides, groupExpandOverrides, collapsedHosts, onlyActive } =
    useCodexCollapseState()
  const projectGroupsState = useCodexProjectGroups()
  useRemoteCodexProjectGroups(hostIds)
  const [showAllRecent, setShowAllRecent] = useState(false)
  const [selectedPaneKey, setSelectedPaneKey] = useState<string | null>(null)
  const [reopeningThreadKey, setReopeningThreadKey] = useState<string | null>(null)
  const [creatingGroupTarget, setCreatingGroupTarget] = useState<CodexCreatingGroupTarget | null>(
    null
  )
  const threadProjectOverrides = useCodexThreadProjectMap()
  const archivedThreads = useCodexArchivedThreads()

  const {
    hostMeta,
    model,
    visibleProjects,
    multiHostGroupedSections,
    singleHostConfig,
    singleHostGrouped,
    collapsibleProjectKeys,
    visibleGroupCollapseKeys,
    anyCollapsibleExpanded,
    toolbarHostChoices,
    singleToolbarHostId,
    clearableHostChoices
  } = useSidebarCodexPaneModel({
    hostIds,
    alwaysGroupByHost,
    onlyActive,
    selectedPaneKey,
    projectGroupsState,
    projectExpandOverrides,
    groupExpandOverrides,
    threadProjectOverrides,
    archivedThreads
  })

  const threadActions = useMemo(
    () =>
      createActivityThreadActions({
        getMarkAllReadThreads: NO_MARK_ALL_READ_THREADS,
        acknowledgeAgents,
        unacknowledgeAgents,
        setSelectedPaneKey
      }),
    [acknowledgeAgents, unacknowledgeAgents]
  )

  const handleActivateWorktree = useCallback(
    (worktreeId: string, hostId: ExecutionHostId) => {
      setSelectedPaneKey(null)
      activateAndRevealWorkspace(worktreeId, {
        executionHostId: hostId,
        revealInSidebar: false,
        clearSidebarFilters: false
      })
      onWorktreeClick?.()
    },
    [onWorktreeClick]
  )

  const handleProjectCreate = useCallback(
    (project: CodexProjectRow) => {
      if (project.repo) {
        openHeaderCreateComposer(project.repo, { pinHost: true })
      } else {
        openModal('new-workspace-composer', { telemetrySource: 'sidebar' })
      }
    },
    [openModal]
  )

  const handleNewProjectTask = useCallback(
    (project: CodexProjectRow) => {
      const { id: worktreeId, hostId } = project.primaryWorktree
      handleActivateWorktree(worktreeId, hostId)
      const agent = readNewAgentTabDefault(useAppStore.getState(), worktreeId)
      launchAgentTabShortcut(
        worktreeId,
        {
          agent,
          pendingAgent: agent
            ? undefined
            : resolveDefaultAgentForWorktreeNewTab(useAppStore.getState, worktreeId)
        },
        () => useAppStore.getState().activeWorktreeId === worktreeId
      )
    },
    [handleActivateWorktree]
  )

  const handleRenameProject = useCallback(
    async (project: CodexProjectRow, nextName: string) => {
      if (project.kind === 'repo' && project.repo) {
        await updateRepo(
          project.repo.id,
          { displayName: nextName },
          { hostId: project.primaryWorktree.hostId }
        )
      } else if (project.kind === 'folder' && project.folderId) {
        await updateFolderWorkspace(
          project.folderId,
          { name: nextName },
          { executionHostId: project.primaryWorktree.hostId }
        )
      }
    },
    [updateFolderWorkspace, updateRepo]
  )

  const handleSelectThread = useCallback(
    (item: CodexRecentRow) => {
      if (item.kind === 'worktree') {
        handleActivateWorktree(item.worktreeId, item.hostId)
        return
      }
      if (item.thread) {
        threadActions.selectThread(item.thread)
        onWorktreeClick?.()
        return
      }
      setSelectedPaneKey(item.key)
      setReopeningThreadKey(item.key)
      void reopenArchivedCodexThread(item)
        .then((opened) => {
          if (!opened) {
            setSelectedPaneKey((prev) => (prev === item.key ? null : prev))
          }
        })
        .finally(() => {
          setReopeningThreadKey((prev) => (prev === item.key ? null : prev))
        })
      onWorktreeClick?.()
    },
    [handleActivateWorktree, onWorktreeClick, threadActions]
  )

  const handleRequestCreateGroupForHost = useCallback((hostId: ExecutionHostId) => {
    ensureCodexExpanded(hostId)
    setCreatingGroupTarget({ hostId, assignProjectKey: null })
  }, [])
  const handleRequestCreateGroupForProject = useCallback(
    (hostId: ExecutionHostId, projectKey: string) => {
      ensureCodexExpanded(hostId)
      setCreatingGroupTarget({ hostId, assignProjectKey: projectKey })
    },
    []
  )
  const handleCommitNewGroup = useCallback(
    (name: string) => {
      if (creatingGroupTarget) {
        createCodexProjectGroup(
          creatingGroupTarget.hostId,
          name,
          creatingGroupTarget.assignProjectKey
        )
      }
      setCreatingGroupTarget(null)
    },
    [creatingGroupTarget]
  )
  const handleCancelNewGroup = useCallback(() => setCreatingGroupTarget(null), [])
  const handleAddProjectToGroup = useCodexAddProjectToGroup(model.projects)
  const [clearGroupsHostId, setClearGroupsHostId] = useState<ExecutionHostId | null>(null)
  const handleClearHostGroups = useCallback(
    (hostId: ExecutionHostId) => setClearGroupsHostId(hostId),
    []
  )
  const handleToggleExpandAll = useCallback(
    () =>
      setCodexAllProjectsExpanded(
        collapsibleProjectKeys,
        !anyCollapsibleExpanded,
        visibleGroupCollapseKeys
      ),
    [anyCollapsibleExpanded, collapsibleProjectKeys, visibleGroupCollapseKeys]
  )
  const handleToggleViewMode = useCallback(
    () => setCodexViewMode(viewMode === 'tree' ? 'recent' : 'tree'),
    [viewMode]
  )

  const handleShowAllRecent = useCallback(() => setShowAllRecent(true), [])

  const renderProjectRow = (project: CodexProjectRow, currentGroupId: string | null) => (
    <CodexProjectRowItem
      key={project.key}
      project={project}
      allProjects={model.projects}
      hostGroups={getHostProjectGroupConfig(projectGroupsState, project.hostId).groups}
      currentGroupId={currentGroupId}
      movedThreadKeys={threadProjectOverrides}
      isExpanded={resolveCodexProjectExpanded(project, projectExpandOverrides)}
      onlyActive={onlyActive}
      reopeningThreadKey={reopeningThreadKey}
      onToggleExpand={toggleCodexProjectExpanded}
      onActivateWorktree={handleActivateWorktree}
      onSelectThread={handleSelectThread}
      onNewTask={handleNewProjectTask}
      onCreateWorkspace={handleProjectCreate}
      onRenameProject={handleRenameProject}
      onMoveThread={moveCodexThreadToProject}
      onResetThreadMove={resetCodexThreadProject}
      onAssignToGroup={assignCodexProjectToGroup}
      onUnassignFromGroup={unassignCodexProjectFromGroup}
      onRequestCreateGroupForProject={handleRequestCreateGroupForProject}
    />
  )

  const renderGroupedHostBody = (
    grouped: CodexHostGroupedProjects,
    hostConfig: CodexHostProjectGroupConfig
  ) => (
    <CodexHostGroupedProjectsBody
      grouped={grouped}
      hostConfig={hostConfig}
      groupExpandOverrides={groupExpandOverrides}
      isCreatingGroup={creatingGroupTarget?.hostId === grouped.hostId}
      renderProjectRow={renderProjectRow}
      onToggleGroupExpand={toggleCodexProjectGroupExpanded}
      onRenameGroup={renameCodexProjectGroup}
      onDeleteGroup={deleteCodexProjectGroup}
      onMoveGroup={moveCodexProjectGroup}
      onAssignProjectToGroup={assignCodexProjectToGroup}
      onUnassignProjectFromGroup={unassignCodexProjectFromGroup}
      onAddProjectToGroup={handleAddProjectToGroup}
      onCommitNewGroup={handleCommitNewGroup}
      onCancelNewGroup={handleCancelNewGroup}
    />
  )

  if (model.projects.length === 0 && model.totalRecentCount === 0) {
    return (
      <SidebarCodexEmptyState
        emptyStateMessage={emptyStateMessage}
        onAddProject={() => openModal('add-repo', {})}
      />
    )
  }

  return (
    <div
      data-sidebar-codex-pane=""
      className="worktree-sidebar-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3 select-none"
    >
      <SidebarCodexPaneToolbar
        viewMode={viewMode}
        onlyActive={onlyActive}
        hasCollapsibleItems={
          collapsibleProjectKeys.length > 0 || visibleGroupCollapseKeys.length > 0
        }
        anyCollapsibleExpanded={anyCollapsibleExpanded}
        toolbarHostChoices={toolbarHostChoices}
        singleToolbarHostId={singleToolbarHostId}
        clearableHostChoices={clearableHostChoices}
        onRequestCreateGroup={handleRequestCreateGroupForHost}
        onClearHostGroups={handleClearHostGroups}
        onToggleExpandAll={handleToggleExpandAll}
        onToggleViewMode={handleToggleViewMode}
        onToggleOnlyActive={toggleCodexOnlyActive}
        onSwitchClassicList={onSwitchClassicList}
      />

      {viewMode === 'tree' ? (
        visibleProjects.length === 0 ? (
          <p className="px-2 py-4 text-xs text-muted-foreground/75">
            {t('fourZone.noActiveProjectsOrChats', 'No active projects or chats')}
          </p>
        ) : multiHostGroupedSections ? (
          <div className="flex flex-col gap-2.5">
            <BoundedHostListRows
              rows={multiHostGroupedSections}
              identify={({ host }) => ({ id: host.hostId, label: host.label })}
            >
              {({ host, projects, config, grouped }) => (
                <CodexHostSectionView
                  key={host.hostId}
                  host={host}
                  projectCount={projects.length}
                  hasGroups={config.groups.length > 0}
                  hostCollapsed={collapsedHosts.has(host.hostId)}
                  onToggleHostCollapsed={toggleCodexHostCollapsed}
                  onRequestCreateGroup={handleRequestCreateGroupForHost}
                  onClearHostGroups={handleClearHostGroups}
                >
                  {renderGroupedHostBody(grouped, config)}
                </CodexHostSectionView>
              )}
            </BoundedHostListRows>
          </div>
        ) : singleHostGrouped ? (
          renderGroupedHostBody(singleHostGrouped, singleHostConfig)
        ) : null
      ) : (
        <CodexRecentListView
          items={model.recentItems}
          onlyActive={onlyActive}
          showAll={showAllRecent}
          initialLimit={INITIAL_RECENT_LIMIT}
          multiHost={hostMeta.multiHost}
          hostInfoById={hostMeta.hostInfoById}
          onSelect={handleSelectThread}
          onShowAll={handleShowAllRecent}
        />
      )}
      <CodexClearGroupsConfirmDialog
        open={clearGroupsHostId !== null}
        onCancel={() => setClearGroupsHostId(null)}
        onConfirm={() => {
          if (clearGroupsHostId) {
            clearCodexProjectGroupsForHost(clearGroupsHostId)
          }
          setClearGroupsHostId(null)
        }}
      />
    </div>
  )
})
