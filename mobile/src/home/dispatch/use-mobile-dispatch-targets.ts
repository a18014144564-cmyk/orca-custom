import { useMemo } from 'react'
import {
  formatCleanBranchName,
  mapRawAgentStatus,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import { useAllHostDescriptors } from '../../host-descriptors/host-descriptor-store'
import { buildMobileCodexProjectsModel } from '../tabs/mobile-codex-projects'
import {
  buildMobileHostGroupedProjects,
  resolveMobileHostProjectGroupConfig
} from '../tabs/mobile-codex-project-groups'
import {
  collectBotHomeWorktreeIds,
  partitionMobileHostsByPlatform,
  resolvePlatformConnectionHealth,
  type PlatformConnectionHealth
} from '../tabs/mobile-four-zone'
import { useSyncedMobileProjectGroupsByHost } from '../tabs/use-synced-mobile-project-groups'
import type { MobileHomeData } from '../use-mobile-home-data'

export type MobileDispatchPlatform = 'win' | 'mac' | 'other'

export type MobileDispatchTargetWindow = {
  id: string
  paneKey: string
  title: string
  agent: string
  status: DispatchWindowStatus
  worktreeId: string
  branch: string
}

export type MobileDispatchTargetWorktree = {
  id: string
  name: string
  branch: string
  repoName: string
  hostId: string
  windows: MobileDispatchTargetWindow[]
}

export type MobileDispatchTargetProject = {
  key: string
  repoName: string
  hostId: string
  primaryWorktree: MobileDispatchTargetWorktree
  worktrees: MobileDispatchTargetWorktree[]
  openWindowCount: number
}

export type MobileDispatchProjectGroupSection = {
  id: string
  name: string
  projects: MobileDispatchTargetProject[]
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
  platform: MobileDispatchPlatform
  connected: boolean
  projectGroups: MobileDispatchProjectGroupSection[]
  ungroupedProjects: MobileDispatchTargetProject[]
  projects: MobileDispatchTargetProject[]
  worktrees: MobileDispatchTargetWorktree[]
  bots: MobileDispatchTargetBot[]
}

export type MobileDispatchTargetsResult = {
  hosts: MobileDispatchTargetHost[]
  winHosts: MobileDispatchTargetHost[]
  macHosts: MobileDispatchTargetHost[]
  otherHosts: MobileDispatchTargetHost[]
  winHealth: PlatformConnectionHealth
  macHealth: PlatformConnectionHealth
}

export function useMobileDispatchTargets(
  data: MobileHomeData,
  getCachedRuntimeId: (hostId: string) => string | undefined
): MobileDispatchTargetsResult {
  const hostDescriptors = useAllHostDescriptors()
  const syncedGroupsByHost = useSyncedMobileProjectGroupsByHost(data.worktreeInfo)

  return useMemo(() => {
    const botHomeWorktreeIds = collectBotHomeWorktreeIds(data.bots.rows, true)
    const partitioned = partitionMobileHostsByPlatform(data.sortedHostCatalog, hostDescriptors)
    const platformByHostId = new Map<string, MobileDispatchPlatform>()
    for (const h of partitioned.winHosts) {
      platformByHostId.set(h.id, 'win')
    }
    for (const h of partitioned.macHosts) {
      platformByHostId.set(h.id, 'mac')
    }
    for (const h of partitioned.otherHosts) {
      platformByHostId.set(h.id, 'other')
    }

    const hostMap = new Map<string, MobileDispatchTargetHost>()
    const ensure = (hostId: string, label: string): MobileDispatchTargetHost => {
      let existing = hostMap.get(hostId)
      if (!existing) {
        const profile = data.sortedHostCatalog.find((h) => h.id === hostId)
        const hostRuntimeId =
          profile?.lastKnownInstallationId || getCachedRuntimeId(hostId) || `legacy:${hostId}`
        existing = {
          id: hostId,
          hostRuntimeId,
          label,
          platform: platformByHostId.get(hostId) ?? 'other',
          connected: data.hostStates[hostId] === 'connected',
          projectGroups: [],
          ungroupedProjects: [],
          projects: [],
          worktrees: [],
          bots: []
        }
        hostMap.set(hostId, existing)
      }
      return existing
    }

    for (const host of data.sortedHostCatalog) {
      if (data.hostStates[host.id] === 'connected' || data.worktreeInfo[host.id]) {
        ensure(host.id, host.name)
      }
    }

    for (const host of data.sortedHostCatalog) {
      const targetHost = hostMap.get(host.id)
      const info = data.worktreeInfo[host.id]
      if (!targetHost || !info) {
        continue
      }
      const model = buildMobileCodexProjectsModel({
        hosts: [host],
        worktreeInfo: data.worktreeInfo,
        hostStates: data.hostStates,
        botHomeWorktreeIds,
        onlyActiveRecent: false
      })
      const agentsByWtId = new Map<string, MobileDispatchTargetWindow[]>()
      const branchByWtId = new Map<string, string>()
      for (const proj of model.projects) {
        for (const item of proj.items) {
          branchByWtId.set(item.row.worktreeId, formatCleanBranchName(item.row.branch))
        }
      }
      for (const entry of info.agents ?? []) {
        const list = agentsByWtId.get(entry.worktreeId) ?? []
        list.push({
          id: entry.agent.paneKey,
          paneKey: entry.agent.paneKey,
          title:
            entry.agent.conversationName ||
            entry.agent.displayName ||
            entry.agent.taskTitle ||
            entry.agent.agentType ||
            'Agent',
          agent: entry.agent.agentType || 'agent',
          status: mapRawAgentStatus(entry.agent.state),
          worktreeId: entry.worktreeId,
          branch: branchByWtId.get(entry.worktreeId) ?? ''
        })
        agentsByWtId.set(entry.worktreeId, list)
      }

      const projectByKey = new Map<string, MobileDispatchTargetProject>()
      for (const row of model.projects) {
        const worktrees: MobileDispatchTargetWorktree[] = row.items.map((item) => {
          const cleanBranch = formatCleanBranchName(item.row.branch)
          return {
            id: item.row.worktreeId,
            name: item.row.displayName || cleanBranch || row.repo,
            branch: cleanBranch,
            repoName: row.repo,
            hostId: host.id,
            windows: agentsByWtId.get(item.row.worktreeId) ?? []
          }
        })
        const primaryId = row.primaryItem.row.worktreeId
        const primaryWorktree = worktrees.find((wt) => wt.id === primaryId) ?? worktrees[0]!
        const project: MobileDispatchTargetProject = {
          key: row.key,
          repoName: row.repo,
          hostId: host.id,
          primaryWorktree,
          worktrees,
          openWindowCount: worktrees.reduce((sum, wt) => sum + wt.windows.length, 0)
        }
        projectByKey.set(row.key, project)
        targetHost.projects.push(project)
        targetHost.worktrees.push(...worktrees)
      }

      const config = resolveMobileHostProjectGroupConfig({
        hostId: host.id,
        projects: model.projects,
        groupsByDesktopHost: syncedGroupsByHost
      })
      const grouped = buildMobileHostGroupedProjects({
        hostId: host.id,
        projects: model.projects,
        config,
        onlyActive: false
      })
      targetHost.projectGroups = grouped.groups
        .map((section) => ({
          id: section.group.id,
          name: section.group.name,
          projects: section.projects
            .map((p) => projectByKey.get(p.key))
            .filter((p): p is MobileDispatchTargetProject => p !== undefined)
        }))
        .filter((section) => section.projects.length > 0)
      targetHost.ungroupedProjects = grouped.ungroupedProjects
        .map((p) => projectByKey.get(p.key))
        .filter((p): p is MobileDispatchTargetProject => p !== undefined)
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

    const hosts = Array.from(hostMap.values())
    return {
      hosts,
      winHosts: hosts.filter((h) => h.platform === 'win'),
      macHosts: hosts.filter((h) => h.platform === 'mac'),
      otherHosts: hosts.filter((h) => h.platform === 'other'),
      winHealth: resolvePlatformConnectionHealth(partitioned.winHosts, data.hostStates),
      macHealth: resolvePlatformConnectionHealth(partitioned.macHosts, data.hostStates)
    }
  }, [
    data.bots.rows,
    data.hostStates,
    data.sortedHostCatalog,
    data.worktreeInfo,
    getCachedRuntimeId,
    hostDescriptors,
    syncedGroupsByHost
  ])
}
