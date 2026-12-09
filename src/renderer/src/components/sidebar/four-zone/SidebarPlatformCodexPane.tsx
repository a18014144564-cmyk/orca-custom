import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectFolderWorkspaces, selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { useAllAgentPaneThreads } from '@/components/activity/threads/use-agent-pane-threads'
import { createActivityThreadActions } from '@/components/activity/thread-list/activity-thread-actions'
import { openHeaderCreateComposer } from '../worktree-list/rows/header-create-workspace-target'
import { getBotHomes, getBotListedWorktreeIdentities } from '../../../../../shared/bots/bot-homes'
import type { Worktree } from '../../../../../shared/worktree/types'
import { getSettingsFocusedExecutionHostId, type ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { collectExcludedBotSessionIds } from './sidebar-codex-bot-filter'
import { useSidebarHostScopeOptions } from '../worktree-list/controls/use-sidebar-host-scope-options'
import { groupCodexProjectsByHost, resolveCodexZoneHostMeta } from './sidebar-codex-host-groups'
import { buildCodexSidebarModel, type CodexProjectRow, type CodexRecentRow, type CodexTabLike } from './sidebar-codex-model'
import {
  ensureCodexExpanded, resolveCodexProjectExpanded, resolveCodexProjectGroupExpanded,
  setCodexAllProjectsExpanded, setCodexViewMode, toggleCodexHostCollapsed,
  toggleCodexOnlyActive, toggleCodexProjectExpanded, toggleCodexProjectGroupExpanded,
  useCodexCollapseState
} from './sidebar-codex-collapse-state'
import {
  assignCodexProjectToGroup, buildCodexHostGroupedProjects, codexProjectGroupCollapseKey,
  createCodexProjectGroup, deleteCodexProjectGroup, findCodexProjectGroupId,
  getHostProjectGroupConfig, moveCodexProjectGroup, projectMatchesActiveFilter,
  renameCodexProjectGroup, unassignCodexProjectFromGroup, useCodexProjectGroups,
  type CodexHostGroupedProjects, type CodexHostProjectGroupConfig
} from './sidebar-codex-project-groups'
import { dismissCodexArchivedThread, rememberLiveCodexThreads, useCodexArchivedThreads } from './sidebar-codex-thread-archive'
import { reopenArchivedCodexThread } from './sidebar-codex-reopen'
import { moveCodexThreadToProject, resetCodexThreadProject, useCodexThreadProjectMap } from './sidebar-codex-thread-moves'
import { CodexProjectRowItem } from './SidebarPlatformCodexRows'
import { CodexRecentListView } from './SidebarCodexThreadRow'
import { CodexHostGroupedProjectsBody, CodexHostSectionView, type CodexCreatingGroupTarget } from './SidebarCodexHostProjectsList'
import { SidebarCodexEmptyState, SidebarCodexPaneToolbar } from './SidebarCodexPaneToolbar'

const INITIAL_RECENT_LIMIT = 24
const NO_CHILDREN: ReadonlyMap<string, readonly Worktree[]> = new Map()
const EMPTY_IDENTITIES: ReadonlySet<string> = new Set()
const EMPTY_TABS: Readonly<Record<string, readonly CodexTabLike[] | undefined>> = {}
const EMPTY_BROWSER_TABS: Readonly<Record<string, readonly unknown[] | undefined>> = {}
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
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const worktreeLineageById = useAppStore((s) => s.worktreeLineageById)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const pendingRevealWorktree = useAppStore((s) => s.pendingRevealWorktree)
  const clearPendingRevealWorktreeId = useAppStore((s) => s.clearPendingRevealWorktreeId)
  const defaultHostId = useAppStore((s) => getSettingsFocusedExecutionHostId(s.settings))
  const openModal = useAppStore((s) => s.openModal)
  const updateRepo = useAppStore((s) => s.updateRepo)
  const updateFolderWorkspace = useAppStore((s) => s.updateFolderWorkspace)
  const acknowledgeAgents = useAppStore((s) => s.acknowledgeAgents)
  const unacknowledgeAgents = useAppStore((s) => s.unacknowledgeAgents)

  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const botGroups = useBotGroups(botsEnabled)
  const { allThreads: liveAllThreads } = useAllAgentPaneThreads()
  // Defer high-frequency streaming thread updates so zone switching and row clicks stay instant.
  const allThreads = useDeferredValue(liveAllThreads)

  const { viewMode, projectExpandOverrides, groupExpandOverrides, collapsedHosts, onlyActive } =
    useCodexCollapseState()
  const projectGroupsState = useCodexProjectGroups()
  const [showAllRecent, setShowAllRecent] = useState(false)
  const [selectedPaneKey, setSelectedPaneKey] = useState<string | null>(null)
  const [reopeningThreadKey, setReopeningThreadKey] = useState<string | null>(null)
  const [creatingGroupTarget, setCreatingGroupTarget] = useState<CodexCreatingGroupTarget | null>(null)
  const threadProjectOverrides = useCodexThreadProjectMap()
  const archivedThreads = useCodexArchivedThreads()

  const { hostOptions } = useSidebarHostScopeOptions()
  const hostMeta = useMemo(() => resolveCodexZoneHostMeta(hostOptions, hostIds), [hostOptions, hostIds])

  const botHomeOwners = useMemo(() => [...bots, ...botGroups], [bots, botGroups])
  const childrenByParent = useAppStoreWithHostStatuses((s, statuses) =>
    botHomeOwners.length === 0 ? NO_CHILDREN : selectSidebarChildrenByParentIdentity(s, statuses)
  )
  const botOwnedWorktreeIdentities = useMemo(
    () =>
      botHomeOwners.length === 0
        ? EMPTY_IDENTITIES
        : getBotListedWorktreeIdentities(
            getBotHomes(botHomeOwners, folderWorkspaces).map(({ home }) => home),
            childrenByParent
          ),
    [botHomeOwners, folderWorkspaces, childrenByParent]
  )
  const excludedBotSessionIds = useMemo(
    () => collectExcludedBotSessionIds(bots, botGroups),
    [bots, botGroups]
  )

  const model = useMemo(
    () =>
      buildCodexSidebarModel({
        repos, worktreesByRepo, folderWorkspaces, botHomeOwners, botOwnedWorktreeIdentities,
        excludedBotSessionIds, worktreeLineageById, canonicalHostById: hostMeta.canonicalHostById,
        allThreads, tabsByWorktree: EMPTY_TABS, browserTabsByWorktree: EMPTY_BROWSER_TABS,
        hostIds, defaultHostId, activeWorktreeId, selectedPaneKey,
        onlyActiveRecent: onlyActive, threadProjectOverrides, archivedThreads
      }),
    [
      repos, worktreesByRepo, folderWorkspaces, botHomeOwners, botOwnedWorktreeIdentities,
      excludedBotSessionIds, worktreeLineageById, hostMeta.canonicalHostById, allThreads,
      hostIds, defaultHostId, activeWorktreeId, selectedPaneKey, onlyActive,
      threadProjectOverrides, archivedThreads
    ]
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      rememberLiveCodexThreads(model.recentItems, useAppStore.getState().unifiedTabsByWorktree)
    }, 400)
    return () => clearTimeout(timer)
  }, [model.recentItems])

  // Auto-expand host, category group, and project when revealing a deep-linked worktree/session.
  useEffect(() => {
    if (!pendingRevealWorktree) {
      return
    }
    const targetProject = model.projects.find((project) =>
      project.worktrees.some((wt) => wt.id === pendingRevealWorktree.worktreeId)
    )
    if (targetProject) {
      const groupId = findCodexProjectGroupId(projectGroupsState, targetProject.hostId, targetProject.key)
      const groupCollapseKey = groupId ? codexProjectGroupCollapseKey(targetProject.hostId, groupId) : null
      ensureCodexExpanded(targetProject.hostId, targetProject.key, groupCollapseKey)
    }
    clearPendingRevealWorktreeId(pendingRevealWorktree)
  }, [clearPendingRevealWorktreeId, model.projects, pendingRevealWorktree, projectGroupsState])

  const visibleProjects = useMemo(
    () => (onlyActive ? model.projects.filter(projectMatchesActiveFilter) : model.projects),
    [model.projects, onlyActive]
  )

  const groupByHost = alwaysGroupByHost || hostMeta.multiHost
  const projectHostSections = useMemo(
    () => (groupByHost ? groupCodexProjectsByHost(visibleProjects, hostMeta) : null),
    [groupByHost, hostMeta, visibleProjects]
  )
  const singleHostId: ExecutionHostId =
    hostMeta.hosts[0]?.hostId ??
    visibleProjects[0]?.hostId ??
    model.projects[0]?.hostId ??
    (hostIds[0] ? (hostMeta.canonicalHostById.get(hostIds[0]) ?? hostIds[0]) : defaultHostId)

  const multiHostGroupedSections = useMemo(
    () =>
      projectHostSections
        ? projectHostSections.map(({ host, projects }) => {
            const config = getHostProjectGroupConfig(projectGroupsState, host.hostId)
            return {
              host,
              projects,
              config,
              grouped: buildCodexHostGroupedProjects({ hostId: host.hostId, projects, config, onlyActive })
            }
          })
        : null,
    [onlyActive, projectGroupsState, projectHostSections]
  )
  const singleHostConfig = getHostProjectGroupConfig(projectGroupsState, singleHostId)
  const singleHostGrouped = useMemo(
    () =>
      projectHostSections
        ? null
        : buildCodexHostGroupedProjects({
            hostId: singleHostId,
            projects: visibleProjects,
            config: singleHostConfig,
            onlyActive
          }),
    [onlyActive, projectHostSections, singleHostConfig, singleHostId, visibleProjects]
  )

  const collapsibleProjects = useMemo(
    () => visibleProjects.filter((p) => p.threads.length > 0 || p.worktrees.length > 1),
    [visibleProjects]
  )
  const collapsibleProjectKeys = useMemo(() => collapsibleProjects.map((p) => p.key), [collapsibleProjects])
  const visibleGroupCollapseKeys = useMemo(() => {
    if (multiHostGroupedSections) {
      return multiHostGroupedSections.flatMap((entry) => entry.grouped.groups.map((g) => g.collapseKey))
    }
    return singleHostGrouped ? singleHostGrouped.groups.map((g) => g.collapseKey) : []
  }, [multiHostGroupedSections, singleHostGrouped])
  const anyCollapsibleExpanded =
    collapsibleProjects.some((p) => resolveCodexProjectExpanded(p, projectExpandOverrides)) ||
    visibleGroupCollapseKeys.some((key) => resolveCodexProjectGroupExpanded(key, groupExpandOverrides))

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
      activateAndRevealWorkspace(worktreeId, { executionHostId: hostId, revealInSidebar: false, clearSidebarFilters: false })
      onWorktreeClick?.()
    },
    [onWorktreeClick]
  )

  const handleProjectCreate = useCallback(
    (project: CodexProjectRow) => {
      if (project.repo) { openHeaderCreateComposer(project.repo, { pinHost: true }) }
      else { openModal('new-workspace-composer', { telemetrySource: 'sidebar' }) }
    },
    [openModal]
  )

  const handleRenameProject = useCallback(
    async (project: CodexProjectRow, nextName: string) => {
      if (project.kind === 'repo' && project.repo) {
        await updateRepo(project.repo.id, { displayName: nextName }, { hostId: project.primaryWorktree.hostId })
      } else if (project.kind === 'folder' && project.folderId) {
        await updateFolderWorkspace(project.folderId, { name: nextName }, { executionHostId: project.primaryWorktree.hostId })
      }
    },
    [updateFolderWorkspace, updateRepo]
  )

  const handleSelectThread = useCallback(
    (item: CodexRecentRow) => {
      if (item.thread) { threadActions.selectThread(item.thread); onWorktreeClick?.(); return }
      setSelectedPaneKey(item.key)
      setReopeningThreadKey(item.key)
      void reopenArchivedCodexThread(item)
        .then((opened) => { if (!opened) { handleActivateWorktree(item.worktreeId, item.hostId) } })
        .finally(() => { setReopeningThreadKey((prev) => (prev === item.key ? null : prev)) })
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
        createCodexProjectGroup(creatingGroupTarget.hostId, name, creatingGroupTarget.assignProjectKey)
      }
      setCreatingGroupTarget(null)
    },
    [creatingGroupTarget]
  )
  const handleCancelNewGroup = useCallback(() => setCreatingGroupTarget(null), [])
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
      onCreateWorkspace={handleProjectCreate}
      onRenameProject={handleRenameProject}
      onMoveThread={moveCodexThreadToProject}
      onResetThreadMove={resetCodexThreadProject}
      onDismissArchivedThread={dismissCodexArchivedThread}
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

  const toolbarHostChoices = multiHostGroupedSections?.map((entry) => entry.host) ?? []
  const singleToolbarHostId = toolbarHostChoices[0]?.hostId ?? singleHostId

  return (
    <div data-sidebar-codex-pane="" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3 select-none">
      <SidebarCodexPaneToolbar
        viewMode={viewMode}
        onlyActive={onlyActive}
        hasCollapsibleItems={collapsibleProjectKeys.length > 0 || visibleGroupCollapseKeys.length > 0}
        anyCollapsibleExpanded={anyCollapsibleExpanded}
        toolbarHostChoices={toolbarHostChoices}
        singleToolbarHostId={singleToolbarHostId}
        onRequestCreateGroup={handleRequestCreateGroupForHost}
        onToggleExpandAll={handleToggleExpandAll}
        onToggleViewMode={handleToggleViewMode}
        onToggleOnlyActive={toggleCodexOnlyActive}
        onSwitchClassicList={onSwitchClassicList}
      />

      {viewMode === 'tree' ? (
        visibleProjects.length === 0 ? (
          <p className="px-2 py-4 text-xs text-muted-foreground/75">当前没有进行中的项目或对话</p>
        ) : multiHostGroupedSections ? (
          <div className="flex flex-col gap-2.5">
            {multiHostGroupedSections.map(({ host, projects, config, grouped }) => (
              <CodexHostSectionView
                key={host.hostId}
                host={host}
                projectCount={projects.length}
                hostCollapsed={collapsedHosts.has(host.hostId)}
                onToggleHostCollapsed={toggleCodexHostCollapsed}
                onRequestCreateGroup={handleRequestCreateGroupForHost}
              >
                {renderGroupedHostBody(grouped, config)}
              </CodexHostSectionView>
            ))}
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
    </div>
  )
})
