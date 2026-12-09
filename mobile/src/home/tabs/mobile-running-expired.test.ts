import { describe, expect, it } from 'vitest'
import {
  formatMobileDisappearedAgo,
  getMobileAutoExpiredAt,
  shouldKeepMobileRunningWindow,
  sortMobileExpiredItems
} from './mobile-running-expired'
import { getDismissibleRunningTreeItems, type MobileRunningWindowItem } from './mobile-running-tree'

function makeMobileItem(
  key: string,
  title: string,
  status: MobileRunningWindowItem['status'],
  lastActivityAt: number
): MobileRunningWindowItem {
  return {
    key,
    kind: 'project',
    status,
    title,
    subtitle: 'proj',
    hostId: 'win-1',
    deviceName: 'Win',
    platform: 'win',
    lastActivityAt,
    unread: false
  }
}

describe('mobile running auto-expired windows sorting & filtering', () => {
  const now = 10_000_000
  const idleHideMs = 15 * 60_000

  it('orders auto-expired mobile windows newest-disappeared first and skips active/dismissed/never-hide', () => {
    const prefs = {
      idleHideMs,
      groupByDevice: true,
      dismissedAtByKey: { 'm-dismissed': now - 20 * 60_000 }
    }
    const candidates = [
      makeMobileItem('m-older', '更早消失', 'idle', now - 90 * 60_000),
      makeMobileItem('m-recent', '刚刚消失', 'idle', now - 15 * 60_000 - 20_000),
      makeMobileItem('m-active', '活跃中', 'attention', now - 60 * 60_000),
      makeMobileItem('m-dismissed', '手动清掉', 'idle', now - 25 * 60_000)
    ]
    const expired = candidates.flatMap((item) => {
      const disappearedAt = getMobileAutoExpiredAt(item, prefs, now)
      return disappearedAt !== null ? [{ item, disappearedAt }] : []
    })
    const sorted = sortMobileExpiredItems(expired)
    expect(sorted.map((e) => e.item.key)).toEqual(['m-recent', 'm-older'])
    expect(formatMobileDisappearedAgo(sorted[0]!.disappearedAt, now)).toBe('刚刚消失')
    expect(formatMobileDisappearedAgo(sorted[1]!.disappearedAt, now)).toBe('1h 前消失')

    expect(
      getMobileAutoExpiredAt(
        candidates[0]!,
        { idleHideMs: null, groupByDevice: true, dismissedAtByKey: {} },
        now
      )
    ).toBeNull()
  })

  it('restores an expired mobile window back to Running when tapped or re-run, and re-expires after idleHideMs', () => {
    const item = makeMobileItem('m-exp', '已消失项目', 'idle', now - 40 * 60_000)
    const restoredPrefs = {
      idleHideMs,
      groupByDevice: true,
      dismissedAtByKey: {},
      restoredAtByKey: { 'm-exp': now - 60_000 }
    }
    expect(shouldKeepMobileRunningWindow(item, restoredPrefs, now)).toBe(true)
    expect(getMobileAutoExpiredAt(item, restoredPrefs, now)).toBeNull()

    const later = now + idleHideMs
    expect(shouldKeepMobileRunningWindow(item, restoredPrefs, later)).toBe(false)
    expect(getMobileAutoExpiredAt(item, restoredPrefs, later)).toBe(now - 60_000 + idleHideMs)

    const zeroPrefs = {
      idleHideMs: 0,
      groupByDevice: true,
      dismissedAtByKey: {},
      restoredAtByKey: { 'm-exp': now }
    }
    expect(shouldKeepMobileRunningWindow(item, zeroPrefs, now)).toBe(true)
    expect(getMobileAutoExpiredAt(item, zeroPrefs, now)).toBeNull()
  })

  it('collects idle parent and idle children together for swipe-clear, and blocks clearing active trees', () => {
    const idleParent = makeMobileItem('bot:1', '大明白', 'idle', now - 60_000)
    const idleChild = makeMobileItem('bot-chat:1', '子标签', 'idle', now - 60_000)
    const workingParent = makeMobileItem('proj:1', 'Hermes', 'working', now)
    expect(
      getDismissibleRunningTreeItems({
        parent: idleParent,
        children: [idleChild],
        activeChildCount: 0
      }).map((i) => i.key)
    ).toEqual(['bot:1', 'bot-chat:1'])
    expect(
      getDismissibleRunningTreeItems({
        parent: idleParent,
        children: [workingParent],
        activeChildCount: 1
      })
    ).toEqual([])
    expect(
      getDismissibleRunningTreeItems({
        parent: workingParent,
        children: [idleChild],
        activeChildCount: 0
      })
    ).toEqual([])
  })
})
