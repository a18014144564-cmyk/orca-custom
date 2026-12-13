import { describe, expect, it } from 'vitest'
import {
  groupDesktopRunningItemsBySection,
  shouldKeepDesktopRunningWindow
} from './sidebar-running-filters'
import {
  moveDesktopRunningSectionOrder,
  reorderDesktopRunningSectionOrder
} from './sidebar-running-section-order'
import { resolveDesktopRunningQuestion } from './sidebar-running-question'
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

  it('protects pinned windows from expiration and buckets into fixed Win -> Bot -> Mac order', () => {
    const oldPinned = makeDesktopItem('d-pin', '置顶窗口', 'idle', now - 120 * 60_000)
    const prefs = {
      idleHideMs,
      groupByDevice: true,
      dismissedAtByKey: {},
      pinnedAtByKey: { 'd-pin': now - 5_000 }
    }
    expect(shouldKeepDesktopRunningWindow(oldPinned, prefs, now)).toBe(true)
    expect(getDesktopAutoExpiredAt(oldPinned, prefs, now)).toBeNull()

    const { groupedByDevice: sections } = groupDesktopRunningItemsBySection([
      { ...makeDesktopItem('d-mac-run', 'Mac运行中', 'working', now - 1_000), platform: 'mac' },
      { ...oldPinned, pinned: true },
      { ...makeDesktopItem('d-bot-idle', '大明白', 'idle', now - 2_000), kind: 'bot' },
      makeDesktopItem('d-win-idle', 'Win空闲', 'idle', now - 3_000)
    ])
    expect(sections.map((s) => s.bucket)).toEqual(['win', 'bot', 'mac'])
    // Pinned Win project floats above idle Win project inside the Win card.
    expect(sections[0]?.trees.map((t) => t.parent.key)).toEqual(['d-pin', 'd-win-idle'])
    expect(sections[1]?.trees.map((t) => t.parent.key)).toEqual(['d-bot-idle'])
    expect(sections[2]?.trees.map((t) => t.parent.key)).toEqual(['d-mac-run'])
  })

  it('extracts clean latest user questions and strips synthetic/command noise', () => {
    expect(resolveDesktopRunningQuestion('冯胜男凤宾站 先不管了')).toBe('冯胜男凤宾站 先不管了')
    expect(
      resolveDesktopRunningQuestion(
        '[Image #1] 看到了，后面我用 cora 也没问题了  orcaTabId: "tab-1"'
      )
    ).toBe('[Image #1] 看到了，后面我用 cora 也没问题了')
    expect(
      resolveDesktopRunningQuestion('──── From: Bot A\n---\n[Reply: orca orchestration reply]')
    ).toBe('')
    expect(resolveDesktopRunningQuestion('```json\n{"a":1}\n```')).toBe('')
  })

  it('reorders Win/Bot/Mac cards skipping hidden sections and drops empty cards when windows are dismissed', () => {
    const movedUp = moveDesktopRunningSectionOrder(['win', 'bot', 'mac', 'other'], 'mac', -1, [
      'bot',
      'mac'
    ])
    expect(movedUp).toEqual(['win', 'mac', 'bot', 'other'])
    const dragged = reorderDesktopRunningSectionOrder(movedUp, 'bot', 'win')
    expect(dragged).toEqual(['bot', 'win', 'mac', 'other'])

    const { groupedByDevice: ordered } = groupDesktopRunningItemsBySection(
      [
        { ...makeDesktopItem('m1', 'Mac任务', 'idle', now - 1_000), platform: 'mac' },
        { ...makeDesktopItem('b1', '大明白', 'idle', now - 2_000), kind: 'bot' },
        makeDesktopItem('w1', 'Win任务', 'idle', now - 3_000)
      ],
      dragged
    )
    expect(ordered.map((s) => s.bucket)).toEqual(['bot', 'win', 'mac'])

    // Dismissing the only Win window removes both the project and the Win card.
    const { groupedByDevice: afterWinDismissed } = groupDesktopRunningItemsBySection(
      [
        { ...makeDesktopItem('m1', 'Mac任务', 'idle', now - 1_000), platform: 'mac' },
        { ...makeDesktopItem('b1', '大明白', 'idle', now - 2_000), kind: 'bot' }
      ],
      dragged
    )
    expect(afterWinDismissed.map((s) => s.bucket)).toEqual(['bot', 'mac'])
  })
})
