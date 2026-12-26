import { useEffect, useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { useSidebarHostInventory } from '@/components/sidebar/worktree-list/controls/use-sidebar-host-scope-options'
import {
  collectExcludedBotSessionIds,
  isBotOrOrchestrationWorktree
} from '@/components/sidebar/four-zone/sidebar-codex-bot-filter'
import { useAllAgentPaneThreads } from '@/components/activity/threads/use-agent-pane-threads'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import { classifySidebarHostsByPlatform } from '@/components/sidebar/four-zone/sidebar-four-zone-model'
import { useRemoteCodexProjectGroups } from '@/components/sidebar/four-zone/use-remote-codex-project-groups'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { ExecutionHostHealth } from '../../../../shared/execution-host/execution-host-health'
import { formatCleanBranchName } from '../../../../shared/dispatch/dispatch-model'
import { updateDispatchState } from './dispatch-model'
import { ensureLocalDispatchHostId, useLocalDispatchHostId } from './dispatch-host-identity'
import {
  applyLiveStatusesToTasks,
  collectBotOwnedWorktreeIdentities,
  collectDispatchTargetTabs as collectTabs,
  collectLiveWindowsByHost,
  type DispatchTargetBot,
  type DispatchTargetHost,
  type DispatchTargetProject,
  type DispatchTargetWindow,
  type DispatchTargetWorktree
} from './dispatch-target-types'

export type {
  DispatchTargetBot,
  DispatchTargetHost,
  DispatchTargetProject,
  DispatchTargetWindow,
  DispatchTargetWorktree
}

export function useDispatchTargets(): { hosts: DispatchTargetHost[]; botsEnabled: boolean } {
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const botGroups = useBotGroups(botsEnabled)
  const { allThreads } = useAllAgentPaneThreads()
  const hostOptions = useSidebarHostInventory()
  const runtimeStatusByEnvironmentId = useRuntimeStatusByEnvironmentId()
  const sshConnectionStates = useAppStoreKey('sshConnectionStates')
  const repos = useAppStoreKey('repos')
  const worktreesByRepo = useAppStoreKey('worktreesByRepo')
  const worktreeLineageById = useAppStoreKey('worktreeLineageById')
  // oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- Dispatch target picker lists open tabs across every host.
  const unifiedTabsByWorktree = useAppStoreKey('unifiedTabsByWorktree')
  // oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- Dispatch syncs live agent status across all bound tasks on this device.
  const agentStatusByPaneKey = useAppStoreKey('agentStatusByPaneKey')
  const runtimeEnvironments = useAppStoreKey('runtimeEnvironments')
  const localRuntimeId = useLocalDispatchHostId()
  const rawFolderWorkspaces = useAppStoreKey('folderWorkspaces')
  const folderWorkspaces = useMemo(
    () => selectFolderWorkspaces({ folderWorkspaces: rawFolderWorkspaces }),
    [rawFolderWorkspaces]
  )

  const remoteHostIds = useMemo<ExecutionHostId[]>(
    () => runtimeEnvironments.map((env) => `runtime:${env.id}` as ExecutionHostId),
    [runtimeEnvironments]
  )
  useRemoteCodexProjectGroups(remoteHostIds)

  useEffect(() => {
    void ensureLocalDispatchHostId()
  }, [])

  const classifiedHosts = useMemo(
    () =>
      classifySidebarHostsByPlatform({
        hostOptions,
        localPlatform: getRendererAppPlatform(),
        runtimeStatusByEnvironmentId,
        sshConnectionStates
      }),
    [hostOptions, runtimeStatusByEnvironmentId, sshConnectionStates]
  )

  const runtimeIdByHostId = useMemo(() => {
    const map = new Map<string, string>()
    if (localRuntimeId) {
      map.set(LOCAL_EXECUTION_HOST_ID, localRuntimeId)
    }
    for (const env of runtimeEnvironments) {
      const id = env.installationId || env.runtimeId
      if (id) {
        map.set(`runtime:${env.id}`, id)
      }
    }
    return map
  }, [localRuntimeId, runtimeEnvironments])

  const botOwnedWorktreeIdentities = useMemo(
    () => collectBotOwnedWorktreeIdentities(bots, botGroups),
    [bots, botGroups]
  )
  const excludedBotSessionIds = useMemo(
    () => collectExcludedBotSessionIds(bots, botGroups),
    [bots, botGroups]
  )
  const threadsByHostWorktree = useMemo(() => {
    const map = new Map<string, AgentPaneThread[]>()
    for (const thread of allThreads) {
      const hId = normalizeExecutionHostId(thread.worktree.hostId) ?? LOCAL_EXECUTION_HOST_ID
      const key = `${hId}::${thread.worktree.id}`
      const list = map.get(key)
      if (list) {
        list.push(thread)
      } else {
        map.set(key, [thread])
      }
    }
    return map
  }, [allThreads])

  const hosts = useMemo<DispatchTargetHost[]>(() => {
    const hostMap = new Map<ExecutionHostId, DispatchTargetHost>()
    const ensureHost = (
      id: ExecutionHostId,
      fallbackLabel?: string,
      kind?: 'local' | 'ssh' | 'runtime',
      health: ExecutionHostHealth = 'available'
    ): DispatchTargetHost => {
      let existing = hostMap.get(id)
      if (!existing) {
        const resolvedKind: 'local' | 'ssh' | 'runtime' =
          kind ??
          (id === LOCAL_EXECUTION_HOST_ID ? 'local' : id.startsWith('ssh:') ? 'ssh' : 'runtime')
        const directId = runtimeIdByHostId.get(id)
        const hostRuntimeId =
          directId ??
          (resolvedKind === 'ssh' && localRuntimeId ? `${localRuntimeId}::${id}` : `legacy:${id}`)
        existing = {
          id,
          hostRuntimeId,
          label:
            fallbackLabel ??
            (id === LOCAL_EXECUTION_HOST_ID ? 'Local' : id.replace(/^(ssh|runtime):/, '')),
          kind: resolvedKind,
          platform: classifiedHosts.hostPlatformById.get(id) ?? 'other',
          health,
          projects: [],
          bots: []
        }
        hostMap.set(id, existing)
      }
      return existing
    }

    for (const option of hostOptions) {
      ensureHost(
        option.id,
        option.id === LOCAL_EXECUTION_HOST_ID ? 'Local' : option.label,
        option.kind,
        option.health
      )
    }

    for (const repo of repos) {
      if (repo.hiddenAt || repo.orcadRetained) {
        continue
      }
      const repoHostId = normalizeExecutionHostId(repo.executionHostId) ?? LOCAL_EXECUTION_HOST_ID
      const host = ensureHost(repoHostId)
      const worktrees: DispatchTargetWorktree[] = []
      for (const wt of worktreesByRepo[repo.id] ?? []) {
        const wtHostId = normalizeExecutionHostId(wt.hostId) ?? repoHostId
        if (
          wt.isArchived ||
          isBotOrOrchestrationWorktree(
            wt,
            wtHostId,
            botOwnedWorktreeIdentities,
            worktreeLineageById
          )
        ) {
          continue
        }
        const cleanBranch = formatCleanBranchName(wt.branch) || null
        worktrees.push({
          id: wt.id,
          name: wt.displayName || cleanBranch || wt.path,
          branch: cleanBranch,
          repoId: repo.id,
          repoName: repo.displayName,
          hostId: wtHostId,
          windows: collectTabs(
            unifiedTabsByWorktree[wt.id],
            agentStatusByPaneKey,
            threadsByHostWorktree.get(`${wtHostId}::${wt.id}`),
            excludedBotSessionIds,
            wtHostId
          )
        })
      }
      if (worktrees.length > 0) {
        host.projects.push({
          id: repo.id,
          projectKey: `repo:${repo.id}:${repoHostId}`,
          name: repo.displayName,
          hostId: repoHostId,
          worktrees
        })
      }
    }

    for (const fw of folderWorkspaces) {
      const hostId = normalizeExecutionHostId(fw.executionHostId) ?? LOCAL_EXECUTION_HOST_ID
      if (
        fw.orcadRetained ||
        botOwnedWorktreeIdentities.has(getWorktreeHostIdentity({ id: fw.id, hostId }))
      ) {
        continue
      }
      const host = ensureHost(hostId)
      if (host.projects.some((p) => p.id === fw.id)) {
        continue
      }
      const name = fw.name || fw.folderPath
      host.projects.push({
        id: fw.id,
        projectKey: `folder:${fw.id}`,
        name,
        hostId,
        worktrees: [
          {
            id: fw.id,
            name,
            branch: null,
            repoId: fw.id,
            repoName: name,
            hostId,
            windows: collectTabs(
              unifiedTabsByWorktree[fw.id],
              agentStatusByPaneKey,
              threadsByHostWorktree.get(`${hostId}::${fw.id}`),
              excludedBotSessionIds,
              hostId
            )
          }
        ]
      })
    }

    for (const bot of bots) {
      const hostId = normalizeExecutionHostId(bot.hostId) ?? LOCAL_EXECUTION_HOST_ID
      ensureHost(hostId).bots.push({
        id: bot.id,
        name: bot.name,
        hostId,
        folderWorkspaceId: bot.folderWorkspaceId,
        chatSessionId: bot.chatSessionId ?? null
      })
    }

    return Array.from(hostMap.values())
      .filter(
        (h) =>
          h.kind === 'local' || h.kind === 'runtime' || h.projects.length > 0 || h.bots.length > 0
      )
      .sort((a, b) => {
        if (a.kind !== b.kind) {
          return a.kind === 'local' ? -1 : b.kind === 'local' ? 1 : 0
        }
        const diff = b.projects.length + b.bots.length - (a.projects.length + a.bots.length)
        return diff !== 0 ? diff : a.label.localeCompare(b.label)
      })
  }, [
    agentStatusByPaneKey,
    botOwnedWorktreeIdentities,
    bots,
    classifiedHosts.hostPlatformById,
    excludedBotSessionIds,
    folderWorkspaces,
    hostOptions,
    localRuntimeId,
    repos,
    runtimeIdByHostId,
    threadsByHostWorktree,
    unifiedTabsByWorktree,
    worktreeLineageById,
    worktreesByRepo
  ])

  const liveWindowsByHost = useMemo(
    () => collectLiveWindowsByHost(hosts, runtimeEnvironments, runtimeStatusByEnvironmentId),
    [hosts, runtimeEnvironments, runtimeStatusByEnvironmentId]
  )

  useEffect(() => {
    updateDispatchState((prev) => {
      const next = applyLiveStatusesToTasks({
        tasks: prev.tasks,
        activeTaskId: prev.activeTaskId,
        localRuntimeId,
        peers: liveWindowsByHost.peers,
        agentStatusByPaneKey,
        livePaneKeysByHost: liveWindowsByHost.panesByHost,
        liveSessionIdsByHost: liveWindowsByHost.sessionsByHost
      })
      return next ? { ...prev, tasks: next } : prev
    })
  }, [agentStatusByPaneKey, liveWindowsByHost, localRuntimeId])

  return { hosts, botsEnabled }
}
