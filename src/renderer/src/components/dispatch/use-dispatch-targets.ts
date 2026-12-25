import { useEffect, useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useSidebarHostInventory } from '@/components/sidebar/worktree-list/controls/use-sidebar-host-scope-options'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { updateDispatchState } from './dispatch-model'
import { ensureLocalDispatchHostId, useLocalDispatchHostId } from './dispatch-host-identity'
import { resolveDesktopDispatchHost } from '../../../../shared/dispatch/dispatch-host-route'
import {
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
  const hostOptions = useSidebarHostInventory()
  const repos = useAppStoreKey('repos')
  const worktreesByRepo = useAppStoreKey('worktreesByRepo')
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
            (id === LOCAL_EXECUTION_HOST_ID ? '本机' : id.replace(/^(ssh|runtime):/, '')),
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
        option.id === LOCAL_EXECUTION_HOST_ID ? '本机' : option.label,
        option.kind,
        option.health
      )
    }

    for (const repo of repos) {
      const repoHostId = normalizeExecutionHostId(repo.executionHostId) ?? LOCAL_EXECUTION_HOST_ID
      const host = ensureHost(repoHostId)
      const repoWorktrees = worktreesByRepo[repo.id] ?? []
      const worktrees: DispatchTargetWorktree[] = repoWorktrees.map((wt) => {
        const tabs = unifiedTabsByWorktree[wt.id] ?? []
        const windows: DispatchTargetWindow[] = []
        for (const tab of tabs) {
          if (tab.contentType !== 'terminal' && tab.contentType !== 'agent-session') {
            continue
          }
          const pKey =
            tab.contentType === 'agent-session' ? chatPaneKey(tab.entityId) : `${tab.id}:0`
          const statusEntry = agentStatusByPaneKey.get(pKey)
          windows.push({
            id: tab.id,
            tabId: tab.id,
            paneKey: pKey,
            title:
              statusEntry?.terminalTitle ||
              tab.label ||
              (tab.contentType === 'agent-session' ? 'Agent 对话' : '终端窗口'),
            agent:
              statusEntry?.agentType ??
              (tab.contentType === 'agent-session' ? 'agent' : 'terminal'),
            terminalHandle: statusEntry?.terminalHandle,
            status: mapAgentStatus(statusEntry?.state)
          })
        }
        return {
          id: wt.id,
          name: wt.displayName || wt.branch || wt.path,
          branch: wt.branch ?? null,
          repoId: repo.id,
          repoName: repo.displayName,
          hostId: normalizeExecutionHostId(wt.hostId) ?? repoHostId,
          windows
        }
      })

      host.projects.push({
        id: repo.id,
        name: repo.displayName,
        hostId: repoHostId,
        worktrees
      })
    }

    // Include folder workspaces if they have no repo duplicate.
    for (const fw of folderWorkspaces) {
      const hostId = normalizeExecutionHostId(fw.executionHostId) ?? LOCAL_EXECUTION_HOST_ID
      const host = ensureHost(hostId)
      if (host.projects.some((p) => p.id === fw.id)) {
        continue
      }
      const tabs = unifiedTabsByWorktree[fw.id] ?? []
      const windows: DispatchTargetWindow[] = []
      for (const tab of tabs) {
        if (tab.contentType !== 'terminal' && tab.contentType !== 'agent-session') {
          continue
        }
        const pKey = tab.contentType === 'agent-session' ? chatPaneKey(tab.entityId) : `${tab.id}:0`
        const statusEntry = agentStatusByPaneKey.get(pKey)
        windows.push({
          id: tab.id,
          tabId: tab.id,
          paneKey: pKey,
          title: statusEntry?.terminalTitle || tab.label || '窗口',
          agent: statusEntry?.agentType ?? 'agent',
          terminalHandle: statusEntry?.terminalHandle,
          status: mapAgentStatus(statusEntry?.state)
        })
      }
      host.projects.push({
        id: fw.id,
        name: fw.name || fw.folderPath,
        hostId,
        worktrees: [
          {
            id: fw.id,
            name: fw.name || fw.folderPath,
            branch: null,
            repoId: fw.id,
            repoName: fw.name || fw.folderPath,
            hostId,
            windows
          }
        ]
      })
    }

    for (const bot of bots) {
      const hostId = normalizeExecutionHostId(bot.hostId) ?? LOCAL_EXECUTION_HOST_ID
      const host = ensureHost(hostId)
      host.bots.push({
        id: bot.id,
        name: bot.name,
        hostId,
        folderWorkspaceId: bot.folderWorkspaceId,
        chatSessionId: bot.chatSessionId ?? null
      })
    }

    return Array.from(hostMap.values())
      .filter(
        (host) =>
          host.kind === 'local' ||
          host.kind === 'runtime' ||
          host.projects.length > 0 ||
          host.bots.length > 0
      )
      .sort((a, b) => {
        if (a.kind === 'local' && b.kind !== 'local') {
          return -1
        }
        if (b.kind === 'local' && a.kind !== 'local') {
          return 1
        }
        const aScore = a.projects.length + a.bots.length
        const bScore = b.projects.length + b.bots.length
        if (aScore !== bScore) {
          return bScore - aScore
        }
        return a.label.localeCompare(b.label)
      })
  }, [
    agentStatusByPaneKey,
    bots,
    folderWorkspaces,
    hostOptions,
    localRuntimeId,
    repos,
    runtimeIdByHostId,
    unifiedTabsByWorktree,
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
