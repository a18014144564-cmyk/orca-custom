import { formatMobileRelativeTime } from './mobile-codex-projects'
import { useEffect, useRef } from 'react'
import {
  markMobileRunningWindowSeen,
  markMobileRunningWindowsCompleted,
  type MobileRunningWindowsPrefs
} from './mobile-running-prefs'
import type { MobileRunningWindowItem } from './mobile-running-tree'

export type MobileExpiredRunningWindowItem = Readonly<{
  item: MobileRunningWindowItem
  disappearedAt: number
}>

const MAX_MOBILE_EXPIRED_WINDOWS = 50

export function resolveMobileEffectiveActivityAt(
  item: Pick<MobileRunningWindowItem, 'key' | 'lastActivityAt'>,
  prefs: MobileRunningWindowsPrefs
): number {
  return Math.max(
    item.lastActivityAt,
    prefs.restoredAtByKey?.[item.key] ?? 0,
    prefs.seenAtByKey?.[item.key] ?? 0
  )
}

function isMobileRestoredPastIdleHideZero(
  item: Pick<MobileRunningWindowItem, 'key' | 'lastActivityAt'>,
  prefs: MobileRunningWindowsPrefs
): boolean {
  const restoredAt = prefs.restoredAtByKey?.[item.key]
  return (
    restoredAt !== undefined && Number.isFinite(restoredAt) && restoredAt >= item.lastActivityAt
  )
}

export function shouldKeepMobileRunningWindow(
  item: Pick<MobileRunningWindowItem, 'key' | 'status' | 'lastActivityAt' | 'unread'>,
  prefs: MobileRunningWindowsPrefs,
  now: number
): boolean {
  if (item.status === 'attention' || item.status === 'working') {
    return true
  }
  if (prefs.pinnedAtByKey?.[item.key] !== undefined) {
    return true
  }
  const effectiveActivityAt = resolveMobileEffectiveActivityAt(item, prefs)
  if (!Number.isFinite(effectiveActivityAt) || effectiveActivityAt <= 0) {
    return false
  }
  const dismissedAt = prefs.dismissedAtByKey[item.key]
  if (dismissedAt !== undefined && effectiveActivityAt <= dismissedAt + 1000) {
    return false
  }
  if (prefs.idleHideMs === null || isMobileRunningWindowCompletedUnseen(item, prefs)) {
    return true
  }
  if (prefs.idleHideMs === 0) {
    return isMobileRestoredPastIdleHideZero(item, prefs)
  }
  return now - effectiveActivityAt < prefs.idleHideMs
}

/** Returns when an idle window auto-expired past `idleHideMs`, or null if active, dismissed, or never auto-hidden. */
export function getMobileAutoExpiredAt(
  item: Pick<MobileRunningWindowItem, 'key' | 'status' | 'lastActivityAt' | 'unread'>,
  prefs: MobileRunningWindowsPrefs,
  now: number
): number | null {
  if (item.status === 'attention' || item.status === 'working') {
    return null
  }
  if (prefs.pinnedAtByKey?.[item.key] !== undefined) {
    return null
  }
  const effectiveActivityAt = resolveMobileEffectiveActivityAt(item, prefs)
  if (!Number.isFinite(effectiveActivityAt) || effectiveActivityAt <= 0) {
    return null
  }
  const dismissedAt = prefs.dismissedAtByKey[item.key]
  if (dismissedAt !== undefined && effectiveActivityAt <= dismissedAt + 1000) {
    return null
  }
  if (prefs.idleHideMs === null || isMobileRunningWindowCompletedUnseen(item, prefs)) {
    return null
  }
  if (prefs.idleHideMs === 0) {
    return isMobileRestoredPastIdleHideZero(item, prefs) ? null : effectiveActivityAt
  }
  const disappearedAt = effectiveActivityAt + prefs.idleHideMs
  return now >= disappearedAt ? disappearedAt : null
}

export function sortMobileExpiredItems(
  expired: readonly MobileExpiredRunningWindowItem[]
): readonly MobileExpiredRunningWindowItem[] {
  return [...expired]
    .sort(
      (a, b) =>
        b.disappearedAt - a.disappearedAt ||
        b.item.lastActivityAt - a.item.lastActivityAt ||
        a.item.title.localeCompare(b.item.title)
    )
    .slice(0, MAX_MOBILE_EXPIRED_WINDOWS)
}

export function formatMobileDisappearedAgo(disappearedAt: number, now: number): string {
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

export function isMobileRunningWindowCompletedUnseen(
  item: {
    readonly key: string
    readonly status: 'attention' | 'working' | 'idle'
    readonly unread: boolean
    readonly lastActivityAt: number
  },
  prefs: MobileRunningWindowsPrefs
): boolean {
  if (item.status !== 'idle') {
    return false
  }
  const seenAt = prefs.seenAtByKey?.[item.key] ?? 0
  const completedAt = prefs.completedAtByKey?.[item.key] ?? 0
  if (completedAt > 0 && completedAt > seenAt) {
    return true
  }
  return item.unread && (seenAt === 0 || item.lastActivityAt > seenAt + 1000)
}

export function useTrackMobileRunningCompletion(
  items: readonly {
    readonly key: string
    readonly status: 'attention' | 'working' | 'idle'
    readonly lastActivityAt: number
    readonly unread?: boolean
  }[]
): void {
  const prevStatusRef = useRef<Map<string, 'attention' | 'working' | 'idle'>>(new Map())
  const prevUnreadRef = useRef<Map<string, boolean>>(new Map())
  useEffect(() => {
    const prev = prevStatusRef.current
    const prevUnread = prevUnreadRef.current
    const newlyCompleted: { key: string; lastActivityAt: number }[] = []
    const next = new Map<string, 'attention' | 'working' | 'idle'>()
    const nextUnread = new Map<string, boolean>()
    for (const item of items) {
      next.set(item.key, item.status)
      nextUnread.set(item.key, item.unread === true)
      const oldStatus = prev.get(item.key)
      if ((oldStatus === 'working' || oldStatus === 'attention') && item.status === 'idle') {
        newlyCompleted.push({ key: item.key, lastActivityAt: item.lastActivityAt })
      } else if (item.status === 'idle' && prevUnread.get(item.key) === true && !item.unread) {
        markMobileRunningWindowSeen(item)
      }
    }
    prevStatusRef.current = next
    prevUnreadRef.current = nextUnread
    if (newlyCompleted.length > 0) {
      markMobileRunningWindowsCompleted(newlyCompleted)
    }
  }, [items])
}

export function toggleRunningSetItem<T>(prev: ReadonlySet<T>, key: T): ReadonlySet<T> {
  const next = new Set(prev)
  if (next.has(key)) {
    next.delete(key)
  } else {
    next.add(key)
  }
  return next
}

export function formatRunningWindowAge(
  item: Pick<MobileRunningWindowItem, 'status' | 'lastActivityAt' | 'completedUnseen'>,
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
  const rel = formatMobileRelativeTime(item.lastActivityAt, now)
  return rel ? `空闲 ${rel}` : '空闲'
}
