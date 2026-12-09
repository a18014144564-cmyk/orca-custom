import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { CodexRecentRow } from './sidebar-codex-types'
import {
  extractStructuredSessionIdFromKey,
  extractStructuredSessionIdFromTabId
} from './sidebar-codex-vault-sync'

export {
  extractStructuredSessionIdFromKey,
  extractStructuredSessionIdFromTabId,
  mergeArchivedCodexThreads
} from './sidebar-codex-vault-sync'

const STORAGE_KEY = 'orca.custom.codexArchivedThreads.v1'
const DISMISSED_KEY = 'orca.custom.codexDismissedArchivedKeys.v1'
const MAX_ARCHIVED_THREADS = 200
const listeners = new Set<() => void>()
const dismissedKeys = new Set<string>(readStoredDismissed())

function readStoredDismissed(): string[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

function saveDismissed(): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissedKeys].slice(-200)))
  } catch {
    /* ignore */
  }
}

export type ArchivedCodexUnifiedTabLike = Readonly<{
  id: string
  contentType?: string
  entityId?: string | null
  agentSessionAgent?: string | null
}>

export type ArchivedCodexThread = Readonly<{
  key: string
  title: string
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
  const matchedUnifiedTab = tabs.find(
    (tab) =>
      tab.contentType === 'agent-session' &&
      Boolean(tab.entityId) &&
      (tab.id === thread.tab.id ||
        extractStructuredSessionIdFromTabId(thread.tab.id) === tab.entityId ||
        chatPaneKey(tab.entityId!) === thread.paneKey)
  )
  const tabWithEntity = thread.tab as { id?: string; entityId?: string }
  const sessionId =
    matchedUnifiedTab?.entityId ??
    extractStructuredSessionIdFromKey(thread.paneKey) ??
    extractStructuredSessionIdFromTabId(thread.tab.id) ??
    tabWithEntity.entityId ??
    thread.paneEntry?.orcaSessionId ??
    thread.currentAgentEntry?.orcaSessionId ??
    null
  const agentType = matchedUnifiedTab?.agentSessionAgent ?? thread.agentType ?? null
  return { sessionId, agentType }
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
    return clean.slice(0, MAX_ARCHIVED_THREADS)
  } catch {
    return []
  }
}

let pendingWriteTimer: ReturnType<typeof setTimeout> | null = null

function flushArchiveToStorage(): void {
  pendingWriteTimer = null
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(archivedList))
  } catch {
    /* ignore quota */
  }
}

function commitArchive(next: readonly ArchivedCodexThread[], immediate = false): void {
  archivedList = next
  if (typeof window !== 'undefined') {
    if (immediate) {
      if (pendingWriteTimer !== null) {
        clearTimeout(pendingWriteTimer)
      }
      flushArchiveToStorage()
    } else if (pendingWriteTimer === null) {
      pendingWriteTimer = setTimeout(flushArchiveToStorage, 1500)
    }
  }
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
  const byKey = new Map<string, ArchivedCodexThread>(archivedList.map((item) => [item.key, item]))
  let changed = false
  for (const row of rows) {
    if (row.kind !== 'thread' || !row.thread) {
      continue
    }
    const resolved = resolveLiveRowSessionId(row, unifiedTabsByWorktree)
    const existing = byKey.get(row.key)
    const nextSessionId = resolved.sessionId ?? existing?.sessionId ?? null
    const nextAgentType = resolved.agentType ?? existing?.agentType ?? null
    if (
      existing &&
      existing.title === row.title &&
      existing.worktreeId === row.worktreeId &&
      existing.sessionId === nextSessionId &&
      Math.abs(existing.timestamp - row.timestamp) < 60_000
    ) {
      continue
    }
    byKey.set(row.key, {
      key: row.key,
      title: row.title,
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
  const sorted = [...byKey.values()]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_ARCHIVED_THREADS)
  commitArchive(sorted)
}

export function dismissCodexArchivedThread(threadKey: string): void {
  const target = archivedList.find((item) => item.key === threadKey)
  dismissedKeys.add(threadKey)
  if (target?.sessionId) {
    dismissedKeys.add(`sid:${target.hostId}:${target.sessionId}`)
  }
  saveDismissed()
  const next = archivedList.filter((item) => item.key !== threadKey)
  if (next.length !== archivedList.length) {
    commitArchive(next, true)
  }
}

export function mergeExternalArchivedCodexThreads(items: readonly ArchivedCodexThread[]): void {
  if (items.length === 0) {
    return
  }
  const byKey = new Map<string, ArchivedCodexThread>(archivedList.map((item) => [item.key, item]))
  const existingSids = new Set<string>()
  for (const existing of archivedList) {
    if (existing.sessionId) {
      existingSids.add(`${existing.hostId}:${existing.sessionId}`)
    }
  }
  let changed = false
  for (const item of items) {
    const sidTag = item.sessionId ? `sid:${item.hostId}:${item.sessionId}` : null
    if (dismissedKeys.has(item.key) || (sidTag && dismissedKeys.has(sidTag))) {
      continue
    }
    const existing = byKey.get(item.key)
    if (!existing && item.sessionId && existingSids.has(`${item.hostId}:${item.sessionId}`)) {
      continue
    }
    if (existing && existing.title === item.title && existing.timestamp >= item.timestamp) {
      continue
    }
    byKey.set(
      item.key,
      existing
        ? {
            ...existing,
            title: item.title,
            timestamp: Math.max(existing.timestamp, item.timestamp)
          }
        : item
    )
    if (item.sessionId) {
      existingSids.add(`${item.hostId}:${item.sessionId}`)
    }
    changed = true
  }
  if (!changed) {
    return
  }
  commitArchive(
    [...byKey.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_ARCHIVED_THREADS)
  )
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
