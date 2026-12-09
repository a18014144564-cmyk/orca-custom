import { DEFAULT_REPO_BADGE_COLOR } from '../../../../src/shared/repository/appearance/repo-badge-color'
import type { RepoIcon } from '../../../../src/shared/repository/appearance/repo-icon'
import {
  agentStatusGroup,
  hostAgents,
  isBotOrWorkerWorktree,
  type AgentListRow
} from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { buildPlatformProjectGroups, type PlatformProjectItem } from './mobile-four-zone'
import {
  higherTone,
  mobileProjectTaskPriority,
  mobileTaskPriority,
  resolveMobileProjectMarks,
  TONE_PRIORITY
} from './mobile-codex-helpers'
import type { MobileArchivedCodexThread } from './mobile-codex-thread-archive'
import { mergeArchivedThreadsIntoProject } from './mobile-codex-vault-sync'

export {
  countMobilePlatformProjects,
  formatMobileRelativeTime,
  isExcludedMobileBotOrWorkerRow
} from './mobile-codex-helpers'

export type MobileCodexTone = 'working' | 'attention' | 'active' | 'idle'

export type MobileCodexProjectRow = Readonly<{
  key: string
  host: HostCatalogEntry
  repo: string
  markIcon: RepoIcon
  markColor: string
  primaryItem: PlatformProjectItem
  items: readonly PlatformProjectItem[]
  threads: readonly MobileCodexRecentRow[]
  openCount: number
  statusTone: MobileCodexTone
  unread: boolean
  lastActivityAt: number
}>

export type MobileCodexRecentRow = Readonly<{
  key: string
  kind: 'agent' | 'worktree'
  title: string
  projectName: string
  host: HostCatalogEntry
  worktreeId: string
  row: Worktree | null
  agentRow: AgentListRow | null
  markIcon: RepoIcon
  markColor: string
  statusTone: MobileCodexTone
  unread: boolean
  timestamp: number
  archived?: boolean
  archivedSessionId?: string | null
  archivedAgentType?: string | null
}>

export type MobileCodexProjectsModel = Readonly<{
  projects: readonly MobileCodexProjectRow[]
  recentItems: readonly MobileCodexRecentRow[]
  totalRecentCount: number
}>

function worktreeOpenCount(row: Worktree): number {
  const agentCount = Array.isArray(row.agents)
    ? row.agents.filter((a) => !a.paneKey.includes('bot-group-member-') && a.parentPaneKey == null)
        .length
    : 0
  return Math.max(agentCount, row.liveTerminalCount ?? 0)
}

function itemTone(item: PlatformProjectItem): MobileCodexTone {
  if (item.row.status === 'permission') {
    return 'attention'
  }
  if (item.working) {
    return 'working'
  }
  return item.unread || item.active ? 'active' : 'idle'
}

function agentTone(row: AgentListRow): MobileCodexTone {
  if (row.stale) {
    return row.unread ? 'active' : 'idle'
  }
  const group = agentStatusGroup(row.dotState)
  if (group === 'needs-you') {
    return 'attention'
  }
  if (group === 'working') {
    return 'working'
  }
  return row.unread ? 'active' : 'idle'
}

export function buildMobileCodexProjectsModel(args: {
  hosts: readonly HostCatalogEntry[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  hostStates: Readonly<Record<string, ConnectionState>>
  botHomeWorktreeIds: ReadonlySet<string>
  onlyActiveRecent: boolean
  archivedThreads?: readonly MobileArchivedCodexThread[]
  now?: number
}): MobileCodexProjectsModel {
  const now = args.now ?? Date.now()
  const groups = buildPlatformProjectGroups({
    hosts: args.hosts,
    worktreeInfo: args.worktreeInfo,
    botHomeWorktreeIds: args.botHomeWorktreeIds
  })
  const marksByGroupKey = resolveMobileProjectMarks(groups)
  const markByWorktreeKey = new Map<string, { icon: RepoIcon; color: string; repo: string }>()
  const validWorktreeKeys = new Set<string>()
  const hostById = new Map<string, HostCatalogEntry>(args.hosts.map((host) => [host.id, host]))

  const projects: MobileCodexProjectRow[] = groups.map((group) => {
    const mark = marksByGroupKey.get(group.key)!
    let openCount = 0
    let statusTone: MobileCodexTone = 'idle'
    let unread = false
    for (const item of group.items) {
      validWorktreeKeys.add(item.key)
      markByWorktreeKey.set(item.key, { icon: mark.icon, color: mark.color, repo: group.repo })
      openCount += worktreeOpenCount(item.row)
      statusTone = higherTone(statusTone, itemTone(item))
      unread = unread || item.unread
    }
    return {
      key: group.key,
      host: group.host,
      repo: group.repo,
      markIcon: mark.icon,
      markColor: mark.color,
      primaryItem: group.items[0]!,
      items: group.items,
      threads: [],
      openCount,
      statusTone,
      unread,
      lastActivityAt: group.lastActivityAt
    }
  })

  const allRecentRows: MobileCodexRecentRow[] = []
  const worktreeKeysWithAgent = new Set<string>()
  const threadsByWorktreeKey = new Map<string, MobileCodexRecentRow[]>()
  const safeWorktreeInfo: Record<string, HostWorktreeInfo> = {}
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    if (info) {
      safeWorktreeInfo[host.id] = info
    }
  }

  for (const host of args.hosts) {
    const hostAgentList = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id
    ).roots
    const info = args.worktreeInfo[host.id]
    for (const agentRow of hostAgentList) {
      const wtId = agentRow.entry.worktreeId
      if (agentRow.depth > 0 || args.botHomeWorktreeIds.has(wtId) || agentRow.entry.bot) {
        continue
      }
      const wtKey = `${host.id}::${wtId}`
      if (
        validWorktreeKeys.size > 0 &&
        !validWorktreeKeys.has(wtKey) &&
        isBotOrWorkerWorktree(wtId, {
          rows: info?.rows,
          workspaceLineage: info?.workspaceLineage,
          botHomeWorktreeIds: args.botHomeWorktreeIds,
          excludeBotHomeSelf: true
        })
      ) {
        continue
      }
      worktreeKeysWithAgent.add(wtKey)
      const mark = markByWorktreeKey.get(wtKey) ?? {
        icon: {
          type: 'letters' as const,
          text: (agentRow.entry.repo || agentRow.entry.workspaceName || '?')
            .slice(0, 2)
            .toUpperCase()
        },
        color: DEFAULT_REPO_BADGE_COLOR,
        repo: agentRow.entry.repo || agentRow.entry.workspaceName
      }
      const recentRow: MobileCodexRecentRow = {
        key: `agent:${agentRow.key}`,
        kind: 'agent',
        title: agentRow.title,
        projectName: mark.repo,
        host: hostById.get(host.id) ?? host,
        worktreeId: wtId,
        row: null,
        agentRow,
        markIcon: mark.icon,
        markColor: mark.color,
        statusTone: agentTone(agentRow),
        unread: agentRow.unread === true,
        timestamp: agentRow.timeAt
      }
      allRecentRows.push(recentRow)
      const list = threadsByWorktreeKey.get(wtKey)
      if (list) {
        list.push(recentRow)
      } else {
        threadsByWorktreeKey.set(wtKey, [recentRow])
      }
    }
  }

  const projectsWithThreads: MobileCodexProjectRow[] = projects
    .map((project) => {
      const liveThreads = project.items.flatMap((item) => threadsByWorktreeKey.get(item.key) ?? [])
      const threads = [
        ...mergeArchivedThreadsIntoProject(project, liveThreads, args.archivedThreads)
      ].sort(
        (a, b) =>
          Number(Boolean(a.archived)) - Number(Boolean(b.archived)) ||
          mobileTaskPriority(b.statusTone) - mobileTaskPriority(a.statusTone) ||
          b.timestamp - a.timestamp ||
          a.title.localeCompare(b.title)
      )
      const statusTone = threads.reduce(
        (acc, thread) => higherTone(acc, thread.statusTone),
        project.statusTone
      )
      return { ...project, threads, statusTone }
    })
    .sort(
      (a, b) =>
        mobileProjectTaskPriority(b) - mobileProjectTaskPriority(a) ||
        b.lastActivityAt - a.lastActivityAt ||
        a.repo.localeCompare(b.repo)
    )

  for (const project of projects) {
    for (const item of project.items) {
      if (
        worktreeKeysWithAgent.has(item.key) ||
        (!item.active && !item.working && !item.unread && item.lastActivityAt <= 0)
      ) {
        continue
      }
      allRecentRows.push({
        key: `wt:${item.key}`,
        kind: 'worktree',
        title: item.row.displayName?.trim() || project.repo,
        projectName: project.repo,
        host: item.host,
        worktreeId: item.row.worktreeId,
        row: item.row,
        agentRow: null,
        markIcon: project.markIcon,
        markColor: project.markColor,
        statusTone: itemTone(item),
        unread: item.unread,
        timestamp: item.lastActivityAt
      })
    }
  }

  allRecentRows.sort(
    (a, b) =>
      mobileTaskPriority(b.statusTone) - mobileTaskPriority(a.statusTone) ||
      b.timestamp - a.timestamp ||
      TONE_PRIORITY[b.statusTone] - TONE_PRIORITY[a.statusTone] ||
      a.title.localeCompare(b.title)
  )

  const recentItems = args.onlyActiveRecent
    ? allRecentRows.filter(
        (row) => row.statusTone === 'working' || row.statusTone === 'attention' || row.unread
      )
    : allRecentRows

  return { projects: projectsWithThreads, recentItems, totalRecentCount: allRecentRows.length }
}
