import { agentStatusGroup, hostAgents } from '../../agents/agent-list-rows'
import { botHomeWorktreeId } from '../../bots/host-bots-read'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { FoldableStageTarget } from '../foldable/foldable-stage-types'
import {
  collectTeamBotFilterContext,
  collectTeamDelegatedActivity,
  indexBotHomeRows,
  isDispatchedOrTeamWorkerRow,
  resolveBotRowForRunning
} from './mobile-running-filters'
import { collectMobileBotHomeSideChats, type MobileRunningWindowItem } from './mobile-running-tree'

export type ActiveMobileRunningSummary = Readonly<{
  activeCount: number
  attentionCount: number
  topTitle: string
  topDevice: string
}>

export function isMobileRunningItemSelected(
  item: MobileRunningWindowItem,
  target: FoldableStageTarget | null | undefined
): boolean {
  if (!target || target.hostId !== item.hostId) {
    return false
  }
  if (item.kind === 'team' && item.botRow?.kind === 'group') {
    return target.kind === 'group' && target.groupId === item.botRow.group.id
  }
  if (item.agentRow) {
    if (target.kind !== 'session') {
      return false
    }
    if (target.paneKey && item.agentRow.entry.agent.paneKey) {
      return target.paneKey === item.agentRow.entry.agent.paneKey
    }
    return target.worktreeId === item.agentRow.entry.worktreeId
  }
  if (item.kind === 'bot' && item.botRow?.kind === 'bot') {
    return (
      target.kind === 'session' &&
      target.source === 'bot' &&
      target.worktreeId === botHomeWorktreeId(item.botRow.bot)
    )
  }
  return false
}

export function summarizeActiveMobileRunningWindows(args: {
  hosts: readonly HostCatalogEntry[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botRows: readonly HomeBotRow[]
  botHomeWorktreeIds: ReadonlySet<string>
  now?: number
}): ActiveMobileRunningSummary {
  const now = args.now ?? Date.now()
  let activeCount = 0
  let attentionCount = 0
  let topRank = -1
  let topTitle = ''
  let topDevice = ''
  const consider = (status: 'attention' | 'working', title: string, device: string) => {
    activeCount += 1
    if (status === 'attention') {
      attentionCount += 1
    }
    const rank = status === 'attention' ? 2 : 1
    if (rank > topRank) {
      topRank = rank
      topTitle = title
      topDevice = device
    }
  }
  const teamCtx = collectTeamBotFilterContext(args.botRows)
  const { botSessionIds, teamMemberKeys } = teamCtx
  const botRowByHome = indexBotHomeRows(args.botRows)
  const delegatedByTeam = collectTeamDelegatedActivity(
    args.botRows,
    args.worktreeInfo,
    teamCtx,
    now
  )
  const safeWorktreeInfo: Record<string, HostWorktreeInfo> = {}
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    if (info) {
      safeWorktreeInfo[host.id] = info
    }
  }
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    const seenSideChatKeys = new Set<string>()
    for (const { agentRow } of collectMobileBotHomeSideChats({
      hostId: host.id,
      connected: args.hostStates[host.id] === 'connected',
      info,
      botRowByHome,
      botSessionIds,
      now
    })) {
      seenSideChatKeys.add(agentRow.key)
      if (agentRow.stale) {
        continue
      }
      const group = agentStatusGroup(agentRow.dotState)
      if (group !== 'working' && group !== 'needs-you') {
        continue
      }
      consider(group === 'needs-you' ? 'attention' : 'working', agentRow.title, host.name)
    }
    const agentRows = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id
    ).roots
    for (const agentRow of agentRows) {
      if (agentRow.stale || seenSideChatKeys.has(agentRow.key)) {
        continue
      }
      if (isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds)) {
        continue
      }
      const group = agentStatusGroup(agentRow.dotState)
      if (group !== 'working' && group !== 'needs-you') {
        continue
      }
      consider(group === 'needs-you' ? 'attention' : 'working', agentRow.title, host.name)
    }
  }
  for (const row of args.botRows) {
    const resolved = resolveBotRowForRunning(
      row,
      args.worktreeInfo,
      teamMemberKeys,
      now,
      delegatedByTeam
    )
    if (resolved && (resolved.status === 'attention' || resolved.status === 'working')) {
      consider(resolved.status, row.title, row.hostLabel)
    }
  }
  return { activeCount, attentionCount, topTitle, topDevice }
}

export function countActiveMobileRunningWindows(args: {
  hosts: readonly HostCatalogEntry[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botRows: readonly HomeBotRow[]
  botHomeWorktreeIds: ReadonlySet<string>
  now?: number
}): number {
  return summarizeActiveMobileRunningWindows(args).activeCount
}
