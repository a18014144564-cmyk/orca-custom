import { collectMobileBotHomeSideChats } from './mobile-running-side-chats'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  isDispatchBoundBotHome,
  isDispatchBoundPaneOrSession,
  type DispatchBoundWindowIndex
} from '../../../../src/shared/dispatch/dispatch-window-sync'
import { agentDotState, agentRowTimeAt } from '../../worktree/agent-lineage/agent-row-display'
import { agentStatusGroup, hostAgents, listedAgentVerdict } from '../../agents/agent-list-rows'
import { botHomeWorktreeId } from '../../bots/core/host-bots-read'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HomeAgentEntry, HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { FoldableStageTarget } from '../foldable/foldable-stage-types'
import {
  collectTeamBotFilterContext,
  collectTeamDelegatedActivity,
  indexBotHomeRows,
  isDispatchedOrTeamWorkerRow,
  resolveBotRowForRunning
} from './mobile-running-filters'
import type { MobileRunningWindowItem } from './mobile-running-tree'

// A relayed pane has a different routing key from the same session on its own desktop.
export function runningWorktreeInfo(input: {
  hosts: readonly { id: string }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
}): Record<string, HostWorktreeInfo> {
  const result: Record<string, HostWorktreeInfo> = {}
  const identity = ({ agent, worktreeId }: HomeAgentEntry) =>
    agent.orcaSessionId || JSON.stringify([worktreeId, agent.paneKey])
  const direct = (entry: HomeAgentEntry) =>
    !entry.executionHost || entry.executionHost.id === 'local'
  const liveDirect = new Set<string>()
  const liveRelay = new Set<string>()
  const cachedDirect = new Set<string>()
  const lists = []
  for (const { id } of input.hosts) {
    const info = input.worktreeInfo[id]
    if (!info) {
      continue
    }
    result[id] = info
    const live = input.hostStates[id] === 'connected' && !info.catalogUnavailable && !!info.agents
    const field = live || !info.lastSeenAgents ? 'agents' : 'lastSeenAgents'
    const entries = info[field]
    if (!entries) {
      continue
    }
    lists.push({ id, info, field, entries, live })
    for (const entry of entries) {
      if (direct(entry)) {
        const local = live ? liveDirect : cachedDirect
        local.add(identity(entry))
      } else if (live) {
        liveRelay.add(identity(entry))
      }
    }
  }
  for (const { id, info, field, entries, live } of lists) {
    const filtered = entries.filter((entry) => {
      const key = identity(entry)
      if (direct(entry)) {
        return live || !liveRelay.has(key)
      }
      return !liveDirect.has(key) && (live || (!cachedDirect.has(key) && !liveRelay.has(key)))
    })
    if (filtered.length !== entries.length) {
      result[id] = { ...info, [field]: filtered }
    }
  }
  return result
}

// The Bots tab folds every chat into its dot. Running already lists the live side chats.
export function resolveRunningHomeChat(
  hasActiveSideChat: boolean,
  ...args: Parameters<typeof resolveBotRowForRunning>
): (NonNullable<ReturnType<typeof resolveBotRowForRunning>> & { workerCount?: number }) | null {
  const [row] = args
  if (row.kind === 'bot' && !row.offline && row.pendingItemCount) {
    return { status: 'attention', lastActivityAt: row.activityAt, subtitle: row.preview }
  }
  const direct = resolveDirectHomeChat(hasActiveSideChat, ...args)
  if (row.kind !== 'bot' || row.offline || !row.bot?.chatSessionId) {
    return direct
  }
  const workers = row.chatWorkers?.get(row.bot.chatSessionId)
  if (!workers) {
    return direct
  }
  return {
    status: workers.waiting || direct?.status === 'attention' ? 'attention' : 'working',
    workerCount: workers.count,
    lastActivityAt: direct?.lastActivityAt ?? row.activityAt,
    subtitle: direct?.subtitle ?? row.preview
  }
}

function resolveDirectHomeChat(
  hasActiveSideChat: boolean,
  ...args: Parameters<typeof resolveBotRowForRunning>
): ReturnType<typeof resolveBotRowForRunning> {
  const [row, info, teamMembers, now] = args
  const resolved = resolveBotRowForRunning(...args)
  if (
    !hasActiveSideChat ||
    row.kind !== 'bot' ||
    !row.bot?.chatSessionId ||
    resolved?.status !== 'working' ||
    teamMembers.has(row.placeKey + '::' + row.bot.id) ||
    teamMembers.has('remote::' + row.bot.id)
  ) {
    return resolved
  }
  const id = row.bot.chatSessionId
  const pane = chatPaneKey(id)
  const direct = info[row.pairedHostId]?.agents?.find(
    (entry) =>
      (entry.executionHost?.id ?? 'local') === (row.executionHost ?? 'local') &&
      (entry.agent.orcaSessionId === id || entry.agent.paneKey === pane)
  )?.agent
  if (!direct) {
    return null
  }
  const verdict = listedAgentVerdict(direct)
  const group = agentStatusGroup(verdict?.status ?? agentDotState(direct, now))
  return {
    status: group === 'needs-you' ? 'attention' : group === 'working' ? 'working' : 'idle',
    lastActivityAt: verdict?.sortAt ?? agentRowTimeAt(direct),
    subtitle:
      [direct.taskTitle, direct.conversationName, direct.prompt].find(
        (text) => text?.trim() && text.trim() !== row.title
      ) || row.title
  }
}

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
  dispatchBound?: DispatchBoundWindowIndex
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
  const safeWorktreeInfo = runningWorktreeInfo(args)
  const teamCtx = collectTeamBotFilterContext(args.botRows)
  const { botSessionIds, teamMemberKeys } = teamCtx
  const botRowByHome = indexBotHomeRows(args.botRows)
  const activeOwners = new Set<string>()
  const delegatedByTeam = collectTeamDelegatedActivity(args.botRows, safeWorktreeInfo, teamCtx, now)
  for (const host of args.hosts) {
    const info = safeWorktreeInfo[host.id]
    const seenSideChatKeys = new Set<string>()
    for (const { agentRow, ownerBot } of collectMobileBotHomeSideChats({
      hostId: host.id,
      connected: args.hostStates[host.id] === 'connected',
      info,
      botRowByHome,
      botSessionIds,
      now
    })) {
      seenSideChatKeys.add(agentRow.key)
      if (
        agentRow.stale ||
        isDispatchBoundPaneOrSession(
          args.dispatchBound,
          agentRow.entry.agent.paneKey,
          agentRow.entry.agent.orcaSessionId
        )
      ) {
        continue
      }
      const group = agentStatusGroup(agentRow.dotState)
      if (group !== 'working' && group !== 'needs-you') {
        continue
      }
      activeOwners.add(ownerBot.key)
      consider(
        group === 'needs-you' ? 'attention' : 'working',
        agentRow.title,
        agentRow.entry.executionHost?.label ?? host.name
      )
    }
    const agentRows = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id,
      'single-chat'
    ).roots
    for (const agentRow of agentRows) {
      if (
        agentRow.stale ||
        seenSideChatKeys.has(agentRow.key) ||
        isDispatchBoundPaneOrSession(
          args.dispatchBound,
          agentRow.entry.agent.paneKey,
          agentRow.entry.agent.orcaSessionId
        )
      ) {
        continue
      }
      if (isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds)) {
        continue
      }
      const group = agentStatusGroup(agentRow.dotState)
      if (group !== 'working' && group !== 'needs-you') {
        continue
      }
      consider(
        group === 'needs-you' ? 'attention' : 'working',
        agentRow.title,
        agentRow.entry.executionHost?.label ?? host.name
      )
    }
  }
  for (const row of args.botRows) {
    if (
      row.kind === 'bot' &&
      !activeOwners.has(row.key) &&
      isDispatchBoundBotHome(args.dispatchBound, row.bot?.id, row.bot?.chatSessionId, true)
    ) {
      continue
    }
    const resolved = resolveRunningHomeChat(
      activeOwners.has(row.key),
      row,
      safeWorktreeInfo,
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
