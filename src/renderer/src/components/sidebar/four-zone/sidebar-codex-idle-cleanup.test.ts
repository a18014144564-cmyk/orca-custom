import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { DesktopExpiredRunningWindowItem } from './sidebar-running-tree'
import {
  selectExpiredRunningChatTabsToClose,
  selectIdleCodexChatTabsToArchiveAndClose,
  type IdleCleanupTabLike
} from './sidebar-codex-idle-cleanup'

function makeChatTab(
  id: string,
  entityId: string,
  label: string,
  extra?: Partial<IdleCleanupTabLike>
): IdleCleanupTabLike {
  return {
    id,
    entityId,
    contentType: 'agent-session',
    label,
    customLabel: null,
    isPinned: false,
    agentSessionAgent: 'codex',
    createdAt: 1_000,
    lastFocusedAt: 1_000,
    ...extra
  }
}

describe('selectIdleCodexChatTabsToArchiveAndClose', () => {
  it('archives and closes other idle chat tabs while keeping clicked target, running, pinned, and non-chat tabs', () => {
    const target = makeChatTab('tab-target', 'sess-target', '当前点开的对话')
    const idleOld1 = makeChatTab('tab-old-1', 'sess-old-1', '爬坡总指挥', { lastFocusedAt: 2_000 })
    const idleOld2 = makeChatTab('tab-old-2', 'sess-old-2', '运力爬坡', { lastFocusedAt: 3_000 })
    const runningTab = makeChatTab('tab-running', 'sess-running', '正在运行的对话')
    const pinnedTab = makeChatTab('tab-pinned', 'sess-pinned', '置顶对话', { isPinned: true })
    const browserTab: IdleCleanupTabLike = {
      id: 'tab-browser',
      entityId: 'browser-1',
      contentType: 'browser',
      label: '交互预览',
      customLabel: null,
      isPinned: false,
      createdAt: 1_000
    }

    const result = selectIdleCodexChatTabsToArchiveAndClose({
      worktreeId: 'folder:proj-nav',
      hostId: 'runtime:mac-1',
      projectName: '项目导航页',
      tabs: [idleOld1, idleOld2, runningTab, pinnedTab, browserTab, target],
      keepTabId: 'tab-target',
      isTabProtected: (tab) => tab.id === 'tab-running',
      now: 10_000
    })

    expect(result.tabIdsToClose).toEqual(['tab-old-1', 'tab-old-2'])
    expect(result.archived).toEqual([
      {
        key: `thread:${chatPaneKey('sess-old-1')}`,
        title: '爬坡总指挥',
        projectName: '项目导航页',
        worktreeId: 'folder:proj-nav',
        hostId: 'runtime:mac-1',
        sessionId: 'sess-old-1',
        agentType: 'codex',
        timestamp: 10_000
      },
      {
        key: `thread:${chatPaneKey('sess-old-2')}`,
        title: '运力爬坡',
        projectName: '项目导航页',
        worktreeId: 'folder:proj-nav',
        hostId: 'runtime:mac-1',
        sessionId: 'sess-old-2',
        agentType: 'codex',
        timestamp: 10_000
      }
    ])
  })

  it('does not close anything if an explicitly requested reopened chat tab has not arrived yet', () => {
    const idleOld = makeChatTab('tab-old', 'sess-old', '旧对话')
    const result = selectIdleCodexChatTabsToArchiveAndClose({
      worktreeId: 'folder:proj-nav',
      hostId: 'local',
      projectName: '项目导航页',
      tabs: [idleOld, makeChatTab('tab-old-2', 'sess-old-2', '旧对话2')],
      keepSessionId: 'sess-not-mounted-yet',
      isTabProtected: () => false,
      now: 10_000
    })

    expect(result.tabIdsToClose).toEqual([])
    expect(result.archived).toEqual([])
  })
})

describe('selectExpiredRunningChatTabsToClose', () => {
  it('archives and closes background expired idle chat tabs while keeping the foreground active tab', () => {
    const bgTab = makeChatTab('tab-bg', 'sess-bg', '后台已过期对话')
    const fgTab = makeChatTab('tab-fg', 'sess-fg', '前台正在看的对话')
    const makeExpired = (
      id: string,
      sessionId: string,
      title: string
    ): DesktopExpiredRunningWindowItem => ({
      disappearedAt: 9_000,
      item: {
        key: `proj:${chatPaneKey(sessionId)}`,
        kind: 'project',
        status: 'idle',
        title,
        subtitle: '项目导航页',
        hostId: 'runtime:mac-1',
        deviceName: 'Mac',
        platform: 'mac',
        lastActivityAt: 5_000,
        unread: false,
        thread: {
          paneKey: chatPaneKey(sessionId),
          worktree: { id: 'folder:proj-nav' },
          tab: { id },
          agentType: 'codex'
        } as DesktopExpiredRunningWindowItem['item']['thread']
      }
    })

    const result = selectExpiredRunningChatTabsToClose({
      expiredItems: [
        makeExpired('tab-bg', 'sess-bg', '后台已过期对话'),
        makeExpired('tab-fg', 'sess-fg', '前台正在看的对话')
      ],
      unifiedTabsByWorktree: { 'folder:proj-nav': [bgTab, fgTab] },
      activeWorktreeId: 'folder:proj-nav',
      activeTabIdByWorktree: { 'folder:proj-nav': 'tab-fg' },
      isTabProtected: () => false,
      now: 10_000
    })

    expect(result.tabIdsToClose).toEqual(['tab-bg'])
    expect(result.archived).toHaveLength(1)
    expect(result.archived[0]?.sessionId).toBe('sess-bg')
  })
})
