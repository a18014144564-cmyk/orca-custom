import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { useCodexArchivedThreads } from './sidebar-codex-thread-archive'
import {
  getDesktopRunningWindowsPrefs,
  toggleDesktopRunningWindowPinned
} from './sidebar-running-prefs'
import {
  closeDesktopChatTabsForDismissedRunningItems,
  dismissDesktopRunningForClosedTab,
  filterTabBarItemsForRunningMode,
  pickNextRunningTabId,
  publishDesktopRunningTabIndex,
  resetDesktopRunningTabIndexForTests
} from './sidebar-running-tab-sync'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'
import { setSidebarZoneMode } from './sidebar-zone-store'

function makeRunningChatItem(args: {
  worktreeId: string
  tabId: string
  sessionId: string
  title: string
  status?: DesktopRunningWindowItem['status']
  lastActivityAt?: number
}): DesktopRunningWindowItem {
  const paneKey = chatPaneKey(args.sessionId)
  return {
    key: `proj:${paneKey}`,
    kind: 'project',
    status: args.status ?? 'working',
    title: args.title,
    subtitle: '自用版本',
    hostId: 'local',
    deviceName: '本机',
    platform: 'win',
    lastActivityAt: args.lastActivityAt ?? 50_000,
    unread: false,
    thread: {
      paneKey,
      paneTitle: args.title,
      worktree: { id: args.worktreeId } as NonNullable<
        DesktopRunningWindowItem['thread']
      >['worktree'],
      tab: { id: args.tabId } as NonNullable<DesktopRunningWindowItem['thread']>['tab'],
      agentType: 'claude',
      latestTimestamp: args.lastActivityAt ?? 50_000,
      unread: false
    } as NonNullable<DesktopRunningWindowItem['thread']>
  }
}

describe('sidebar-running-tab-sync', () => {
  afterEach(() => {
    resetDesktopRunningTabIndexForTests()
    setSidebarZoneMode('all')
  })

  it('aligns right tab bar strictly to running tabs in running mode and leaves other modes untouched', () => {
    const items = [
      { id: 'tab-old', unifiedTabId: 'tab-old', type: 'agent-session' },
      { id: 'tab-run-1', unifiedTabId: 'tab-run-1', type: 'agent-session' },
      { id: 'tab-run-2', unifiedTabId: 'tab-run-2', type: 'agent-session' },
      { id: 'file-1', unifiedTabId: 'file-1', type: 'editor' }
    ]
    const sortableIds = items.map((i) => i.id)
    const unifiedTabByVisibleId = new Map<string, Pick<Tab, 'id' | 'entityId'>>([
      ['tab-old', { id: 'tab-old', entityId: 'sess-old' }],
      ['tab-run-1', { id: 'tab-run-1', entityId: 'sess-1' }],
      ['tab-run-2', { id: 'tab-run-2', entityId: 'sess-2' }],
      ['file-1', { id: 'file-1', entityId: 'path/a.ts' }]
    ])
    const runningTabIds = new Set(['tab-run-1', 'sess-1', 'tab-run-2', 'sess-2'])

    const filtered = filterTabBarItemsForRunningMode({
      orderedItems: items,
      sortableIds,
      activeVisibleTabId: 'tab-run-1',
      pinnedHomeId: null,
      unifiedTabByVisibleId,
      runningTabIds,
      runningModeActive: true
    })
    expect(filtered.filtered).toBe(true)
    expect(filtered.orderedItems.map((i) => i.id)).toEqual(['tab-run-1', 'tab-run-2', 'file-1'])
    expect(filtered.sortableIds).toEqual(['tab-run-1', 'tab-run-2', 'file-1'])

    // Outside running mode, preserve exact array references without filtering.
    const untouched = filterTabBarItemsForRunningMode({
      orderedItems: items,
      sortableIds,
      activeVisibleTabId: 'tab-run-1',
      pinnedHomeId: null,
      unifiedTabByVisibleId,
      runningTabIds,
      runningModeActive: false
    })
    expect(untouched.filtered).toBe(false)
    expect(untouched.orderedItems).toBe(items)
    expect(untouched.sortableIds).toBe(sortableIds)
  })

  it('picks the remaining running sibling on tab close instead of jumping to a hidden old tab', () => {
    const wt = 'wt-self'
    const tabs: Pick<Tab, 'id' | 'entityId' | 'contentType' | 'agentSessionAgent'>[] = [
      {
        id: 'tab-old',
        entityId: 'sess-old',
        contentType: 'agent-session',
        agentSessionAgent: 'claude'
      },
      {
        id: 'tab-run-1',
        entityId: 'sess-1',
        contentType: 'agent-session',
        agentSessionAgent: 'claude'
      },
      {
        id: 'tab-run-2',
        entityId: 'sess-2',
        contentType: 'agent-session',
        agentSessionAgent: 'claude'
      }
    ]
    publishDesktopRunningTabIndex(
      [
        makeRunningChatItem({
          worktreeId: wt,
          tabId: 'tab-run-1',
          sessionId: 'sess-1',
          title: '文件下载速度慢问题'
        }),
        makeRunningChatItem({
          worktreeId: wt,
          tabId: 'tab-run-2',
          sessionId: 'sess-2',
          title: '自制版需求开发'
        })
      ],
      { [wt]: tabs }
    )
    setSidebarZoneMode('running')

    // Even if tab-old was the previous MRU tab, closing tab-run-1 in running mode must land on tab-run-2.
    expect(
      pickNextRunningTabId(
        wt,
        'tab-run-1',
        ['tab-old', 'tab-run-1', 'tab-run-2'],
        ['tab-old', 'tab-run-1'],
        tabs
      )
    ).toBe('tab-run-2')

    setSidebarZoneMode('win')
    expect(
      pickNextRunningTabId(
        wt,
        'tab-run-1',
        ['tab-old', 'tab-run-1', 'tab-run-2'],
        ['tab-old', 'tab-run-1'],
        tabs
      )
    ).toBeNull()
  })

  it('dismisses and unpins the matching left Running entry immediately when closing a right tab', () => {
    const wt = 'wt-close-sync'
    const sessionId = 'sess-close-1'
    const item = makeRunningChatItem({
      worktreeId: wt,
      tabId: 'tab-close-1',
      sessionId,
      title: '测试关闭联动',
      status: 'idle',
      lastActivityAt: 80_000
    })
    publishDesktopRunningTabIndex([item], {
      [wt]: [
        {
          id: 'tab-close-1',
          entityId: sessionId,
          contentType: 'agent-session',
          agentSessionAgent: 'claude'
        }
      ]
    })
    if (!(item.key in (getDesktopRunningWindowsPrefs().pinnedAtByKey ?? {}))) {
      toggleDesktopRunningWindowPinned(item.key, 85_000)
    }
    expect(getDesktopRunningWindowsPrefs().pinnedAtByKey?.[item.key]).toBeDefined()

    dismissDesktopRunningForClosedTab(
      wt,
      { id: 'tab-close-1', entityId: sessionId, contentType: 'agent-session' },
      90_000
    )

    const prefs = getDesktopRunningWindowsPrefs()
    expect(prefs.dismissedAtByKey[item.key]).toBeGreaterThanOrEqual(90_000)
    expect(prefs.pinnedAtByKey?.[item.key]).toBeUndefined()
  })

  it('closes idle chat tabs on left Running dismiss without killing terminals or Bot Home chats', () => {
    const wt = 'wt-left-dismiss'
    const idleChat = makeRunningChatItem({
      worktreeId: wt,
      tabId: 'tab-idle-chat',
      sessionId: 'sess-idle-chat',
      title: '已完成任务',
      status: 'idle',
      lastActivityAt: 100_000
    })
    const workingChat = makeRunningChatItem({
      worktreeId: wt,
      tabId: 'tab-working-chat',
      sessionId: 'sess-working-chat',
      title: '仍在运行',
      status: 'working',
      lastActivityAt: 110_000
    })
    const botHomeChat = makeRunningChatItem({
      worktreeId: wt,
      tabId: 'tab-bot-home',
      sessionId: 'sess-bot-home',
      title: '大明白',
      status: 'idle',
      lastActivityAt: 105_000
    })
    const closedTabIds: string[] = []
    const closeUnifiedTab = vi.fn((tabId: string) => {
      closedTabIds.push(tabId)
    })

    closeDesktopChatTabsForDismissedRunningItems(
      [idleChat, workingChat, botHomeChat],
      {
        unifiedTabsByWorktree: {
          [wt]: [
            {
              id: 'tab-idle-chat',
              entityId: 'sess-idle-chat',
              contentType: 'agent-session',
              agentSessionAgent: 'claude'
            },
            {
              id: 'tab-working-chat',
              entityId: 'sess-working-chat',
              contentType: 'agent-session',
              agentSessionAgent: 'claude'
            },
            {
              id: 'tab-bot-home',
              entityId: 'sess-bot-home',
              contentType: 'agent-session',
              agentSessionAgent: 'claude'
            },
            {
              id: 'tab-term-1',
              entityId: 'term-1',
              contentType: 'terminal'
            }
          ]
        },
        closeUnifiedTab
      },
      (tab) => tab.id !== 'tab-bot-home'
    )

    expect(closedTabIds).toEqual(['tab-idle-chat'])
    expect(useCodexArchivedThreads).toBeTypeOf('function')
  })
})
