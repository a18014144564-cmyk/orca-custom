import { useEffect, useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useSidebarHostInventory } from '@/components/sidebar/worktree-list/controls/use-sidebar-host-scope-options'
import { isBotOrOrchestrationWorktree } from '@/components/sidebar/four-zone/sidebar-codex-bot-filter'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { updateDispatchState } from './dispatch-model'
import { ensureLocalDispatchHostId, useLocalDispatchHostId } from './dispatch-host-identity'
import { resolveDesktopDispatchHost } from '../../../../shared/dispatch/dispatch-host-route'
import {
  collectDispatchTargetTabs as collectTabs,
  mapTargetAgentStatus as mapAgentStatus,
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
  const hostOptions = useSidebarHostInventory()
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

  useEffect(() => {
    void ensureLocalDispatchHostId()
  }, [])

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

  const botOwnedWorktreeIdentities = useMemo(() => {
    const ids = new Set<string>()
    for (const bot of bots) {
      if (bot.folderWorkspaceId) {
        const hostId = normalizeExecutionHostId(bot.hostId) ?? LOCAL_EXECUTION_HOST_ID
        ids.add(getWorktreeHostIdentity({ id: bot.folderWorkspaceId, hostId }))
      }
    }
    for (const group of botGroups) {
      if (group.folderWorkspaceId) {
        const hostId = normalizeExecutionHostId(group.hostId) ?? LOCAL_EXECUTION_HOST_ID
        ids.add(getWorktreeHostIdentity({ id: group.folderWorkspaceId, hostId }))
      }
    }
    return ids
  }, [bots, botGroups])

  const hosts = useMemo<DispatchTargetHost[]>(() => {
    const hostMap = new Map<ExecutionHostId, DispatchTargetHost>()
    const ensureHost = (
      id: ExecutionHostId,
      fallbackLabel?: string,
      kind?: 'local' | 'ssh' | 'runtime',
      health = 'ready'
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
        worktrees.push({
          id: wt.id,
          name: wt.displayName || wt.branch || wt.path,
          branch: wt.branch ?? null,
          repoId: repo.id,
          repoName: repo.displayName,
          hostId: wtHostId,
          windows: collectTabs(unifiedTabsByWorktree[wt.id], agentStatusByPaneKey)
        })
      }
      if (worktrees.length > 0) {
        host.projects.push({ id: repo.id, name: repo.displayName, hostId: repoHostId, worktrees })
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
            windows: collectTabs(unifiedTabsByWorktree[fw.id], agentStatusByPaneKey)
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
    folderWorkspaces,
    hostOptions,
    localRuntimeId,
    repos,
    runtimeIdByHostId,
    unifiedTabsByWorktree,
    worktreeLineageById,
    worktreesByRepo
  ])

  // Sync live agent status locally (never bumps updatedAt or triggers sync).
  useEffect(() => {
    const peers = runtimeEnvironments.map((env) => ({
      id: env.id,
      name: env.name,
      installationId: env.installationId ?? null,
      runtimeId: env.runtimeId ?? null
    }))
    updateDispatchState((prev) => {
      if (prev.tasks.length === 0) {
        return prev
      }
      let changed = false
      const nextTasks = prev.tasks.map((task) => {
        let taskChanged = false
        let becameAttention = false
        const nextWindows = task.windows.map((win) => {
          if (!win.paneKey) {
            return win
          }
          const resolved = resolveDesktopDispatchHost(
            win.hostRuntimeId,
            localRuntimeId,
            peers,
            win.hostLabel
          )
          if (resolved.kind === 'unresolved') {
            return win
          }
          const entry = agentStatusByPaneKey.get(win.paneKey)
          if (!entry) {
            return win
          }
          const nextStatus = mapAgentStatus(entry.state)
          if (nextStatus === win.status) {
            return win
          }
          taskChanged = true
          if (nextStatus === 'waiting' || nextStatus === 'done') {
            becameAttention = true
          }
          return { ...win, status: nextStatus }
        })
        if (!taskChanged) {
          return task
        }
        changed = true
        return {
          ...task,
          windows: nextWindows,
          unread: task.unread || (becameAttention && task.id !== prev.activeTaskId)
        }
      })
      return changed ? { ...prev, tasks: nextTasks } : prev
    })
  }, [agentStatusByPaneKey, localRuntimeId, runtimeEnvironments])

  return { hosts, botsEnabled }
}
