import { useSyncExternalStore } from 'react'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import {
  isStructuredAgentSessionHostTabId,
  structuredAgentSessionHostTabId
} from '../../../../../shared/agent-session/view/structured-agent-session-host-tab-id'
import { structuredAgentSessionIdOfTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { pickNextActiveTab } from '@/store/slices/tabs/tab-selection-history'
import { dismissDesktopRunningWindows } from './sidebar-running-prefs'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'
import { matchingTabs } from './sidebar-running-tab-lookup'
import { getSidebarZoneMode } from './sidebar-zone-store'

const HOST_TAB_PREFIX = structuredAgentSessionHostTabId('')

function structuredSessionIdFromPaneKey(paneKey: string): string | null {
  const lastColon = paneKey.lastIndexOf(':')
  const tabId = lastColon > 0 ? paneKey.slice(0, lastColon) : paneKey
  return (
    structuredAgentSessionIdOfTab(tabId) ??
    (isStructuredAgentSessionHostTabId(tabId) && tabId.length > HOST_TAB_PREFIX.length
      ? tabId.slice(HOST_TAB_PREFIX.length)
      : null)
  )
}

type RunningKeyRef = Readonly<{ key: string; lastActivityAt: number; hostId: string }>
type SyncTabLike = Pick<Tab, 'id' | 'entityId' | 'contentType' | 'agentSessionAgent'>

type RunningTabSyncSnapshot = Readonly<{
  published: boolean
  tabIdsByWorktree: ReadonlyMap<string, ReadonlySet<string>>
  entriesByToken: ReadonlyMap<string, readonly RunningKeyRef[]>
}>

const EMPTY_SNAPSHOT: RunningTabSyncSnapshot = {
  published: false,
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

export function publishDesktopRunningTabIndex(
  items: readonly DesktopRunningWindowItem[],
  unifiedTabsByWorktree: Readonly<Record<string, readonly SyncTabLike[] | undefined>>
): void {
  const tabIdsByWorktree = new Map<string, Set<string>>()
  const entriesByToken = new Map<string, RunningKeyRef[]>()
  for (const item of items) {
    const ref: RunningKeyRef = {
      key: item.key,
      lastActivityAt: item.lastActivityAt,
      hostId: item.thread?.worktree.hostId ?? item.bot?.hostId ?? item.hostId
    }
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
      addWorktreeToken(
        tabIdsByWorktree,
        entriesByToken,
        worktreeId,
        structuredSessionIdFromPaneKey(item.thread.paneKey),
        ref
      )
      addTokenRef(entriesByToken, item.thread.paneKey, ref)
    } else if (item.bot?.chatSessionId) {
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, item.bot.chatSessionId, ref)
    }
    for (const tab of matchingTabs(item, unifiedTabsByWorktree[worktreeId] ?? [])) {
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, tab.id, ref)
      addWorktreeToken(tabIdsByWorktree, entriesByToken, worktreeId, tab.entityId, ref)
    }
  }
  const stable = new Map<string, ReadonlySet<string>>()
  let changed = !snapshot.published || snapshot.tabIdsByWorktree.size !== tabIdsByWorktree.size
  for (const [id, tokens] of tabIdsByWorktree) {
    const previous = snapshot.tabIdsByWorktree.get(id)
    if (previous?.size === tokens.size && [...tokens].every((token) => previous.has(token))) {
      stable.set(id, previous)
    } else {
      stable.set(id, tokens)
      changed = true
    }
  }
  if (!changed) {
    snapshot = { ...snapshot, entriesByToken }
    return
  }
  emitSnapshot({ published: true, tabIdsByWorktree: stable, entriesByToken })
}

export function resetDesktopRunningTabIndexForTests(): void {
  emitSnapshot(EMPTY_SNAPSHOT)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRunningWorktreeTabIndex(worktreeId: string | null): {
  published: boolean
  tabIds: ReadonlySet<string> | null
} {
  const tabIds = useSyncExternalStore(
    subscribe,
    () =>
      worktreeId && snapshot.published
        ? (snapshot.tabIdsByWorktree.get(worktreeId) ?? null)
        : undefined,
    () => undefined
  )
  return { published: tabIds !== undefined, tabIds: tabIds ?? null }
}

export function filterTabBarItemsForRunningMode<
  T extends { readonly id: string; readonly unifiedTabId: string; readonly type: string }
>(args: {
  orderedItems: T[]
  sortableIds: string[]
  activeVisibleTabId: string | null
  pinnedHomeId: string | null
  unifiedTabByVisibleId: ReadonlyMap<
    string,
    Pick<Tab, 'id' | 'entityId'> & { readonly contentType?: Tab['contentType'] }
  >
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
    const isTaskTab =
      (item.type === 'agent-session' && unified?.contentType !== 'room') || item.type === 'terminal'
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
  tab: Pick<Tab, 'id' | 'entityId' | 'contentType' | 'executionHostId'>,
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
  const hostId = tab.executionHostId ?? 'local'
  for (const token of lookupTokens) {
    for (const ref of snapshot.entriesByToken.get(token) ?? []) {
      if (ref.hostId === hostId) {
        byKey.set(ref.key, Math.max(byKey.get(ref.key) ?? 0, ref.lastActivityAt))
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
    emitSnapshot({ ...snapshot, tabIdsByWorktree: nextMap })
  }
}

export function removeClosedTabsFromRunningSnapshot(
  closingByWorktree: ReadonlyMap<string, ReadonlySet<string>>
): void {
  if (closingByWorktree.size === 0) {
    return
  }
  let changed = false
  const nextMap = new Map(snapshot.tabIdsByWorktree)
  for (const [worktreeId, tokens] of closingByWorktree) {
    const existing = nextMap.get(worktreeId)
    if (!existing || ![...tokens].some((token) => existing.has(token))) {
      continue
    }
    const nextSet = new Set(existing)
    for (const token of tokens) {
      nextSet.delete(token)
    }
    if (nextSet.size > 0) {
      nextMap.set(worktreeId, nextSet)
    } else {
      nextMap.delete(worktreeId)
    }
    changed = true
  }
  if (changed) {
    emitSnapshot({ ...snapshot, tabIdsByWorktree: nextMap })
  }
}
