import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { mergeExternalArchivedCodexThreads } from './sidebar-codex-thread-archive'
import { dismissDesktopRunningWindows } from './sidebar-running-prefs'
import { matchingTabs } from './sidebar-running-tab-lookup'
import { removeClosedTabsFromRunningSnapshot } from './sidebar-running-tab-sync'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'

export type CloseableRunningTabLike = Pick<
  Tab,
  'id' | 'entityId' | 'contentType' | 'agentSessionAgent' | 'executionHostId'
> & {
  readonly customLabel?: string | null
}

export function closeDesktopChatTabsForDismissedRunningItems<TTab extends CloseableRunningTabLike>(
  items: readonly DesktopRunningWindowItem[],
  store: {
    readonly unifiedTabsByWorktree: Readonly<Record<string, readonly TTab[] | undefined>>
    readonly closeUnifiedTab: (tabId: string) => unknown
  },
  canCloseTab: (tab: TTab) => boolean
): void {
  const archived: Parameters<typeof mergeExternalArchivedCodexThreads>[0][number][] = []
  const tabIdsToClose: string[] = []
  const seenTabIds = new Set<string>()
  const closingTokensByWorktree = new Map<string, Set<string>>()
  const now = Date.now()

  for (const item of items) {
    const thread = item.thread
    if (!thread || item.status !== 'idle' || item.pinned) {
      continue
    }
    const worktreeId = thread.worktree.id
    const itemHostId = thread.worktree.hostId ?? item.hostId
    const tabs = store.unifiedTabsByWorktree[worktreeId] ?? []
    const matchedIds = new Set(matchingTabs(item, tabs).map((candidate) => candidate.id))
    const matchedTabs = tabs.filter((tab) => {
      if (!matchedIds.has(tab.id) || tab.contentType !== 'agent-session') {
        return false
      }
      const tabHostId = tab.executionHostId ?? LOCAL_EXECUTION_HOST_ID
      return tabHostId === itemHostId || tabHostId === item.hostId
    })
    for (const matched of matchedTabs) {
      if (seenTabIds.has(matched.id) || !canCloseTab(matched)) {
        continue
      }
      seenTabIds.add(matched.id)
      const tokens = closingTokensByWorktree.get(worktreeId) ?? new Set<string>()
      tokens.add(matched.id)
      if (matched.entityId) {
        tokens.add(matched.entityId)
      }
      closingTokensByWorktree.set(worktreeId, tokens)
      if (item.kind === 'project') {
        const customLabel = matched.customLabel?.trim() || ''
        archived.push({
          key: `thread:${thread.paneKey}`,
          title: customLabel || item.title,
          userNamed: Boolean(customLabel || thread.tab.customTitle),
          projectName: item.subtitle,
          worktreeId,
          hostId: matched.executionHostId ?? itemHostId,
          sessionId: matched.entityId,
          agentType: matched.agentSessionAgent ?? thread.agentType ?? null,
          timestamp: Math.max(item.lastActivityAt, now)
        })
      }
      tabIdsToClose.push(matched.id)
    }
  }
  if (archived.length > 0) {
    mergeExternalArchivedCodexThreads(archived)
  }
  // Drop all closing tabs from the running index first so batch close picks a remaining sibling.
  removeClosedTabsFromRunningSnapshot(closingTokensByWorktree)
  for (const tabId of tabIdsToClose) {
    store.closeUnifiedTab(tabId)
  }
}

export function dismissAndCloseDesktopRunningItems<TTab extends CloseableRunningTabLike>(
  items: readonly DesktopRunningWindowItem[],
  modelItems: readonly DesktopRunningWindowItem[],
  store: {
    readonly unifiedTabsByWorktree: Readonly<Record<string, readonly TTab[] | undefined>>
    readonly closeUnifiedTab: (tabId: string) => unknown
  },
  canCloseTab: (tab: TTab) => boolean
): void {
  const eligibleByKey = new Map(
    modelItems
      .filter((item) => item.status === 'idle' && !item.pinned)
      .map((item) => [item.key, item])
  )
  const eligibleItems = items.flatMap((item) => {
    const live = eligibleByKey.get(item.key)
    return live ? [live] : []
  })
  if (eligibleItems.length === 0) {
    return
  }
  dismissDesktopRunningWindows(
    eligibleItems.map((item) => ({ key: item.key, lastActivityAt: item.lastActivityAt }))
  )
  closeDesktopChatTabsForDismissedRunningItems(eligibleItems, store, canCloseTab)
}
