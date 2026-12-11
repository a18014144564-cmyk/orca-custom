import { describe, expect, it } from 'vitest'
import type { HostWorktreeInfo } from '../../worktrees/host-worktrees-store'
import type { HomeBotRow } from '../bots/home-bot-rows'
import {
  formatMobileDisappearedAgo,
  getMobileAutoExpiredAt,
  shouldKeepMobileRunningWindow,
  sortMobileExpiredItems
} from './mobile-running-expired'
import {
  getDismissibleRunningTreeItems,
  groupMobileRunningItemsBySection,
  type MobileRunningWindowItem
} from './mobile-running-tree'
import {
  buildMobileRunningWindows,
  countActiveMobileRunningWindows
} from './mobile-running-windows'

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
    expect(
      getDismissibleRunningTreeItems({
        parent: { ...idleParent, pinned: true },
        children: [idleChild],
        activeChildCount: 0
      })
    ).toEqual([])
  })

  it('protects pinned items from expiration and partitions active -> pinned -> device sections', () => {
    const oldPinned = makeMobileItem('m-pin', '常驻任务', 'idle', now - 120 * 60_000)
    const prefs = {
      idleHideMs,
      groupByDevice: true,
      dismissedAtByKey: {},
      pinnedAtByKey: { 'm-pin': now - 5_000 }
    }
    expect(shouldKeepMobileRunningWindow(oldPinned, prefs, now)).toBe(true)
    expect(getMobileAutoExpiredAt(oldPinned, prefs, now)).toBeNull()

    const { groupedByDevice: sections } = groupMobileRunningItemsBySection([
      { ...makeMobileItem('m-mac-run', 'Mac运行中', 'working', now - 1_000), platform: 'mac' },
      { ...oldPinned, pinned: true },
      { ...makeMobileItem('m-bot-idle', '大明白', 'idle', now - 2_000), kind: 'bot' },
      makeMobileItem('m-win-idle', 'Win空闲', 'idle', now - 3_000)
    ])
    expect(sections.map((s) => s.bucket)).toEqual(['active', 'pinned', 'bot', 'win'])
    expect(sections[0]?.trees.map((t) => t.parent.key)).toEqual(['m-mac-run'])
    expect(sections[1]?.trees.map((t) => t.parent.key)).toEqual(['m-pin'])
  })

  it('includes running Bot side chats under the active section even when the Bot Home Chat is idle', () => {
    const winHost = {
      id: 'win-1',
      name: 'DESKTOP-WIN',
      credentialStatus: 'paired'
    } as unknown as Parameters<typeof buildMobileRunningWindows>[0]['hosts'][number]
    const botRows = [
      {
        key: 'place-1\nbot:bot-dmb',
        placeKey: 'place-1',
        kind: 'bot' as const,
        pairedHostId: 'win-1',
        hostLabel: 'DESKTOP-WIN',
        title: '大明白',
        preview: '主聊天已空闲',
        needsYou: 0,
        dot: null,
        activityAt: now - 6 * 60_000,
        unread: false,
        bot: {
          id: 'bot-dmb',
          name: '大明白',
          folderWorkspaceId: 'ws-dmb',
          chatSessionId: 'session-home'
        }
      }
    ] as unknown as HomeBotRow[]
    const worktreeInfo: Record<string, HostWorktreeInfo> = {
      'win-1': {
        hostId: 'win-1',
        totalWorktrees: 1,
        activeCount: 1,
        rows: [],
        agents: [
          {
            worktreeId: 'folder:ws-dmb',
            workspaceName: '大明白',
            repo: 'Bots',
            branch: '',
            agent: {
              paneKey: 'structured-agent-session-side-1:side-1',
              orcaSessionId: 'side-1',
              parentPaneKey: 'structured-agent-session-session-home:session-home',
              state: 'working',
              prompt: '──── From: 大明白 (handoff) ────\n首次打开 进去加载好慢',
              taskTitle: '首次打开 进去加载好慢',
              displayName: null,
              stateStartedAt: now - 5_000,
              updatedAt: now - 2_000
            }
          }
        ] as unknown as HostWorktreeInfo['agents']
      }
    }
    const common = {
      hosts: [winHost],
      hostStates: { 'win-1': 'connected' as const },
      worktreeInfo,
      botRows,
      botHomeWorktreeIds: new Set(['folder:ws-dmb']),
      now
    }
    expect(countActiveMobileRunningWindows(common)).toBe(1)
    const model = buildMobileRunningWindows({
      ...common,
      winHostIds: new Set(['win-1']),
      macHostIds: new Set(),
      prefs: { idleHideMs: 15 * 60_000, groupByDevice: true, dismissedAtByKey: {} }
    })
    expect(model.groupedByDevice.map((g) => g.bucket)).toEqual(['active'])
    const botTree = model.groupedByDevice[0]?.trees[0]
    expect(botTree?.parent.title).toBe('大明白')
    expect(botTree?.activeChildCount).toBe(1)
    expect(botTree?.children.map((c) => `${c.status}:${c.title}`)).toEqual([
      'working:首次打开 进去加载好慢'
    ])
  })
})
