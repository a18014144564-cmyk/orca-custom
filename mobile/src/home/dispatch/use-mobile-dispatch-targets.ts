import { useMemo } from 'react'
import {
  mapRawAgentStatus,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import type { MobileHomeData } from '../use-mobile-home-data'
import { getCachedMobileHostRuntimeId } from './mobile-dispatch-store'

export type MobileDispatchTargetWindow = {
  id: string
  paneKey: string
  title: string
  agent: string
  status: DispatchWindowStatus
}

export type MobileDispatchTargetWorktree = {
  id: string
  name: string
  repoName: string
  hostId: string
  windows: MobileDispatchTargetWindow[]
}

export type MobileDispatchTargetBot = {
  id: string
  name: string
  hostId: string
  folderWorkspaceId?: string
  chatSessionId?: string
}

export type MobileDispatchTargetHost = {
  id: string
  hostRuntimeId: string
  label: string
  worktrees: MobileDispatchTargetWorktree[]
  bots: MobileDispatchTargetBot[]
}

export function useMobileDispatchTargets(data: MobileHomeData): MobileDispatchTargetHost[] {
  return useMemo(() => {
    const hostMap = new Map<string, MobileDispatchTargetHost>()
    const profileById = new Map(data.sortedHostCatalog.map((h) => [h.id, h]))
    const ensure = (hostId: string, label: string): MobileDispatchTargetHost => {
      let existing = hostMap.get(hostId)
      if (!existing) {
        const profile = profileById.get(hostId)
        const hostRuntimeId =
          profile?.lastKnownInstallationId ||
          getCachedMobileHostRuntimeId(hostId) ||
          `legacy:${hostId}`
        existing = { id: hostId, hostRuntimeId, label, worktrees: [], bots: [] }
        hostMap.set(hostId, existing)
      }
      return existing
    }

    for (const host of data.connectedHosts) {
      ensure(host.id, host.name)
    }

    const worktreeByKey = new Map<string, MobileDispatchTargetWorktree>()
    for (const host of data.connectedHosts) {
      const info = data.worktreeInfo[host.id]
      if (!info) {
        continue
      }
      const targetHost = ensure(host.id, host.name)
      for (const wtRow of info.rows ?? []) {
        const key = `${host.id}:${wtRow.worktreeId}`
        if (!worktreeByKey.has(key)) {
          const wt: MobileDispatchTargetWorktree = {
            id: wtRow.worktreeId,
            name: wtRow.displayName || wtRow.branch || wtRow.worktreeId,
            repoName: wtRow.repo || wtRow.displayName || '项目',
            hostId: host.id,
            windows: []
          }
          worktreeByKey.set(key, wt)
          targetHost.worktrees.push(wt)
        }
      }
      for (const entry of info.agents ?? []) {
        const key = `${host.id}:${entry.worktreeId}`
        let wt = worktreeByKey.get(key)
        if (!wt) {
          wt = {
            id: entry.worktreeId,
            name: entry.workspaceName || entry.repo || entry.worktreeId,
            repoName: entry.repo || entry.workspaceName || '项目',
            hostId: host.id,
            windows: []
          }
          worktreeByKey.set(key, wt)
          targetHost.worktrees.push(wt)
        }
        wt.windows.push({
          id: entry.agent.paneKey,
          paneKey: entry.agent.paneKey,
          title:
            entry.agent.conversationName ||
            entry.agent.displayName ||
            entry.agent.taskTitle ||
            entry.agent.agentType ||
            'Agent 窗口',
          agent: entry.agent.agentType || 'agent',
          status: mapRawAgentStatus(entry.agent.state)
        })
      }
    }

    for (const botRow of data.bots.rows) {
      if (botRow.kind !== 'bot') {
        continue
      }
      const host = ensure(botRow.pairedHostId, botRow.hostLabel)
      host.bots.push({
        id: botRow.bot.id,
        name: botRow.bot.name,
        hostId: botRow.pairedHostId,
        folderWorkspaceId: botRow.bot.folderWorkspaceId,
        chatSessionId: botRow.bot.chatSessionId ?? undefined
      })
    }

    return Array.from(hostMap.values())
  }, [data.bots.rows, data.connectedHosts, data.sortedHostCatalog, data.worktreeInfo])
}
