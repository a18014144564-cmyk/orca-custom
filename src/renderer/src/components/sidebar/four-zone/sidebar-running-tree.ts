import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { HostPlatformBucket } from './sidebar-four-zone-model'
import type {
  DesktopRunningSectionBucket,
  DesktopRunningWindowKind,
  DesktopRunningWindowStatus
} from './sidebar-running-filters'

export type RunningTreeStatus = 'attention' | 'working' | 'idle'

export type DesktopRunningWindowItem = Readonly<{
  key: string
  kind: DesktopRunningWindowKind
  status: DesktopRunningWindowStatus
  title: string
  subtitle: string
  hostId: ExecutionHostId
  deviceName: string
  platform: HostPlatformBucket
  lastActivityAt: number
  unread: boolean
  parentGroupKey?: string
  isPrimaryInGroup?: boolean
  thread?: AgentPaneThread
  bot?: Bot
  group?: BotGroup
}>

export type DesktopRunningWindowTree = RunningWindowTreeNode<DesktopRunningWindowItem>

export type DesktopRunningDeviceGroup = Readonly<{
  bucket: DesktopRunningSectionBucket
  label: string
  items: readonly DesktopRunningWindowItem[]
  trees: readonly DesktopRunningWindowTree[]
  activeCount: number
  distinctDeviceCount: number
}>

export type DesktopRunningWindowsModel = Readonly<{
  items: readonly DesktopRunningWindowItem[]
  trees: readonly DesktopRunningWindowTree[]
  groupedByDevice: readonly DesktopRunningDeviceGroup[]
  activeCount: number
  attentionCount: number
  idleCount: number
}>

export type RunningTreeItemLike = Readonly<{
  key: string
  status: RunningTreeStatus
  title: string
  lastActivityAt: number
  parentGroupKey?: string
  isPrimaryInGroup?: boolean
}>

export type RunningWindowTreeNode<T extends RunningTreeItemLike> = Readonly<{
  groupKey: string
  parent: T
  children: readonly T[]
  aggregateStatus: RunningTreeStatus
  activeChildCount: number
  latestActivityAt: number
}>

const STATUS_RANK: Record<RunningTreeStatus, number> = { attention: 2, working: 1, idle: 0 }

export function compareRunningTreeItems<T extends RunningTreeItemLike>(a: T, b: T): number {
  return (
    STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
    b.lastActivityAt - a.lastActivityAt ||
    a.title.localeCompare(b.title)
  )
}

function higherStatus(a: RunningTreeStatus, b: RunningTreeStatus): RunningTreeStatus {
  return STATUS_RANK[b] > STATUS_RANK[a] ? b : a
}

/**
 * Groups running items belonging to the same parent window (Bot home or Project workspace)
 * into a parent card + indented child branches. Single-item groups keep `children: []`.
 */
export function buildRunningWindowTrees<T extends RunningTreeItemLike>(
  items: readonly T[]
): readonly RunningWindowTreeNode<T>[] {
  const byGroup = new Map<string, T[]>()
  const standalone: RunningWindowTreeNode<T>[] = []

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

  const trees: RunningWindowTreeNode<T>[] = [...standalone]

  for (const [groupKey, members] of byGroup) {
    const primary = members.find((m) => m.isPrimaryInGroup)
    const sortedOthers = members
      .filter((m) => m !== primary)
      .sort(compareRunningTreeItems)
    const parent = primary ?? sortedOthers[0]!
    const children = primary ? sortedOthers : sortedOthers.slice(1)

    let aggregateStatus: RunningTreeStatus = parent.status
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

  trees.sort(
    (a, b) =>
      STATUS_RANK[b.aggregateStatus] - STATUS_RANK[a.aggregateStatus] ||
      b.latestActivityAt - a.latestActivityAt ||
      a.parent.title.localeCompare(b.parent.title)
  )
  return trees
}
