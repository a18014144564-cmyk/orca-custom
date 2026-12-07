import type { MobileRunningWindowsPrefs } from './mobile-running-prefs'
import type { MobileRunningWindowItem } from './mobile-running-tree'

export type MobileExpiredRunningWindowItem = Readonly<{
  item: MobileRunningWindowItem
  disappearedAt: number
}>

const MAX_MOBILE_EXPIRED_WINDOWS = 50

export function shouldKeepMobileRunningWindow(
  item: Pick<MobileRunningWindowItem, 'key' | 'status' | 'lastActivityAt'>,
  prefs: MobileRunningWindowsPrefs,
  now: number
): boolean {
  if (item.status === 'attention' || item.status === 'working') {
    return true
  }
  if (!Number.isFinite(item.lastActivityAt) || item.lastActivityAt <= 0) {
    return false
  }
  const dismissedAt = prefs.dismissedAtByKey[item.key]
  if (dismissedAt !== undefined && item.lastActivityAt <= dismissedAt + 1000) {
    return false
  }
  if (prefs.idleHideMs === null) {
    return true
  }
  if (prefs.idleHideMs === 0) {
    return false
  }
  return now - item.lastActivityAt < prefs.idleHideMs
}

/** Returns when an idle window auto-expired past `idleHideMs`, or null if active, dismissed, or never auto-hidden. */
export function getMobileAutoExpiredAt(
  item: Pick<MobileRunningWindowItem, 'key' | 'status' | 'lastActivityAt'>,
  prefs: MobileRunningWindowsPrefs,
  now: number
): number | null {
  if (item.status === 'attention' || item.status === 'working') {
    return null
  }
  if (!Number.isFinite(item.lastActivityAt) || item.lastActivityAt <= 0) {
    return null
  }
  const dismissedAt = prefs.dismissedAtByKey[item.key]
  if (dismissedAt !== undefined && item.lastActivityAt <= dismissedAt + 1000) {
    return null
  }
  if (prefs.idleHideMs === null) {
    return null
  }
  if (prefs.idleHideMs === 0) {
    return item.lastActivityAt
  }
  const disappearedAt = item.lastActivityAt + prefs.idleHideMs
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
