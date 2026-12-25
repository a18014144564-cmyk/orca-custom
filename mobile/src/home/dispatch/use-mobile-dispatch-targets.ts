import { useMemo } from 'react'
import {
  mapRawAgentStatus,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import { collectBotHomeWorktreeIds } from '../tabs/mobile-four-zone'
import type { MobileHomeData } from '../use-mobile-home-data'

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
  branch?: string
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

export function useMobileDispatchTargets(
  data: MobileHomeData,
  getCachedRuntimeId: (hostId: string) => string | undefined
): MobileDispatchTargetHost[] {
  return useMemo(() => {
    const hostMap = new Map<string, MobileDispatchTargetHost>()
    const profileById = new Map(data.sortedHostCatalog.map((h) => [h.id, h]))
    const botHomeWorktreeIds = collectBotHomeWorktreeIds(data.bots.rows, true)
    const ensure = (hostId: string, label: string): MobileDispatchTargetHost => {
      let existing = hostMap.get(hostId)
      if (!existing) {
        const profile = profileById.get(hostId)
        const hostRuntimeId =
          profile?.lastKnownInstallationId || getCachedRuntimeId(hostId) || `legacy:${hostId}`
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
      const hiddenRepoIds = info.hiddenRepoIds?.length ? new Set(info.hiddenRepoIds) : null
      const lineageById = info.workspaceLineage
      const targetHost = ensure(host.id, host.name)
      for (const wtRow of info.rows ?? []) {
        if (hiddenRepoIds && wtRow.repoId && hiddenRepoIds.has(wtRow.repoId)) {
          continue
        }
        const lineage = lineageById?.[wtRow.worktreeId]
        const isBotOrWorkerLineage =
          lineage != null &&
          (lineage.origin === 'orchestration' ||
            lineage.capture?.source === 'bot-hand-over' ||
            Boolean(lineage.orchestrationRunId))
        if (
          wtRow.isArchived === true ||
          wtRow.botHome === true ||
          Boolean(wtRow.bot) ||
          wtRow.repo === 'Bots' ||
          botHomeWorktreeIds.has(JSON.stringify([host.id, wtRow.worktreeId])) ||
          isBotOrWorkerLineage
        ) {
          continue
        }
        const key = `${host.id}:${wtRow.worktreeId}`
        if (!worktreeByKey.has(key)) {
          const wt: MobileDispatchTargetWorktree = {
            id: wtRow.worktreeId,
            name: wtRow.displayName || wtRow.branch || wtRow.worktreeId,
            branch: wtRow.branch || undefined,
            repoName: wtRow.repo?.trim() || wtRow.displayName || 'Workspace',
            hostId: host.id,
            windows: []
          }
          worktreeByKey.set(key, wt)
          targetHost.worktrees.push(wt)
        }
      }
      // Only attach live agents onto already-admitted clean project worktrees.
      for (const entry of info.agents ?? []) {
        const key = `${host.id}:${entry.worktreeId}`
        const wt = worktreeByKey.get(key)
        if (!wt) {
          continue
        }
        wt.windows.push({
          id: entry.agent.paneKey,
          paneKey: entry.agent.paneKey,
          title:
            entry.agent.conversationName ||
            entry.agent.displayName ||
            entry.agent.taskTitle ||
            entry.agent.agentType ||
            'Agent',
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
  }, [
    data.bots.rows,
    data.connectedHosts,
    data.sortedHostCatalog,
    data.worktreeInfo,
    getCachedRuntimeId
  ])
}
