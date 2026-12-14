import { useSyncExternalStore } from 'react'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { pickNextActiveTab } from '@/store/slices/tabs/tab-selection-history'
import { mergeExternalArchivedCodexThreads } from './sidebar-codex-thread-archive'
import { dismissDesktopRunningWindows } from './sidebar-running-prefs'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'
import { getSidebarZoneMode } from './sidebar-zone-store'

type RunningKeyRef = Readonly<{ key: string; lastActivityAt: number }>
type SyncTabLike = Pick<Tab, 'id' | 'entityId' | 'contentType' | 'agentSessionAgent'>

type RunningTabSyncSnapshot = Readonly<{
  published: boolean
  signature: string
  tabIdsByWorktree: ReadonlyMap<string, ReadonlySet<string>>
  entriesByToken: ReadonlyMap<string, readonly RunningKeyRef[]>
}>

const EMPTY_SNAPSHOT: RunningTabSyncSnapshot = {
  published: false,
  signature: '',
  tabIdsByWorktree: new Map(),
  entriesByToken: new Map()
}

let snapshot: RunningTabSyncSnapshot = EMPTY_SNAPSHOT
const listeners = new Set<() => void>()

function emitSnapshot(next: RunningTabSyncSnapshot): void {
  snapshot = next
  for (const listener of listeners) {
    listener()
  }
}

function addTokenRef(map: Map<string, RunningKeyRef[]>, token: string, ref: RunningKeyRef): void {
  if (!token) {
    return
  }
  const list = map.get(token) ?? []
  map.set(token, list)
  if (!list.some((existing) => existing.key === ref.key)) {
    list.push(ref)
  }
}

function addWorktreeToken(
  tabIdsByWorktree: Map<string, Set<string>>,
  entriesByToken: Map<string, RunningKeyRef[]>,
  worktreeId: string,
  token: string | null | undefined,
  ref: RunningKeyRef
): void {
  if (!token) {
    return
  }
  const set = tabIdsByWorktree.get(worktreeId) ?? new Set<string>()
  tabIdsByWorktree.set(worktreeId, set)
  set.add(token)
  addTokenRef(entriesByToken, token, ref)
  addTokenRef(entriesByToken, `${worktreeId}::${token}`, ref)
}

function findMatchingUnifiedTabsForItem(
  item: DesktopRunningWindowItem,
  worktreeTabs: readonly SyncTabLike[]
): readonly SyncTabLike[] {
  if (item.thread) {
    const { tab: threadTab, paneKey } = item.thread
    return worktreeTabs.filter(
      (tab) =>
        tab.id === threadTab.id ||
        tab.entityId === threadTab.id ||
        (tab.contentType === 'agent-session' && chatPaneKey(tab.entityId) === paneKey)
    )
  }
  const sid = item.bot?.chatSessionId
  return sid
    ? worktreeTabs.filter(
        (tab) => tab.contentType === 'agent-session' && (tab.entityId === sid || tab.id === sid)
      )
    : []
}

function buildSignature(tabIdsByWorktree: ReadonlyMap<string, ReadonlySet<string>>): string {
  return [...tabIdsByWorktree.entries()]
    .map(([worktreeId, tokens]) => `${worktreeId}=${[...tokens].sort().join(',')}`)
    .sort()
    .join('|')
}

export function publishDesktopRunningTabIndex(
  items: readonly DesktopRunningWindowItem[],
  unifiedTabsByWorktree: Readonly<Record<string, readonly SyncTabLike[] | undefined>>
): void {
  const tabIdsByWorktree = new Map<string, Set<string>>()
  const entriesByToken = new Map<string, RunningKeyRef[]>()
  for (const item of items) {
    const ref: RunningKeyRef = { key: item.key, lastActivityAt: item.lastActivityAt }
    const worktreeId = item.thread
      ? item.thread.worktree.id
      : item.bot
        ? folderWorkspaceKey(item.bot.folderWorkspaceId)
        : null
    if (!worktreeId) {
      continue
    }
    if (item.thread) {
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, item.thread.tab.id, ref)
      addTokenRef(entriesByToken, item.thread.paneKey, ref)
    } else if (item.bot?.chatSessionId) {
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, item.bot.chatSessionId, ref)
    }
    for (const tab of findMatchingUnifiedTabsForItem(
      item,
      unifiedTabsByWorktree[worktreeId] ?? []
    )) {
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, tab.id, ref)
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, tab.entityId, ref)
    }
  }
  const signature = buildSignature(tabIdsByWorktree)
  if (snapshot.published && snapshot.signature === signature) {
    snapshot = { ...snapshot, entriesByToken }
    return
  }
  emitSnapshot({ published: true, signature, tabIdsByWorktree, entriesByToken })
}

export function resetDesktopRunningTabIndexForTests(): void {
  emitSnapshot(EMPTY_SNAPSHOT)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRunningWorktreeTabIndex(worktreeId: string): {
  published: boolean
  tabIds: ReadonlySet<string> | null
} {
  const current = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY_SNAPSHOT
  )
  return { published: current.published, tabIds: current.tabIdsByWorktree.get(worktreeId) ?? null }
}

export function filterTabBarItemsForRunningMode<
  T extends { readonly id: string; readonly unifiedTabId: string; readonly type: string }
>(args: {
  orderedItems: T[]
  sortableIds: string[]
  activeVisibleTabId: string | null
  pinnedHomeId: string | null
  unifiedTabByVisibleId: ReadonlyMap<string, Pick<Tab, 'id' | 'entityId'>>
  runningTabIds: ReadonlySet<string> | null
  runningModeActive: boolean
}): { orderedItems: T[]; sortableIds: string[]; filtered: boolean } {
  if (!args.runningModeActive) {
    return { orderedItems: args.orderedItems, sortableIds: args.sortableIds, filtered: false }
  }
  const kept: T[] = []
  const keptIds = new Set<string>()
  for (const item of args.orderedItems) {
    const unified = args.unifiedTabByVisibleId.get(item.id)
    const isTaskTab = item.type === 'agent-session' || item.type === 'terminal'
    const keep =
      !isTaskTab ||
      (args.pinnedHomeId !== null && item.id === args.pinnedHomeId) ||
      (args.activeVisibleTabId !== null && item.id === args.activeVisibleTabId) ||
      (args.runningTabIds !== null &&
        (args.runningTabIds.has(item.id) ||
          args.runningTabIds.has(item.unifiedTabId) ||
          (unified?.entityId ? args.runningTabIds.has(unified.entityId) : false)))
    if (keep) {
      kept.push(item)
      keptIds.add(item.id)
    }
  }
  if (kept.length === args.orderedItems.length) {
    return { orderedItems: args.orderedItems, sortableIds: args.sortableIds, filtered: false }
  }
  return {
    orderedItems: kept,
    sortableIds: args.sortableIds.filter((id) => keptIds.has(id)),
    filtered: true
  }
}

export function pickNextRunningTabId(
  worktreeId: string,
  closingTabId: string,
  tabOrder: string[],
  recentTabIds: string[] | undefined,
  tabs?: readonly Pick<Tab, 'id' | 'entityId'>[]
): string | null {
  if (getSidebarZoneMode() !== 'running' || !tabs) {
    return null
  }
  const runningTabIds = snapshot.tabIdsByWorktree.get(worktreeId)
  if (!runningTabIds || runningTabIds.size === 0) {
    return null
  }
  const runningTabs = tabs.filter(
    (tab) =>
      tab.id !== closingTabId && (runningTabIds.has(tab.id) || runningTabIds.has(tab.entityId))
  )
  return runningTabs.length === 0
    ? null
    : pickNextActiveTab(tabOrder, recentTabIds, closingTabId, [
        ...runningTabs,
        { id: closingTabId }
      ])
}

export function dismissDesktopRunningForClosedTab(
  worktreeId: string,
  tab: Pick<Tab, 'id' | 'entityId' | 'contentType'>,
  now: number = Date.now()
): void {
  if (tab.contentType !== 'agent-session' && tab.contentType !== 'terminal') {
    return
  }
  const byKey = new Map<string, number>()
  const lookupTokens = [
    `${worktreeId}::${tab.id}`,
    `${worktreeId}::${tab.entityId}`,
    tab.id,
    tab.entityId,
    ...(tab.contentType === 'agent-session' ? [chatPaneKey(tab.entityId)] : [])
  ]
  for (const token of lookupTokens) {
    for (const ref of snapshot.entriesByToken.get(token) ?? []) {
      byKey.set(ref.key, Math.max(byKey.get(ref.key) ?? 0, ref.lastActivityAt))
    }
  }
  if (tab.contentType === 'agent-session' && tab.entityId) {
    const paneKey = chatPaneKey(tab.entityId)
    for (const key of [`proj:${paneKey}`, `bot-chat:${paneKey}`]) {
      if (!byKey.has(key)) {
        byKey.set(key, now)
      }
    }
  }
  if (byKey.size > 0) {
    dismissDesktopRunningWindows(
      [...byKey.entries()].map(([key, lastActivityAt]) => ({ key, lastActivityAt })),
      now,
      { unpin: true }
    )
  }
  const existing = snapshot.tabIdsByWorktree.get(worktreeId)
  if (existing && (existing.has(tab.id) || existing.has(tab.entityId))) {
    const nextSet = new Set(existing)
    nextSet.delete(tab.id)
    nextSet.delete(tab.entityId)
    const nextMap = new Map(snapshot.tabIdsByWorktree)
    if (nextSet.size > 0) {
      nextMap.set(worktreeId, nextSet)
    } else {
      nextMap.delete(worktreeId)
    }
    emitSnapshot({ ...snapshot, signature: buildSignature(nextMap), tabIdsByWorktree: nextMap })
  }
}

export function closeDesktopChatTabsForDismissedRunningItems<TTab extends SyncTabLike>(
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
  for (const item of items) {
    if (!item.thread || item.status !== 'idle') {
      continue
    }
    const worktreeId = item.thread.worktree.id
    const matched = (store.unifiedTabsByWorktree[worktreeId] ?? []).find(
      (tab) =>
        tab.contentType === 'agent-session' &&
        (tab.id === item.thread!.tab.id ||
          tab.entityId === item.thread!.tab.id ||
          chatPaneKey(tab.entityId) === item.thread!.paneKey)
    )
    if (!matched || seenTabIds.has(matched.id) || !canCloseTab(matched)) {
      continue
    }
    seenTabIds.add(matched.id)
    archived.push({
      key: item.thread.paneKey,
      title: item.title,
      projectName: item.subtitle,
      worktreeId,
      hostId: item.hostId,
      sessionId: matched.entityId,
      agentType: matched.agentSessionAgent ?? item.thread.agentType ?? null,
      timestamp: Math.max(item.lastActivityAt, Date.now())
    })
    tabIdsToClose.push(matched.id)
  }
  if (archived.length > 0) {
    mergeExternalArchivedCodexThreads(archived)
  }
  for (const tabId of tabIdsToClose) {
    store.closeUnifiedTab(tabId)
  }
}
