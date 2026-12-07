import { describe, expect, it } from 'vitest'
import { shouldKeepDesktopRunningWindow } from './sidebar-running-filters'
import {
  formatDesktopDisappearedAgo,
  getDesktopAutoExpiredAt,
  sortDesktopExpiredItems,
  type DesktopRunningWindowItem
} from './sidebar-running-tree'

function makeDesktopItem(
  key: string,
  title: string,
  status: DesktopRunningWindowItem['status'],
  lastActivityAt: number
): DesktopRunningWindowItem {
  return {
    key,
    kind: 'project',
    status,
    title,
    subtitle: 'proj',
    hostId: 'local',
    deviceName: '本机',
    platform: 'win',
    lastActivityAt,
    unread: false
  }
}

describe('desktop running auto-expired windows sorting & filtering', () => {
  const now = 10_000_000
  const idleHideMs = 15 * 60_000

  it('orders auto-expired windows newest-disappeared first and skips active/dismissed/never-hide', () => {
    const prefs = {
      idleHideMs,
      groupByDevice: true,
      dismissedAtByKey: { 'dismissed-1': now - 20 * 60_000 }
    }
    const candidates = [
      makeDesktopItem('older', '旧消失窗口', 'idle', now - 40 * 60_000),
      makeDesktopItem('newest', '刚消失窗口', 'idle', now - 16 * 60_000),
      makeDesktopItem('still-visible', '仍在列表', 'idle', now - 5 * 60_000),
      makeDesktopItem('working', '运行中', 'working', now - 60 * 60_000),
      makeDesktopItem('dismissed-1', '手动清理', 'idle', now - 25 * 60_000)
    ]
    const expired = candidates.flatMap((item) => {
      const disappearedAt = getDesktopAutoExpiredAt(item, prefs, now)
      return disappearedAt !== null ? [{ item, disappearedAt }] : []
    })
    const sorted = sortDesktopExpiredItems(expired)
    expect(sorted.map((e) => e.item.key)).toEqual(['newest', 'older'])
    expect(formatDesktopDisappearedAgo(sorted[0]!.disappearedAt, now)).toBe('1m 前消失')
    expect(formatDesktopDisappearedAgo(sorted[1]!.disappearedAt, now)).toBe('25m 前消失')

    expect(
      getDesktopAutoExpiredAt(
        candidates[0]!,
        { idleHideMs: null, groupByDevice: true, dismissedAtByKey: {} },
        now
      )
    ).toBeNull()
  })

  it('restores an expired window back to Running when clicked or re-run, and re-expires after idleHideMs', () => {
    const item = makeDesktopItem('exp-1', '已消失项目', 'idle', now - 40 * 60_000)
    const restoredPrefs = {
      idleHideMs,
      groupByDevice: true,
      dismissedAtByKey: {},
      restoredAtByKey: { 'exp-1': now - 2 * 60_000 }
    }
    expect(shouldKeepDesktopRunningWindow(item, restoredPrefs, now)).toBe(true)
    expect(getDesktopAutoExpiredAt(item, restoredPrefs, now)).toBeNull()

    // Re-expires once a full idleHideMs elapses past restoredAt.
    const later = now + idleHideMs
    expect(shouldKeepDesktopRunningWindow(item, restoredPrefs, later)).toBe(false)
    expect(getDesktopAutoExpiredAt(item, restoredPrefs, later)).toBe(now - 2 * 60_000 + idleHideMs)

    // Clicking an expired window also restores it when idleHideMs === 0 ("跑完即隐").
    const zeroPrefs = {
      idleHideMs: 0,
      groupByDevice: true,
      dismissedAtByKey: {},
      restoredAtByKey: { 'exp-1': now }
    }
    expect(shouldKeepDesktopRunningWindow(item, zeroPrefs, now)).toBe(true)
    expect(getDesktopAutoExpiredAt(item, zeroPrefs, now)).toBeNull()
  })
})
