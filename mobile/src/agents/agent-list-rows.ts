import {
  AGENT_LIST_STATUS_RANK,
  agentListStatusNeedsYou,
  type AgentListVerdict
} from '../../../src/shared/agent-status/presentation/agent-list-status'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { ConnectionState } from '../transport/connection/connection-state'
import {
  agentDotState,
  agentRowTimeAt,
  type AgentDotState
} from '../worktree/agent-lineage/agent-row-display'
import {
  flattenAgentRowLineage,
  type AgentRowNode
} from '../worktree/agent-lineage/agent-row-lineage'
import {
  isAnyBotGroupMemberSession,
  REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX
} from '../../../src/shared/bots/bot-group'
import { workspaceKeyOfRow } from '../../../src/shared/workspace/identity/workspace-scope'
import type { WorkspaceLineage } from '../../../src/shared/worktree/lineage-types'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { agentListTitle } from './agent-list-row-text'

function isWorkerLineageRecord(
  lineage:
    | Pick<WorkspaceLineage, 'origin' | 'capture' | 'orchestrationRunId' | 'taskId' | 'coordinatorHandle'>
    | undefined
): boolean {
  if (!lineage) {
    return false
  }
  return Boolean(
    lineage.origin === 'orchestration' ||
      lineage.capture?.source === 'bot-hand-over' ||
      lineage.capture?.source === 'orchestration-context' ||
      lineage.orchestrationRunId ||
      lineage.taskId ||
      lineage.coordinatorHandle
  )
}

function stripWorkspacePrefix(key: string | null | undefined): string | null {
  if (!key) {
    return null
  }
  return key.startsWith('worktree:') ? key.slice('worktree:'.length) : key
}

export function isBotOrWorkerWorktree(
  worktreeId: string,
  opts: {
    rows?: readonly Worktree[]
    workspaceLineage?: Readonly<Record<string, WorkspaceLineage | undefined>>
    botHomeWorktreeIds?: ReadonlySet<string>
    excludeBotHomeSelf?: boolean
  }
): boolean {
  const visited = new Set<string>()
  let cur: string | null = worktreeId
  for (let depth = 0; cur && depth < 8; depth += 1) {
    if (visited.has(cur)) {
      break
    }
    visited.add(cur)
    const stripped = stripWorkspacePrefix(cur)
    const isSelf = depth === 0
    if (
      (!isSelf || opts.excludeBotHomeSelf === true) &&
      (opts.botHomeWorktreeIds?.has(cur) || Boolean(stripped && opts.botHomeWorktreeIds?.has(stripped)))
    ) {
      return true
    }
    const lineage: WorkspaceLineage | undefined =
      opts.workspaceLineage?.[cur] ?? opts.workspaceLineage?.[workspaceKeyOfRow(cur)]
    if (isWorkerLineageRecord(lineage)) {
      return true
    }
    const row = opts.rows?.find(
      (candidate) => candidate.worktreeId === cur || (stripped !== null && candidate.worktreeId === stripped)
    )
    if (row) {
      if (isWorkerLineageRecord(row.crossStoreParent)) {
        return true
      }
      if (!isSelf || opts.excludeBotHomeSelf === true) {
        if (row.botHome === true || Boolean(row.bot) || row.repo === 'Bots') {
          return true
        }
      } else if (row.bot && !row.botHome) {
        return true
      }
    }
    const nextParent: string | null =
      lineage?.parentWorkspaceKey ??
      row?.workspaceLineage?.parentWorkspaceKey ??
      row?.parentWorktreeId ??
      null
    if (!nextParent || nextParent === cur) {
      break
    }
    cur = nextParent
  }
  return false
}

function isTeamOrWorkerAgentEntry(
  entry: HomeAgentEntry,
  info: HostWorktreeInfo | undefined
): boolean {
  const { agent, worktreeId } = entry
  const verdict = listedAgentVerdict(agent)
  if (
    agent.paneKey.includes('bot-group-member-') ||
    agent.paneKey.includes(REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX) ||
    isAnyBotGroupMemberSession(agent.orcaSessionId) ||
    agent.parentPaneKey != null ||
    verdict?.childOf != null ||
    verdict?.foldedChild === true
  ) {
    return true
  }
  return isBotOrWorkerWorktree(worktreeId, {
    rows: info?.rows,
    workspaceLineage: info?.workspaceLineage,
    excludeBotHomeSelf: false
  })
}

export type AgentStatusGroup = 'needs-you' | 'failed' | 'working' | 'done' | 'idle'

/** Desktop's status ranks cut into sections; only desktop's waiting-on-you states need the user. */
export function agentStatusGroup(state: AgentDotState): AgentStatusGroup {
  if (agentListStatusNeedsYou(state)) {
    return 'needs-you'
  }
  const rank = AGENT_LIST_STATUS_RANK[state]
  if (rank < AGENT_LIST_STATUS_RANK.working) {
    return 'failed'
  }
  if (rank <= AGENT_LIST_STATUS_RANK.monitoring) {
    return 'working'
  }
  return state === 'idle' ? 'idle' : 'done'
}

export type ListedAgentVerdict = Extract<AgentListVerdict, { listed: true }>

/** The desktop Agents list's row for this agent; undefined when the host sent no verdict. */
export function listedAgentVerdict(agent: RuntimeWorktreeAgentRow): ListedAgentVerdict | undefined {
  return agent.activity?.listed === true ? agent.activity : undefined
}

export type AgentListRow = Readonly<{
  key: string
  hostId: string
  entry: HomeAgentEntry
  title: string
  /** The title names a forked chat, drawn after the fork mark. */
  forked: boolean
  dotState: AgentDotState
  timeAt: number
  /** A copy from a read the desktop no longer backs: it claims no state. */
  stale: boolean
  /** Its desktop isn't connected, so the row can't open. */
  offline: boolean
  /** The desktop's read verdict; undefined when it gave none, so the phone claims nothing. */
  unread?: boolean
  /** A finished turn the desktop can clear from its Agents list. */
  clearable: boolean
  depth: number
  /** Nested workers in tree order; empty when workers are hidden. */
  workers: readonly AgentListRow[]
}>

export type AgentListInput = Readonly<{
  /** Paired desktops in Home's order. */
  hosts: readonly { id: string }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  now: number
  /** Writes sent but not yet read back, by row key. */
  pendingActivity?: Readonly<Record<string, AgentActivityChange>>
}>

/** A read or clear the phone asked its desktop for. */
export type AgentActivityChange = Readonly<{ unread: boolean } | { cleared: true }>

export function agentListRowKey(hostId: string, paneKey: string): string {
  return `${hostId}:${paneKey}`
}

export type HostAgents = {
  hostId: string
  roots: AgentListRow[]
  live: boolean
  offline: boolean
  seenAt?: number
}

export function hostAgents(input: AgentListInput, hostId: string): HostAgents {
  const info = input.worktreeInfo[hostId]
  const connected = input.hostStates[hostId] === 'connected'
  // Only this connection's own read may show states; anything else is what the agents last were.
  const liveAgents = connected && !info?.catalogUnavailable ? info?.agents : undefined
  const live = liveAgents !== undefined
  // A WSL host's pane keys are its own, so they never meet the desktop's.
  const rowKey = (server: string | undefined, paneKey: string) =>
    agentListRowKey(hostId, server ? `${server}:${paneKey}` : paneKey)
  const pending = (key: string) => input.pendingActivity?.[key]
  // Keep Bot Team chats and dispatched orchestration workers out of global single-chat agent lists.
  const entries = (liveAgents ?? info?.lastSeenAgents ?? info?.agents ?? []).filter((entry) => {
    if (isTeamOrWorkerAgentEntry(entry, info)) {
      return false
    }
    const change = pending(rowKey(entry.executionHost?.id, entry.agent.paneKey))
    return entry.agent.activity?.listed !== false && !(change && 'cleared' in change)
  })
  const entryByKey = new Map(
    entries.map((entry) => [rowKey(entry.executionHost?.id, entry.agent.paneKey), entry])
  )
  const toRow = (
    node: AgentRowNode,
    depth: number,
    server: string | undefined
  ): AgentListRow | null => {
    const key = rowKey(server, node.row.paneKey)
    const entry = entryByKey.get(key)
    if (!entry) {
      return null
    }
    const { agent } = entry
    const verdict = listedAgentVerdict(agent)
    // The desktop reads and clears only its own agents, so a WSL host's rows offer neither.
    const liveVerdict = live && !server ? verdict : undefined
    const change = pending(key)
    const title = verdict?.title.trim() || agentListTitle(agent)
    return {
      key,
      hostId,
      entry,
      title,
      forked: agent.conversationForked === true && title === agent.conversationName?.trim(),
      dotState: !live ? 'idle' : verdict ? verdict.status : agentDotState(agent, input.now),
      timeAt: verdict?.sortAt ?? agentRowTimeAt(agent),
      stale: !live,
      offline: !connected,
      // Read state is the desktop's call; a host that sends none gets no bell and no actions.
      unread: liveVerdict
        ? change && 'unread' in change
          ? change.unread
          : liveVerdict.unread
        : undefined,
      clearable: liveVerdict?.clearable === true,
      depth,
      workers: node.children.flatMap((child) => descendants(child, depth + 1, server))
    }
  }
  const descendants = (
    node: AgentRowNode,
    depth: number,
    server: string | undefined
  ): AgentListRow[] => {
    const row = toRow(node, depth, server)
    return row ? [{ ...row, workers: [] }, ...row.workers] : []
  }
  const byServer = new Map<string | undefined, HomeAgentEntry[]>()
  for (const entry of entries) {
    const server = entry.executionHost?.id
    const group = byServer.get(server)
    if (group) {
      group.push(entry)
    } else {
      byServer.set(server, [entry])
    }
  }
  // Lineage spans each host (workers often run in other workspaces); the host's own nesting wins.
  const roots = [...byServer].flatMap(([server, hostEntries]) => {
    const lineage = hostEntries.map(({ agent }) => {
      const verdict = listedAgentVerdict(agent)
      return verdict ? { ...agent, parentPaneKey: verdict.childOf ?? null } : agent
    })
    return flattenAgentRowLineage(lineage)
      .filter((node) => node.depth === 0)
      .map((node) => toRow(node, 0, server))
      .filter((row): row is AgentListRow => row !== null)
  })
  return { hostId, roots, live, offline: !connected, seenAt: info?.countsProvenAt }
}

export function everyRow(roots: readonly AgentListRow[]): AgentListRow[] {
  return roots.flatMap((row) => [row, ...row.workers])
}

export const asTopLevel = (row: AgentListRow): AgentListRow => ({ ...row, depth: 0, workers: [] })

export const newestFirst = (a: AgentListRow, b: AgentListRow): number => b.timeAt - a.timeAt

/** Desktop's status order, newest first within a status. */
export const byStatusThenRecent = (a: AgentListRow, b: AgentListRow): number =>
  AGENT_LIST_STATUS_RANK[a.dotState] - AGENT_LIST_STATUS_RANK[b.dotState] || newestFirst(a, b)

export function rowNeedsYou(row: AgentListRow): boolean {
  return !row.stale && agentStatusGroup(row.dotState) === 'needs-you'
}

/** Live agents that need the user, workers included: Feed's rows and both badge counts. */
export function selectAgentsNeedingYou(input: AgentListInput): AgentListRow[] {
  return input.hosts
    .flatMap((host) => everyRow(hostAgents(input, host.id).roots))
    .filter(rowNeedsYou)
    .map(asTopLevel)
    .sort(byStatusThenRecent)
}

const isActiveGroup = (state: AgentDotState): boolean => {
  const group = agentStatusGroup(state)
  return group === 'needs-you' || group === 'working'
}

/**
 * Agents that need the user or are working, workers included: Feed's Active rows. A computer still
 * reaching (`reaching`) keeps the rows its lost read last showed active, stale, so they hold their place.
 */
export function selectActiveAgents(
  input: AgentListInput,
  reaching: (hostId: string) => boolean = () => false
): AgentListRow[] {
  return input.hosts
    .flatMap((host) => everyRow(hostAgents(input, host.id).roots))
    .filter((row) =>
      row.stale
        ? reaching(row.hostId) &&
          isActiveGroup(
            listedAgentVerdict(row.entry.agent)?.status ?? agentDotState(row.entry.agent, input.now)
          )
        : isActiveGroup(row.dotState)
    )
    .map(asTopLevel)
    .sort(byStatusThenRecent)
}

/**
 * Active rows a computer will likely bring once its first read lands: the workspaces an earlier launch's
 * stored counts last called active. No agent is stored (K1), so a cold launch keeps only this much room;
 * counts read since `launchedAt`, or a read that failed, settle it.
 */
export function storedActiveCount(
  input: AgentListInput,
  reaching: (hostId: string) => boolean,
  launchedAt: number
): number {
  return input.hosts.reduce((total, host) => {
    const info = input.worktreeInfo[host.id]
    const stored =
      info !== undefined &&
      info.agents === undefined &&
      info.lastSeenAgents === undefined &&
      info.catalogUnavailable !== true &&
      (info.countsProvenAt ?? launchedAt) < launchedAt
    return stored && reaching(host.id) ? total + info.activeCount : total
  }, 0)
}

export function countAgentsNeedingYouByHost(
  rows: readonly AgentListRow[]
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const row of rows) {
    counts[row.hostId] = (counts[row.hostId] ?? 0) + 1
  }
  return counts
}
