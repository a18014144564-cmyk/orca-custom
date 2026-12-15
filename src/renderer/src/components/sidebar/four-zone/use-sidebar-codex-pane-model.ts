import { useDeferredValue, useEffect, useMemo } from 'react'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAllAgentPaneThreads } from '@/components/activity/threads/use-agent-pane-threads'
import { getBotHomes, getBotListedWorktreeIdentities } from '../../../../../shared/bots/bot-homes'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  LOCAL_EXECUTION_HOST_ID,
  getExecutionHostLabel,
  getSettingsFocusedExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { collectExcludedBotSessionIds } from './sidebar-codex-bot-filter'
import { useSidebarHostScopeOptions } from '../worktree-list/controls/use-sidebar-host-scope-options'
import { groupCodexProjectsByHost, resolveCodexZoneHostMeta } from './sidebar-codex-host-groups'
import { buildCodexSidebarModel, type CodexTabLike } from './sidebar-codex-model'
import {
  ensureCodexExpanded,
  resolveCodexProjectExpanded,
  resolveCodexProjectGroupExpanded
} from './sidebar-codex-collapse-state'
import {
  buildCodexHostGroupedProjects,
  codexProjectGroupCollapseKey,
  findCodexProjectGroupId,
  getHostProjectGroupConfig,
  projectMatchesActiveFilter,
  type CodexProjectGroupsState
} from './sidebar-codex-project-groups'
import { rememberLiveCodexThreads, type ArchivedCodexThread } from './sidebar-codex-thread-archive'

const NO_CHILDREN: ReadonlyMap<string, readonly Worktree[]> = new Map()
const EMPTY_IDENTITIES: ReadonlySet<string> = new Set()
const EMPTY_TABS: Readonly<Record<string, readonly CodexTabLike[] | undefined>> = {}
const EMPTY_BROWSER_TABS: Readonly<Record<string, readonly unknown[] | undefined>> = {}

type UseSidebarCodexPaneModelArgs = {
  hostIds: readonly ExecutionHostId[]
  alwaysGroupByHost: boolean
  onlyActive: boolean
  selectedPaneKey: string | null
  projectGroupsState: CodexProjectGroupsState
  projectExpandOverrides: Readonly<Record<string, boolean>>
  groupExpandOverrides: Readonly<Record<string, boolean>>
  threadProjectOverrides: Readonly<Record<string, string>>
  archivedThreads: readonly ArchivedCodexThread[]
}

export function useSidebarCodexPaneModel({
  hostIds,
  alwaysGroupByHost,
  onlyActive,
  selectedPaneKey: liveSelectedPaneKey,
  projectGroupsState,
  projectExpandOverrides,
  groupExpandOverrides,
  threadProjectOverrides,
  archivedThreads
}: UseSidebarCodexPaneModelArgs) {
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const worktreeLineageById = useAppStore((s) => s.worktreeLineageById)
  const activeWorktreeId = useDeferredValue(useAppStore((s) => s.activeWorktreeId))
  const selectedPaneKey = useDeferredValue(liveSelectedPaneKey)
  const pendingRevealWorktree = useAppStore((s) => s.pendingRevealWorktree)
  const { clearPendingRevealWorktreeId } = appStoreActions
  const defaultHostId = useAppStore((s) => getSettingsFocusedExecutionHostId(s.settings))

  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const botGroups = useBotGroups(botsEnabled)
  const { allThreads: liveAllThreads } = useAllAgentPaneThreads()
  // Defer high-frequency streaming thread updates so zone switching and row clicks stay instant.
  const allThreads = useDeferredValue(liveAllThreads)

  const { hostOptions } = useSidebarHostScopeOptions()
  const hostMeta = useMemo(
    () => resolveCodexZoneHostMeta(hostOptions, hostIds),
    [hostOptions, hostIds]
  )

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
        repos,
        worktreesByRepo,
        folderWorkspaces,
        botHomeOwners,
        botOwnedWorktreeIdentities,
        excludedBotSessionIds,
        worktreeLineageById,
        canonicalHostById: hostMeta.canonicalHostById,
        allThreads,
        tabsByWorktree: EMPTY_TABS,
        browserTabsByWorktree: EMPTY_BROWSER_TABS,
        hostIds,
        defaultHostId,
        activeWorktreeId,
        selectedPaneKey,
        onlyActiveRecent: onlyActive,
        threadProjectOverrides,
        archivedThreads
      }),
    [
      repos,
      worktreesByRepo,
      folderWorkspaces,
      botHomeOwners,
      botOwnedWorktreeIdentities,
      excludedBotSessionIds,
      worktreeLineageById,
      hostMeta.canonicalHostById,
      allThreads,
      hostIds,
      defaultHostId,
      activeWorktreeId,
      selectedPaneKey,
      onlyActive,
      threadProjectOverrides,
      archivedThreads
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
      const groupId = findCodexProjectGroupId(
        projectGroupsState,
        targetProject.hostId,
        targetProject.key
      )
      const groupCollapseKey = groupId
        ? codexProjectGroupCollapseKey(targetProject.hostId, groupId)
        : null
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
              grouped: buildCodexHostGroupedProjects({
                hostId: host.hostId,
                projects,
                config,
                onlyActive
              })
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
  const collapsibleProjectKeys = useMemo(
    () => collapsibleProjects.map((p) => p.key),
    [collapsibleProjects]
  )
  const visibleGroupCollapseKeys = useMemo(() => {
    if (multiHostGroupedSections) {
      return multiHostGroupedSections.flatMap((entry) =>
        entry.grouped.groups.map((g) => g.collapseKey)
      )
    }
    return singleHostGrouped ? singleHostGrouped.groups.map((g) => g.collapseKey) : []
  }, [multiHostGroupedSections, singleHostGrouped])
  const anyCollapsibleExpanded =
    collapsibleProjects.some((p) => resolveCodexProjectExpanded(p, projectExpandOverrides)) ||
    visibleGroupCollapseKeys.some((key) =>
      resolveCodexProjectGroupExpanded(key, groupExpandOverrides)
    )

  const toolbarHostChoices = multiHostGroupedSections?.map((entry) => entry.host) ?? []
  const singleToolbarHostId = toolbarHostChoices[0]?.hostId ?? singleHostId
  const singleHostIsLocal = singleToolbarHostId === LOCAL_EXECUTION_HOST_ID
  const clearableHostChoices = multiHostGroupedSections
    ? multiHostGroupedSections
        .filter((entry) => entry.config.groups.length > 0)
        .map((entry) => entry.host)
    : singleHostConfig.groups.length > 0
      ? [
          hostMeta.hostInfoById.get(singleToolbarHostId) ?? {
            hostId: singleToolbarHostId,
            label: getExecutionHostLabel(singleToolbarHostId),
            tag: singleHostIsLocal ? ('本地' as const) : ('远程' as const),
            isLocal: singleHostIsLocal,
            health: singleHostIsLocal ? ('local' as const) : ('disconnected' as const)
          }
        ]
      : []

  return {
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
  }
}
