import { isBotChatTab } from '@/components/bots/bot-workspace'
import { shouldRetainStructuredAgentSessionLaunchTab } from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import { useAppStore } from '@/store'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  mergeExternalArchivedCodexThreads,
  type ArchivedCodexThread
} from './sidebar-codex-thread-archive'
import { entryStatusForRunning } from './sidebar-running-filters'
import { getDesktopRunningWindowsPrefs } from './sidebar-running-prefs'
import type { DesktopExpiredRunningWindowItem } from './sidebar-running-tree'

export type IdleCleanupTabLike = Pick<
  Tab,
  | 'id'
  | 'entityId'
  | 'contentType'
  | 'label'
  | 'customLabel'
  | 'generatedLabel'
  | 'aiVaultTitle'
  | 'isPinned'
  | 'agentSessionAgent'
  | 'lastFocusedAt'
  | 'createdAt'
>

export type IdleCodexCleanupSelection = Readonly<{
  archived: readonly ArchivedCodexThread[]
  tabIdsToClose: readonly string[]
}>

function resolveTabTitle(tab: IdleCleanupTabLike): string {
  const candidate =
    tab.customLabel?.trim() ||
    tab.generatedLabel?.trim() ||
    tab.aiVaultTitle?.title?.trim() ||
    tab.label?.trim()
  return candidate || '对话'
}

function matchesKeepTarget(
  tab: IdleCleanupTabLike,
  keep: {
    readonly keepTabId?: string | null
    readonly keepSessionId?: string | null
    readonly keepPaneKey?: string | null
  }
): boolean {
  if (keep.keepTabId && tab.id === keep.keepTabId) {
    return true
  }
  if (
    keep.keepSessionId &&
    (tab.entityId === keep.keepSessionId || tab.id === keep.keepSessionId)
  ) {
    return true
  }
  return Boolean(keep.keepPaneKey && chatPaneKey(tab.entityId) === keep.keepPaneKey)
}

/** Pure selector deciding which idle chat tabs in a workspace should be archived and closed when opening a target chat. */
export function selectIdleCodexChatTabsToArchiveAndClose<TTab extends IdleCleanupTabLike>(args: {
  worktreeId: string
  hostId: ExecutionHostId
  projectName: string
  tabs: readonly TTab[]
  keepTabId?: string | null
  keepSessionId?: string | null
  keepPaneKey?: string | null
  activeTabId?: string | null
  isTabProtected: (tab: TTab, paneKey: string) => boolean
  now?: number
}): IdleCodexCleanupSelection {
  const now = args.now ?? Date.now()
  const chatTabs = args.tabs.filter((tab) => tab.contentType === 'agent-session')
  if (chatTabs.length <= 1) {
    return { archived: [], tabIdsToClose: [] }
  }

  const hasExplicitKeep = Boolean(args.keepTabId || args.keepSessionId || args.keepPaneKey)
  let keptTab: TTab | undefined
  if (hasExplicitKeep) {
    keptTab = chatTabs.find((tab) => matchesKeepTarget(tab, args))
    // Guard: if the newly reopened chat tab has not arrived in store yet, never empty the workspace prematurely.
    if (!keptTab) {
      return { archived: [], tabIdsToClose: [] }
    }
  } else {
    keptTab =
      (args.activeTabId ? chatTabs.find((tab) => tab.id === args.activeTabId) : undefined) ??
      chatTabs.reduce((latest, tab) =>
        (tab.lastFocusedAt ?? tab.createdAt) >= (latest.lastFocusedAt ?? latest.createdAt)
          ? tab
          : latest
      )
  }

  const archived: ArchivedCodexThread[] = []
  const tabIdsToClose: string[] = []
  for (const tab of chatTabs) {
    if (keptTab && tab.id === keptTab.id) {
      continue
    }
    const paneKey = chatPaneKey(tab.entityId)
    if (tab.isPinned || args.isTabProtected(tab, paneKey)) {
      continue
    }
    archived.push({
      key: `thread:${paneKey}`,
      title: resolveTabTitle(tab),
      projectName: args.projectName,
      worktreeId: args.worktreeId,
      hostId: args.hostId,
      sessionId: tab.entityId || null,
      agentType: tab.agentSessionAgent ?? null,
      timestamp: Math.max(tab.lastFocusedAt ?? tab.createdAt, now)
    })
    tabIdsToClose.push(tab.id)
  }
  return { archived, tabIdsToClose }
}

function resolveActiveTabIdForWorktree(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string
): string | null {
  const groups = state.groupsByWorktree[worktreeId] ?? []
  const activeGroupId = state.activeGroupIdByWorktree[worktreeId]
  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0]
  return activeGroup?.activeTabId ?? null
}

function isChatTabProtectedInStore(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string,
  tab: Tab,
  paneKey: string,
  now: number
): boolean {
  if (tab.isPinned || isBotChatTab(tab, state)) {
    return true
  }
  if (shouldRetainStructuredAgentSessionLaunchTab(worktreeId, tab.entityId)) {
    return true
  }
  if (entryStatusForRunning(state.agentStatusByPaneKey.get(paneKey), now) !== 'idle') {
    return true
  }
  const pinnedMap = getDesktopRunningWindowsPrefs().pinnedAtByKey
  return Boolean(
    pinnedMap && (`proj:${paneKey}` in pinnedMap || `bot-chat:${paneKey}` in pinnedMap)
  )
}

/** Archives and closes idle sibling chat tabs in a workspace when opening a single chat or project from the Host directory. */
export function archiveAndCloseIdleCodexChatTabs(args: {
  worktreeId: string
  hostId: ExecutionHostId
  projectName?: string
  keepTabId?: string | null
  keepSessionId?: string | null
  keepPaneKey?: string | null
  now?: number
}): void {
  const now = args.now ?? Date.now()
  const state = useAppStore.getState()
  const tabs = state.unifiedTabsByWorktree[args.worktreeId] ?? []
  if (tabs.length <= 1) {
    return
  }
  const activeTabId = resolveActiveTabIdForWorktree(state, args.worktreeId)
  const { archived, tabIdsToClose } = selectIdleCodexChatTabsToArchiveAndClose({
    worktreeId: args.worktreeId,
    hostId: args.hostId,
    projectName: args.projectName ?? '',
    tabs,
    keepTabId: args.keepTabId,
    keepSessionId: args.keepSessionId,
    keepPaneKey: args.keepPaneKey,
    activeTabId,
    isTabProtected: (tab, paneKey) =>
      isChatTabProtectedInStore(state, args.worktreeId, tab, paneKey, now),
    now
  })
  if (archived.length > 0) {
    mergeExternalArchivedCodexThreads(archived)
  }
  for (const tabId of tabIdsToClose) {
    state.closeUnifiedTab(tabId, { preserveWorktreeSelection: true, recordInteraction: false })
  }
}

const autoClosedExpiredTabIds = new Set<string>()

export function resetAutoClosedExpiredTabsForTests(): void {
  autoClosedExpiredTabIds.clear()
}

/** Pure selector for auto-closing background idle chat tabs once they expire out of the left Running list. */
export function selectExpiredRunningChatTabsToClose<TTab extends IdleCleanupTabLike>(args: {
  expiredItems: readonly DesktopExpiredRunningWindowItem[]
  unifiedTabsByWorktree: Readonly<Record<string, readonly TTab[] | undefined>>
  activeWorktreeId: string | null
  activeTabIdByWorktree: Readonly<Record<string, string | null | undefined>>
  isTabProtected: (worktreeId: string, tab: TTab, paneKey: string) => boolean
  alreadyClosing?: ReadonlySet<string>
  now?: number
}): IdleCodexCleanupSelection {
  const now = args.now ?? Date.now()
  const archived: ArchivedCodexThread[] = []
  const tabIdsToClose: string[] = []
  const seenTabIds = new Set<string>()

  for (const { item } of args.expiredItems) {
    if (!item.thread || item.status !== 'idle' || item.pinned) {
      continue
    }
    const worktreeId = item.thread.worktree.id
    const matched = (args.unifiedTabsByWorktree[worktreeId] ?? []).find(
      (tab) =>
        tab.contentType === 'agent-session' &&
        (tab.id === item.thread!.tab.id ||
          tab.entityId === item.thread!.tab.id ||
          chatPaneKey(tab.entityId) === item.thread!.paneKey)
    )
    if (!matched || seenTabIds.has(matched.id) || args.alreadyClosing?.has(matched.id)) {
      continue
    }
    // Never yank a tab away while the user is actively viewing it in the foreground.
    if (
      args.activeWorktreeId === worktreeId &&
      args.activeTabIdByWorktree[worktreeId] === matched.id
    ) {
      continue
    }
    const paneKey = chatPaneKey(matched.entityId)
    if (matched.isPinned || args.isTabProtected(worktreeId, matched, paneKey)) {
      continue
    }
    seenTabIds.add(matched.id)
    archived.push({
      key: `thread:${paneKey}`,
      title: item.title || resolveTabTitle(matched),
      projectName: item.subtitle,
      worktreeId,
      hostId: item.hostId,
      sessionId: matched.entityId || null,
      agentType: matched.agentSessionAgent ?? item.thread.agentType ?? null,
      timestamp: Math.max(item.lastActivityAt, now)
    })
    tabIdsToClose.push(matched.id)
  }
  return { archived, tabIdsToClose }
}

/** Archives and closes background idle chat tabs that auto-expired out of the left Running list. */
export function closeExpiredDesktopRunningChatTabs(
  expiredItems: readonly DesktopExpiredRunningWindowItem[],
  now: number = Date.now()
): void {
  if (expiredItems.length === 0) {
    return
  }
  const state = useAppStore.getState()
  const activeTabIdByWorktree: Record<string, string | null> = {}
  if (state.activeWorktreeId) {
    activeTabIdByWorktree[state.activeWorktreeId] = resolveActiveTabIdForWorktree(
      state,
      state.activeWorktreeId
    )
  }
  const { archived, tabIdsToClose } = selectExpiredRunningChatTabsToClose({
    expiredItems,
    unifiedTabsByWorktree: state.unifiedTabsByWorktree,
    activeWorktreeId: state.activeWorktreeId,
    activeTabIdByWorktree,
    isTabProtected: (worktreeId, tab, paneKey) =>
      isChatTabProtectedInStore(state, worktreeId, tab, paneKey, now),
    alreadyClosing: autoClosedExpiredTabIds,
    now
  })
  if (archived.length > 0) {
    mergeExternalArchivedCodexThreads(archived)
  }
  for (const tabId of tabIdsToClose) {
    autoClosedExpiredTabIds.add(tabId)
    state.closeUnifiedTab(tabId, { preserveWorktreeSelection: true, recordInteraction: false })
  }
  // Drop entries whose tabs have already been removed so the guard set never grows unboundedly.
  for (const trackedId of autoClosedExpiredTabIds) {
    const stillPresent = Object.values(state.unifiedTabsByWorktree).some((list) =>
      list?.some((t) => t.id === trackedId)
    )
    if (!stillPresent) {
      autoClosedExpiredTabIds.delete(trackedId)
    }
  }
}
