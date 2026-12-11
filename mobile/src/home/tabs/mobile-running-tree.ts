import {
  isAnyBotGroupMemberSession,
  REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX
} from '../../../../src/shared/bots/bot-group'
import { agentListTitle } from '../../agents/agent-list-row-text'
import {
  agentListRowKey,
  listedAgentVerdict,
  type AgentListRow
} from '../../agents/agent-list-rows'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import { agentDotState, agentRowTimeAt } from '../../worktree/agent-lineage/agent-row-display'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { MobileExpiredRunningWindowItem } from './mobile-running-expired'

export type MobileRunningDevicePlatform = 'win' | 'mac' | 'other'
export type MobileRunningWindowKind = 'project' | 'bot' | 'team'
export type MobileRunningWindowStatus = 'attention' | 'working' | 'idle'
export type MobileRunningSectionBucket = 'active' | 'pinned' | 'bot' | 'win' | 'mac' | 'other'

export type MobileRunningWindowItem = Readonly<{
  key: string
  kind: MobileRunningWindowKind
  status: MobileRunningWindowStatus
  title: string
  subtitle: string
  hostId: string
  deviceName: string
  platform: MobileRunningDevicePlatform
  lastActivityAt: number
  unread: boolean
  completedUnseen?: boolean
  pinned?: boolean
  parentGroupKey?: string
  isPrimaryInGroup?: boolean
  agentRow?: AgentListRow
  botRow?: HomeBotRow
}>

export type MobileRunningWindowTree = Readonly<{
  groupKey: string
  parent: MobileRunningWindowItem
  children: readonly MobileRunningWindowItem[]
  aggregateStatus: MobileRunningWindowStatus
  activeChildCount: number
  latestActivityAt: number
}>

export type MobileRunningDeviceGroup = Readonly<{
  bucket: MobileRunningSectionBucket
  label: string
  items: readonly MobileRunningWindowItem[]
  trees: readonly MobileRunningWindowTree[]
  activeCount: number
  distinctDeviceCount: number
}>

export type MobileRunningWindowsModel = Readonly<{
  items: readonly MobileRunningWindowItem[]
  trees: readonly MobileRunningWindowTree[]
  groupedByDevice: readonly MobileRunningDeviceGroup[]
  expiredItems: readonly MobileExpiredRunningWindowItem[]
  activeCount: number
  idleCount: number
}>

const STATUS_RANK: Record<MobileRunningWindowStatus, number> = { attention: 2, working: 1, idle: 0 }

export function compareMobileRunningItems(
  a: MobileRunningWindowItem,
  b: MobileRunningWindowItem
): number {
  return (
    STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
    Number(b.pinned === true) - Number(a.pinned === true) ||
    Number(b.completedUnseen === true) - Number(a.completedUnseen === true) ||
    b.lastActivityAt - a.lastActivityAt ||
    a.title.localeCompare(b.title)
  )
}

function higherStatus(
  a: MobileRunningWindowStatus,
  b: MobileRunningWindowStatus
): MobileRunningWindowStatus {
  return STATUS_RANK[b] > STATUS_RANK[a] ? b : a
}

export function buildMobileRunningTrees(
  items: readonly MobileRunningWindowItem[]
): readonly MobileRunningWindowTree[] {
  const byGroup = new Map<string, MobileRunningWindowItem[]>()
  const standalone: MobileRunningWindowTree[] = []

  for (const item of items) {
    if (!item.parentGroupKey) {
      standalone.push({
        groupKey: item.key,
        parent: item,
        children: [],
        aggregateStatus: item.status,
        activeChildCount: 0,
        latestActivityAt: item.lastActivityAt
      })
      continue
    }
    const bucket = byGroup.get(item.parentGroupKey)
    if (bucket) {
      bucket.push(item)
    } else {
      byGroup.set(item.parentGroupKey, [item])
    }
  }

  const trees: MobileRunningWindowTree[] = [...standalone]

  for (const [groupKey, members] of byGroup) {
    const primary = members.find((m) => m.isPrimaryInGroup)
    const sortedOthers = members.filter((m) => m !== primary).sort(compareMobileRunningItems)
    const parent = primary ?? sortedOthers[0]!
    const children = primary ? sortedOthers : sortedOthers.slice(1)

    let aggregateStatus: MobileRunningWindowStatus = parent.status
    let activeChildCount = 0
    let latestActivityAt = parent.lastActivityAt
    for (const child of children) {
      aggregateStatus = higherStatus(aggregateStatus, child.status)
      if (child.status === 'working' || child.status === 'attention') {
        activeChildCount += 1
      }
      if (child.lastActivityAt > latestActivityAt) {
        latestActivityAt = child.lastActivityAt
      }
    }

    trees.push({
      groupKey,
      parent,
      children,
      aggregateStatus,
      activeChildCount,
      latestActivityAt
    })
  }

  const treePinned = (t: MobileRunningWindowTree) =>
    t.parent.pinned === true || t.children.some((c) => c.pinned === true)
  const treeSuccess = (t: MobileRunningWindowTree) =>
    t.parent.completedUnseen === true || t.children.some((c) => c.completedUnseen === true)
  trees.sort(
    (a, b) =>
      STATUS_RANK[b.aggregateStatus] - STATUS_RANK[a.aggregateStatus] ||
      Number(treePinned(b)) - Number(treePinned(a)) ||
      Number(treeSuccess(b)) - Number(treeSuccess(a)) ||
      b.latestActivityAt - a.latestActivityAt ||
      a.parent.title.localeCompare(b.parent.title)
  )
  return trees
}

const MOBILE_SECTION_ORDER: readonly { bucket: MobileRunningSectionBucket; label: string }[] = [
  { bucket: 'active', label: '正在运行' },
  { bucket: 'pinned', label: '已置顶' },
  { bucket: 'bot', label: 'Bot' },
  { bucket: 'win', label: 'Win' },
  { bucket: 'mac', label: 'Mac' },
  { bucket: 'other', label: '其他' }
]

export function groupMobileRunningItemsBySection(items: readonly MobileRunningWindowItem[]): {
  trees: readonly MobileRunningWindowTree[]
  groupedByDevice: readonly MobileRunningDeviceGroup[]
  activeCount: number
  idleCount: number
} {
  let activeCount = 0
  let idleCount = 0
  for (const item of items) {
    if (item.status === 'attention' || item.status === 'working') {
      activeCount += 1
    } else {
      idleCount += 1
    }
  }
  const allTrees = buildMobileRunningTrees(items)
  const byBucket = new Map<
    MobileRunningSectionBucket,
    {
      trees: MobileRunningWindowTree[]
      items: MobileRunningWindowItem[]
      activeCount: number
      hostIds: Set<string>
    }
  >()
  for (const tree of allTrees) {
    const members = [tree.parent, ...tree.children]
    const isRunning = tree.aggregateStatus === 'attention' || tree.aggregateStatus === 'working'
    const isPinned = members.some((m) => m.pinned === true)
    const bucketKey: MobileRunningSectionBucket = isRunning
      ? 'active'
      : isPinned
        ? 'pinned'
        : tree.parent.kind === 'bot' || tree.parent.kind === 'team'
          ? 'bot'
          : tree.parent.platform
    const treeActive = members.filter((m) => m.status !== 'idle').length
    const entry = byBucket.get(bucketKey)
    if (entry) {
      entry.trees.push(tree)
      entry.items.push(...members)
      entry.activeCount += treeActive
      members.forEach((m) => entry.hostIds.add(m.hostId))
    } else {
      byBucket.set(bucketKey, {
        trees: [tree],
        items: [...members],
        activeCount: treeActive,
        hostIds: new Set(members.map((m) => m.hostId))
      })
    }
  }
  const groupedByDevice: MobileRunningDeviceGroup[] = []
  for (const { bucket, label } of MOBILE_SECTION_ORDER) {
    const entry = byBucket.get(bucket)
    if (entry && entry.trees.length > 0) {
      groupedByDevice.push({
        bucket,
        label,
        items: entry.items,
        trees: entry.trees,
        activeCount: entry.activeCount,
        distinctDeviceCount: entry.hostIds.size
      })
    }
  }
  return { trees: allTrees, groupedByDevice, activeCount, idleCount }
}

/** Returns items to dismiss when clearing a tree's parent card; empty while parent or any child is active or pinned. */
export function getDismissibleRunningTreeItems(
  tree: Pick<MobileRunningWindowTree, 'parent' | 'children' | 'activeChildCount'>
): readonly MobileRunningWindowItem[] {
  if (
    tree.parent.status !== 'idle' ||
    tree.activeChildCount > 0 ||
    tree.parent.pinned === true ||
    tree.children.some((c) => c.pinned === true)
  ) {
    return []
  }
  return [tree.parent, ...tree.children]
}

/**
 * Reads side-chat tabs inside each Bot's own home workspace directly from host agent entries,
 * so bot-launched side chats (even those with parentPaneKey or handoff prompts) are never lost.
 */
export function collectMobileBotHomeSideChats(args: {
  hostId: string
  connected: boolean
  info: HostWorktreeInfo | undefined
  botRowByHome: ReadonlyMap<string, HomeBotRow>
  botSessionIds: ReadonlySet<string>
  now: number
}): readonly { ownerBot: HomeBotRow; agentRow: AgentListRow }[] {
  const { hostId, connected, info, botRowByHome, botSessionIds, now } = args
  if (!info || botRowByHome.size === 0) {
    return []
  }
  const liveAgents = connected && !info.catalogUnavailable ? info.agents : undefined
  const live = liveAgents !== undefined
  const entries = liveAgents ?? info.lastSeenAgents ?? info.agents ?? []
  const out: { ownerBot: HomeBotRow; agentRow: AgentListRow }[] = []

  for (const entry of entries) {
    const ownerBot = botRowByHome.get(`${hostId}::${entry.worktreeId}`)
    if (!ownerBot) {
      continue
    }
    const { agent } = entry
    if (
      agent.paneKey.includes('bot-group-member-') ||
      agent.paneKey.includes(REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX) ||
      isAnyBotGroupMemberSession(agent.orcaSessionId)
    ) {
      continue
    }
    const colonIdx = agent.paneKey.indexOf(':')
    const paneSession = colonIdx !== -1 ? agent.paneKey.slice(colonIdx + 1) : ''
    if (
      (agent.orcaSessionId && botSessionIds.has(agent.orcaSessionId)) ||
      (paneSession && botSessionIds.has(paneSession))
    ) {
      continue
    }
    const verdict = listedAgentVerdict(agent)
    const dotState = !live ? 'idle' : verdict ? verdict.status : agentDotState(agent, now)
    const title = verdict?.title.trim() || agentListTitle(agent)
    out.push({
      ownerBot,
      agentRow: {
        key: agentListRowKey(hostId, agent.paneKey),
        hostId,
        entry,
        title,
        forked: agent.conversationForked === true && title === agent.conversationName?.trim(),
        dotState,
        timeAt: verdict?.sortAt ?? agentRowTimeAt(agent),
        stale: !live,
        offline: !connected,
        unread: live && verdict ? verdict.unread : undefined,
        clearable: false,
        depth: 0,
        workers: []
      }
    })
  }
  return out
}
