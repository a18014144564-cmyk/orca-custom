import { useEffect, useEffectEvent, useRef } from 'react'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { HostPlatformBucket } from './sidebar-four-zone-model'
import {
  markDesktopRunningWindowSeen,
  markDesktopRunningWindowsCompleted,
  type DesktopRunningWindowsPrefs
} from './sidebar-running-prefs'
import {
  isDesktopRestoredPastIdleHideZero,
  resolveDesktopEffectiveActivityAt,
  type DesktopRunningSectionBucket,
  type DesktopRunningWindowKind,
  type DesktopRunningWindowStatus
} from './sidebar-running-filters'

export type RunningTreeStatus = 'attention' | 'working' | 'idle'

export type DesktopRunningWindowItem = Readonly<{
  key: string
  kind: DesktopRunningWindowKind
  status: DesktopRunningWindowStatus
  title: string
  subtitle: string
  /** Latest cleaned user prompt/question for this window, mirrored from mobile Running cards. */
  question?: string
  hostId: ExecutionHostId
  deviceName: string
  platform: HostPlatformBucket
  lastActivityAt: number
  unread: boolean
  completedUnseen?: boolean
  pinned?: boolean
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

export type DesktopExpiredRunningWindowItem = Readonly<{
  item: DesktopRunningWindowItem
  disappearedAt: number
}>

export type DesktopRunningWindowsModel = Readonly<{
  items: readonly DesktopRunningWindowItem[]
  trees: readonly DesktopRunningWindowTree[]
  groupedByDevice: readonly DesktopRunningDeviceGroup[]
  expiredItems: readonly DesktopExpiredRunningWindowItem[]
  activeCount: number
  attentionCount: number
  idleCount: number
}>

export type RunningTreeItemLike = Readonly<{
  key: string
  status: RunningTreeStatus
  title: string
  lastActivityAt: number
  completedUnseen?: boolean
  pinned?: boolean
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

export function formatDesktopRunningAge(
  item: { status: RunningTreeStatus; lastActivityAt: number; completedUnseen?: boolean },
  now: number = Date.now()
): string {
  if (item.status === 'attention') {
    return '待确认'
  }
  if (item.status === 'working') {
    return '运行中'
  }
  if (item.completedUnseen) {
    return '运行成功'
  }
  const deltaSec = Math.max(0, Math.floor((now - item.lastActivityAt) / 1000))
  if (deltaSec < 60) {
    return '空闲 刚刚'
  }
  const mins = Math.floor(deltaSec / 60)
  if (mins < 60) {
    return `空闲 ${mins}m`
  }
  const hours = Math.floor(mins / 60)
  if (hours < 24) {
    return `空闲 ${hours}h`
  }
  return `空闲 ${Math.floor(hours / 24)}d`
}

export function compareRunningTreeItems<T extends RunningTreeItemLike>(a: T, b: T): number {
  return (
    STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
    Number(b.pinned === true) - Number(a.pinned === true) ||
    Number(b.completedUnseen === true) - Number(a.completedUnseen === true) ||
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
    // Promote running / attention / newly completed subtabs ahead of an idle primary window (e.g. Bot Home Chat),
    // while keeping the primary window on top whenever tied in the same active/completed tier.
    const sorted = [...members].sort(
      (a, b) =>
        STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
        Number(b.completedUnseen === true) - Number(a.completedUnseen === true) ||
        Number(b.isPrimaryInGroup === true) - Number(a.isPrimaryInGroup === true) ||
        compareRunningTreeItems(a, b)
    )
    const parent = sorted[0]!
    const children = sorted.slice(1).sort(compareRunningTreeItems)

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

  const treePinned = (t: RunningWindowTreeNode<T>) =>
    t.parent.pinned === true || t.children.some((c) => c.pinned === true)
  const treeSuccess = (t: RunningWindowTreeNode<T>) =>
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

const MAX_EXPIRED_WINDOWS = 50

/** Returns the exact timestamp when an idle window auto-expired past `idleHideMs`, or null if not auto-expired. */
export function getDesktopAutoExpiredAt(
  item: Pick<DesktopRunningWindowItem, 'key' | 'status' | 'lastActivityAt'>,
  prefs: DesktopRunningWindowsPrefs,
  now: number
): number | null {
  if (item.status === 'attention' || item.status === 'working') {
    return null
  }
  if (prefs.pinnedAtByKey?.[item.key] !== undefined) {
    return null
  }
  const effectiveActivityAt = resolveDesktopEffectiveActivityAt(item, prefs)
  if (!Number.isFinite(effectiveActivityAt) || effectiveActivityAt <= 0) {
    return null
  }
  const dismissedAt = prefs.dismissedAtByKey[item.key]
  if (dismissedAt !== undefined && effectiveActivityAt <= dismissedAt + 1000) {
    return null
  }
  if (prefs.idleHideMs === null) {
    return null
  }
  if (prefs.idleHideMs === 0) {
    return isDesktopRestoredPastIdleHideZero(item, prefs) ? null : effectiveActivityAt
  }
  const disappearedAt = effectiveActivityAt + prefs.idleHideMs
  return now >= disappearedAt ? disappearedAt : null
}

export function sortDesktopExpiredItems(
  expired: readonly DesktopExpiredRunningWindowItem[]
): readonly DesktopExpiredRunningWindowItem[] {
  return [...expired]
    .sort(
      (a, b) =>
        b.disappearedAt - a.disappearedAt ||
        b.item.lastActivityAt - a.item.lastActivityAt ||
        a.item.title.localeCompare(b.item.title)
    )
    .slice(0, MAX_EXPIRED_WINDOWS)
}

export function formatDesktopDisappearedAgo(disappearedAt: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - disappearedAt) / 1000))
  if (diffSec < 60) {
    return '刚刚消失'
  }
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) {
    return `${mins}m 前消失`
  }
  const hours = Math.floor(mins / 60)
  if (hours < 24) {
    return `${hours}h 前消失`
  }
  return `${Math.floor(hours / 24)}d 前消失`
}

export function useTrackDesktopRunningCompletion<
  T extends {
    readonly key: string
    readonly status: 'attention' | 'working' | 'idle'
    readonly lastActivityAt: number
    readonly unread?: boolean
  }
>(
  items: readonly T[],
  isItemSelected: (item: T) => boolean,
  onCompleted?: (items: readonly T[]) => void
): void {
  const prevStatusRef = useRef<Map<string, 'attention' | 'working' | 'idle'>>(new Map())
  const prevUnreadRef = useRef<Map<string, boolean>>(new Map())
  const isSelected = useEffectEvent(isItemSelected)
  const notifyCompleted = useEffectEvent((completed: readonly T[]) => onCompleted?.(completed))
  useEffect(() => {
    const prev = prevStatusRef.current
    const prevUnread = prevUnreadRef.current
    const newlyCompleted: T[] = []
    const next = new Map<string, 'attention' | 'working' | 'idle'>()
    const nextUnread = new Map<string, boolean>()
    for (const item of items) {
      next.set(item.key, item.status)
      nextUnread.set(item.key, item.unread === true)
      const oldStatus = prev.get(item.key)
      if (
        (oldStatus === 'working' || oldStatus === 'attention') &&
        item.status === 'idle' &&
        !isSelected(item)
      ) {
        newlyCompleted.push(item)
      } else if (item.status === 'idle' && prevUnread.get(item.key) === true && !item.unread) {
        markDesktopRunningWindowSeen(item)
      }
    }
    prevStatusRef.current = next
    prevUnreadRef.current = nextUnread
    if (newlyCompleted.length > 0) {
      markDesktopRunningWindowsCompleted(newlyCompleted)
      notifyCompleted(newlyCompleted)
    }
  }, [items])
}
