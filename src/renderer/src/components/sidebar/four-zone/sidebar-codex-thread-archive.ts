import { createSidebarStorageWriter } from './sidebar-storage-write'
import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { CodexRecentRow } from './sidebar-codex-types'
import {
  isStructuredAgentSessionHostTabId,
  structuredAgentSessionHostTabId
} from '../../../../../shared/agent-session/view/structured-agent-session-host-tab-id'
import { structuredAgentSessionIdOfTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'

export { mergeArchivedCodexThreads } from './sidebar-codex-vault-sync'

const HOST_TAB_PREFIX = structuredAgentSessionHostTabId('')

export function extractStructuredSessionIdFromTabId(
  tabId: string | null | undefined
): string | null {
  if (!tabId) {
    return null
  }
  return (
    structuredAgentSessionIdOfTab(tabId) ??
    (isStructuredAgentSessionHostTabId(tabId) && tabId.length > HOST_TAB_PREFIX.length
      ? tabId.slice(HOST_TAB_PREFIX.length)
      : null)
  )
}

export function extractStructuredSessionIdFromKey(
  keyOrPaneKey: string | null | undefined
): string | null {
  if (!keyOrPaneKey) {
    return null
  }
  const paneKey = keyOrPaneKey.startsWith('thread:')
    ? keyOrPaneKey.slice('thread:'.length)
    : keyOrPaneKey
  const lastColon = paneKey.lastIndexOf(':')
  return extractStructuredSessionIdFromTabId(lastColon > 0 ? paneKey.slice(0, lastColon) : paneKey)
}

const STORAGE_KEY = 'orca.custom.codexArchivedThreads.v1'
const listeners = new Set<() => void>()

export type ArchivedCodexUnifiedTabLike = Readonly<{
  id: string
  contentType?: string
  entityId?: string | null
  agentSessionAgent?: string | null
}>

export type ArchivedCodexThread = Readonly<{
  key: string
  title: string
  openingLabel?: string
  userNamed?: boolean
  historyNamed?: boolean
  projectName: string
  worktreeId: string
  hostId: ExecutionHostId
  sessionId: string | null
  providerSessionId?: string | null
  agentType: string | null
  timestamp: number
}>

function resolveLiveRowSessionId(
  row: CodexRecentRow,
  unifiedTabsByWorktree?: Readonly<
    Record<string, readonly ArchivedCodexUnifiedTabLike[] | undefined>
  >
): { sessionId: string | null; agentType: string | null } {
  const thread = row.thread
  if (!thread) {
    return {
      sessionId: row.archivedSessionId ?? extractStructuredSessionIdFromKey(row.key),
      agentType: row.archivedAgentType ?? null
    }
  }
  const tabs = unifiedTabsByWorktree?.[row.worktreeId] ?? []
  const sid = extractStructuredSessionIdFromTabId(thread.tab.id)
  const matchedUnifiedTab = tabs.find(
    (tab) =>
      tab.contentType === 'agent-session' &&
      Boolean(tab.entityId) &&
      (tab.id === thread.tab.id ||
        sid === tab.entityId ||
        chatPaneKey(tab.entityId!) === thread.paneKey)
  )
  const tabWithEntity = thread.tab as { id?: string; entityId?: string }
  const sessionId =
    matchedUnifiedTab?.entityId ??
    extractStructuredSessionIdFromKey(thread.paneKey) ??
    sid ??
    tabWithEntity.entityId ??
    thread.paneEntry?.orcaSessionId ??
    thread.currentAgentEntry?.orcaSessionId ??
    null
  const agentType = matchedUnifiedTab?.agentSessionAgent ?? thread.agentType ?? null
  return { sessionId, agentType }
}

function archiveIdentity(item: Pick<ArchivedCodexThread, 'hostId' | 'sessionId' | 'key'>): string {
  return JSON.stringify([
    item.hostId,
    item.sessionId ? 'session' : 'row',
    item.sessionId ?? item.key
  ])
}

let archivedList: readonly ArchivedCodexThread[] = readStoredArchive()

function readStoredArchive(): readonly ArchivedCodexThread[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const clean: ArchivedCodexThread[] = []
    for (const item of parsed) {
      if (
        typeof item === 'object' &&
        item !== null &&
        typeof item.key === 'string' &&
        typeof item.title === 'string' &&
        typeof item.worktreeId === 'string' &&
        typeof item.hostId === 'string' &&
        typeof item.timestamp === 'number'
      ) {
        clean.push({
          key: item.key,
          title: item.title,
          userNamed: item.userNamed === true,
          historyNamed: item.historyNamed === true,
          projectName: typeof item.projectName === 'string' ? item.projectName : '',
          worktreeId: item.worktreeId,
          hostId: item.hostId as ExecutionHostId,
          sessionId:
            typeof item.sessionId === 'string' && item.sessionId.length > 0
              ? item.sessionId
              : extractStructuredSessionIdFromKey(item.key),
          providerSessionId:
            typeof item.providerSessionId === 'string' && item.providerSessionId.length > 0
              ? item.providerSessionId
              : null,
          agentType: typeof item.agentType === 'string' ? item.agentType : null,
          timestamp: item.timestamp
        })
      }
    }
    const unique = new Map<string, ArchivedCodexThread>()
    for (const item of clean) {
      const key = archiveIdentity(item)
      if (!unique.has(key) || (item.userNamed && !unique.get(key)?.userNamed)) {
        unique.set(key, item)
      }
    }
    return [...unique.values()]
  } catch {
    return []
  }
}

const writeArchive = createSidebarStorageWriter(
  STORAGE_KEY,
  () => archivedList.map(({ openingLabel: _openingLabel, ...stored }) => stored),
  1500
)

function commitArchive(next: readonly ArchivedCodexThread[], immediate = false): void {
  if (next.length === archivedList.length && next.every((entry, i) => archivedList[i] === entry)) {
    return
  }
  archivedList = next
  writeArchive(immediate)
  for (const listener of listeners) {
    listener()
  }
}

export function rememberLiveCodexThreads(
  rows: readonly CodexRecentRow[],
  unifiedTabsByWorktree?: Readonly<
    Record<string, readonly ArchivedCodexUnifiedTabLike[] | undefined>
  >
): void {
  const byKey = new Map(archivedList.map((item) => [archiveIdentity(item), item]))
  let changed = false
  for (const row of rows) {
    if (row.kind !== 'thread' || (!row.thread && (row.isArchived || !row.archivedSessionId))) {
      continue
    }
    const resolved = resolveLiveRowSessionId(row, unifiedTabsByWorktree)
    const identity = archiveIdentity({
      hostId: row.hostId,
      sessionId: resolved.sessionId,
      key: row.key
    })
    const existing = byKey.get(identity)
    const nextSessionId = resolved.sessionId ?? existing?.sessionId ?? null
    const nextAgentType = resolved.agentType ?? existing?.agentType ?? null
    const title =
      existing && (existing.userNamed || existing.historyNamed) && !row.userNamed
        ? existing.title
        : row.title
    const userNamed = Boolean(row.userNamed || existing?.userNamed)
    if (
      existing &&
      existing.title === title &&
      Boolean(existing.userNamed) === userNamed &&
      existing.worktreeId === row.worktreeId &&
      existing.sessionId === nextSessionId &&
      Math.abs(existing.timestamp - row.timestamp) < 60_000
    ) {
      continue
    }
    byKey.set(identity, {
      key: existing?.key ?? row.key,
      title,
      userNamed,
      historyNamed: existing?.historyNamed,
      openingLabel: row.openingLabel ?? existing?.openingLabel,
      projectName: row.projectName,
      worktreeId: row.worktreeId,
      hostId: row.hostId,
      sessionId: nextSessionId,
      agentType: nextAgentType,
      timestamp: row.timestamp
    })
    changed = true
  }
  if (!changed) {
    return
  }
  const sorted = [...byKey.values()].sort((a, b) => b.timestamp - a.timestamp)

  commitArchive(sorted)
}

export function mergeExternalArchivedCodexThreads(items: readonly ArchivedCodexThread[]): void {
  if (!items.length) {
    return
  }
  const byKey = new Map(archivedList.map((item) => [archiveIdentity(item), item]))
  for (const item of items) {
    const key = archiveIdentity(item)
    const previous = byKey.get(key)
    if (!previous) {
      byKey.set(key, item)
      continue
    }
    const keepTitle =
      (previous.userNamed && !item.userNamed) ||
      (previous.historyNamed && !item.userNamed && !item.historyNamed)
    const title = keepTitle ? previous.title : item.title
    const historyNamed = item.historyNamed || previous.historyNamed
    const timestamp = Math.max(previous.timestamp, item.timestamp)
    if (
      title !== previous.title ||
      historyNamed !== previous.historyNamed ||
      timestamp !== previous.timestamp ||
      previous.worktreeId !== item.worktreeId ||
      (item.userNamed && !previous.userNamed)
    ) {
      byKey.set(key, {
        ...previous,
        worktreeId: item.worktreeId,
        title,
        historyNamed,
        timestamp,
        userNamed: previous.userNamed || item.userNamed
      })
    }
  }
  commitArchive([...byKey.values()].sort((a, b) => b.timestamp - a.timestamp))
}

export function useCodexArchivedThreads(): readonly ArchivedCodexThread[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => archivedList,
    () => archivedList
  )
}
