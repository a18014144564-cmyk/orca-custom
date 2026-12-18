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
  isExcludedMobileProjectAgent,
  mobileProjectTaskPriority,
  mobileTaskPriority,
  resolveMobileProjectMarks,
  TONE_PRIORITY
} from './mobile-codex-project-activity'
import type { MobileArchivedCodexThread } from './mobile-codex-thread-archive'
import { mergeArchivedThreadsIntoProject } from './mobile-codex-vault-sync'

export {
  countMobilePlatformProjects,
  formatMobileRelativeTime,
  isExcludedMobileBotOrWorkerRow
} from './mobile-codex-project-activity'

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

export function projectItemTone(item: PlatformProjectItem): MobileCodexTone {
  if (item.working && item.row.status === 'permission') {
    return 'attention'
  }
  if (item.working) {
    return 'working'
  }
  return item.unread || item.active ? 'active' : 'idle'
}

export function projectIsWorking(project: MobileCodexProjectRow): boolean {
  return (
    project.statusTone === 'working' ||
    (project.statusTone === 'attention' &&
      (project.threads.some((thread) => thread.statusTone === 'working') ||
        project.items.some((item) => projectItemTone(item) === 'working')))
  )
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
  const safeWorktreeInfo: Record<string, HostWorktreeInfo> = {}
  const worktreesWithDetails = new Set<string>()
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    if (!info) {
      continue
    }
    safeWorktreeInfo[host.id] = info
    for (const entry of info.agents ?? info.lastSeenAgents ?? []) {
      worktreesWithDetails.add(`${host.id}::${entry.worktreeId}`)
    }
  }

  const projects: MobileCodexProjectRow[] = groups.map((group) => {
    const mark = marksByGroupKey.get(group.key)!
    const info = args.worktreeInfo[group.host.id]
    const live = args.hostStates[group.host.id] === 'connected' && !info?.catalogUnavailable
    // Prefer the same agent verdicts as Running over the workspace's coarse status.
    const items = group.items.map((item) => {
      const working =
        live &&
        !worktreesWithDetails.has(item.key) &&
        (item.row.status === 'working' || item.row.status === 'permission')
      return working === item.working ? item : { ...item, working }
    })
    let openCount = 0
    let statusTone: MobileCodexTone = 'idle'
    let unread = false
    for (const item of items) {
      validWorktreeKeys.add(item.key)
      markByWorktreeKey.set(item.key, { icon: mark.icon, color: mark.color, repo: group.repo })
      openCount += worktreeOpenCount(item.row)
      statusTone = higherTone(statusTone, projectItemTone(item))
      unread = unread || item.unread
    }
    return {
      key: group.key,
      host: group.host,
      repo: group.repo,
      markIcon: mark.icon,
      markColor: mark.color,
      primaryItem: items[0]!,
      items,
      threads: [],
      openCount,
      statusTone,
      unread,
      lastActivityAt: group.lastActivityAt
    }
  })

  const allRecentRows: MobileCodexRecentRow[] = []
  const threadsByWorktreeKey = new Map<string, MobileCodexRecentRow[]>()

  for (const host of args.hosts) {
    const hostAgentList = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id,
      'single-chat'
    ).roots
    const info = args.worktreeInfo[host.id]
    for (const agentRow of hostAgentList) {
      const { worktreeId: wtId, agent } = agentRow.entry
      if (isExcludedMobileProjectAgent(agentRow, args.botHomeWorktreeIds)) {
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
        title:
          agent.conversationName?.trim() || agent.taskTitle?.trim() || agent.agentType || 'Chat',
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
          mobileTaskPriority(b.statusTone) - mobileTaskPriority(a.statusTone) ||
          b.timestamp - a.timestamp ||
          a.title.localeCompare(b.title)
      )
      const statusTone = threads.reduce(
        (acc, thread) => higherTone(acc, thread.statusTone),
        project.statusTone
      )
      const unread = project.unread || liveThreads.some((thread) => thread.unread)
      return { ...project, threads, statusTone, unread }
    })
    .sort(
      (a, b) =>
        mobileProjectTaskPriority(b) - mobileProjectTaskPriority(a) ||
        b.lastActivityAt - a.lastActivityAt ||
        a.repo.localeCompare(b.repo)
    )

  for (const project of projectsWithThreads) {
    const archived = project.threads.filter((thread) => thread.archived)
    const archivedWorktrees = new Set(archived.map((thread) => thread.worktreeId))
    allRecentRows.push(...archived)
    for (const item of project.items) {
      if (
        archivedWorktrees.has(item.row.worktreeId) ||
        threadsByWorktreeKey.has(item.key) ||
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
        statusTone: projectItemTone(item),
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
