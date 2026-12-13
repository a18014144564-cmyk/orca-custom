import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import {
  isStructuredAgentSessionHostTabId,
  structuredAgentSessionHostTabId
} from '../../../../src/shared/agent-session/view/structured-agent-session-host-tab-id'
import { structuredAgentSessionIdOfTab } from '../../../../src/shared/agent-session/view/structured-agent-session-tab'
import type { AiVaultSession } from '../../../../src/shared/ai-vault/contracts/ai-vault-types'
import { areStructurallyEqual } from '../../worktree/catalog/structural-equality'
import { normalizeMobilePathKey, toMobileEpochMs } from './mobile-codex-helpers'
import type { MobileCodexProjectRow, MobileCodexRecentRow } from './mobile-codex-projects'

const STORAGE_KEY = 'orca.custom.mobileCodexArchivedThreads.v1'
const MAX_ARCHIVED_THREADS = 200
const MAX_DISMISSED_KEYS = 200
const HOST_TAB_PREFIX = structuredAgentSessionHostTabId('')

export type MobileArchivedCodexThread = Readonly<{
  key: string
  title: string
  projectName: string
  worktreeId: string
  hostId: string
  sessionId: string | null
  agentType: string | null
  timestamp: number
}>

type StoredState = Readonly<{
  threads: readonly MobileArchivedCodexThread[]
  dismissed: readonly string[]
}>

const listeners = new Set<() => void>()
let hydrated = false
let archivedThreads: readonly MobileArchivedCodexThread[] = []
let dismissedSet = new Set<string>()
let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function flushSave(): void {
  pendingSaveTimer = null
  const payload: StoredState = {
    threads: archivedThreads,
    dismissed: [...dismissedSet].slice(-MAX_DISMISSED_KEYS)
  }
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload)).catch(() => undefined)
}

function commitState(
  nextThreads: readonly MobileArchivedCodexThread[],
  nextDismissed: Set<string>,
  immediate = false
): void {
  // Publishing the archive rebuilds the live rows, so compare after deduplication and truncation.
  if (nextDismissed === dismissedSet && areStructurallyEqual(nextThreads, archivedThreads)) {
    return
  }
  archivedThreads = nextThreads
  dismissedSet = nextDismissed
  if (immediate) {
    if (pendingSaveTimer !== null) {
      clearTimeout(pendingSaveTimer)
    }
    flushSave()
  } else if (pendingSaveTimer === null) {
    pendingSaveTimer = setTimeout(flushSave, 1200)
  }
  notify()
}

function hydrateOnce(): void {
  if (hydrated) {
    return
  }
  hydrated = true
  void AsyncStorage.getItem(STORAGE_KEY)
    .then((raw) => {
      if (!raw) {
        return
      }
      const parsed = JSON.parse(raw) as Partial<StoredState> | null
      if (!parsed || typeof parsed !== 'object') {
        return
      }
      const nextDismissed = new Set(
        Array.isArray(parsed.dismissed)
          ? parsed.dismissed.filter((k): k is string => typeof k === 'string')
          : []
      )
      const clean: MobileArchivedCodexThread[] = []
      if (Array.isArray(parsed.threads)) {
        for (const item of parsed.threads) {
          if (
            item &&
            typeof item === 'object' &&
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
              hostId: item.hostId,
              sessionId:
                typeof item.sessionId === 'string' && item.sessionId ? item.sessionId : null,
              agentType:
                typeof item.agentType === 'string' && item.agentType ? item.agentType : null,
              timestamp: item.timestamp
            })
          }
        }
      }
      archivedThreads = clean.slice(0, MAX_ARCHIVED_THREADS)
      dismissedSet = nextDismissed
      notify()
    })
    .catch(() => undefined)
}

export function extractMobileStructuredSessionId(
  paneKey: string | null | undefined,
  orcaSessionId?: string | null
): string | null {
  if (orcaSessionId && orcaSessionId.trim().length > 0) {
    return orcaSessionId.trim()
  }
  if (!paneKey) {
    return null
  }
  const lastColon = paneKey.lastIndexOf(':')
  const tabPart = lastColon > 0 ? paneKey.slice(0, lastColon) : paneKey
  const legacy = structuredAgentSessionIdOfTab(tabPart)
  if (legacy) {
    return legacy
  }
  if (isStructuredAgentSessionHostTabId(tabPart) && tabPart.length > HOST_TAB_PREFIX.length) {
    return tabPart.slice(HOST_TAB_PREFIX.length)
  }
  return null
}

export function rememberLiveMobileCodexThreads(rows: readonly MobileCodexRecentRow[]): void {
  hydrateOnce()
  const byKey = new Map(archivedThreads.map((item) => [item.key, item]))
  const seen = new Set<string>()
  let changed = false
  let nextDismissed = dismissedSet

  for (const row of rows) {
    if (row.kind !== 'agent' || !row.agentRow || row.archived) {
      continue
    }
    const { agent } = row.agentRow.entry
    const sessionId = extractMobileStructuredSessionId(agent.paneKey, agent.orcaSessionId)
    const key = sessionId ? `archived:${row.host.id}:${sessionId}` : row.key
    // The project list puts the highest-priority pane for each session first.
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    if (
      nextDismissed.has(key) ||
      (sessionId && nextDismissed.has(`sid:${row.host.id}:${sessionId}`))
    ) {
      nextDismissed = new Set(nextDismissed)
      nextDismissed.delete(key)
      if (sessionId) {
        nextDismissed.delete(`sid:${row.host.id}:${sessionId}`)
      }
      changed = true
    }
    const existing = byKey.get(key)
    const timestamp = Number.isFinite(row.timestamp) ? row.timestamp : (existing?.timestamp ?? 0)
    const nextAgentType = agent.agentType ?? existing?.agentType ?? null
    if (
      existing &&
      existing.title === row.title &&
      existing.worktreeId === row.worktreeId &&
      existing.sessionId === sessionId &&
      Math.abs(existing.timestamp - timestamp) < 60_000
    ) {
      continue
    }
    byKey.set(key, {
      key,
      title: row.title,
      projectName: row.projectName,
      worktreeId: row.worktreeId,
      hostId: row.host.id,
      sessionId,
      agentType: nextAgentType,
      timestamp
    })
    changed = true
  }
  if (!changed) {
    return
  }
  const sorted = [...byKey.values()]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_ARCHIVED_THREADS)
  commitState(sorted, nextDismissed)
}

export function mergeMobileVaultSessionsForProject(args: {
  hostId: string
  project: MobileCodexProjectRow
  sessions: readonly AiVaultSession[]
}): void {
  hydrateOnce()
  const { hostId, project, sessions } = args
  if (sessions.length === 0) {
    return
  }
  const worktreeIds = new Set(project.items.map((item) => item.row.worktreeId))
  const worktreeIdByPath = new Map<string, string>()
  for (const item of project.items) {
    const norm = normalizeMobilePathKey(item.row.path)
    if (norm) {
      worktreeIdByPath.set(norm, item.row.worktreeId)
    }
  }
  const byKey = new Map(archivedThreads.map((item) => [item.key, item]))
  let changed = false

  for (const session of sessions) {
    const structured = session.structuredSession
    if (!structured?.sessionId) {
      continue
    }
    const matchedWorktreeId =
      (structured.workspaceId && worktreeIds.has(structured.workspaceId)
        ? structured.workspaceId
        : worktreeIdByPath.get(normalizeMobilePathKey(session.cwd))) ??
      project.primaryItem.row.worktreeId
    const key = `archived:${hostId}:${structured.sessionId}`
    if (dismissedSet.has(key) || dismissedSet.has(`sid:${hostId}:${structured.sessionId}`)) {
      continue
    }
    const title = session.title.trim()
    if (!title) {
      continue
    }
    const timestamp = toMobileEpochMs(session.updatedAt) || toMobileEpochMs(session.createdAt)
    const existing = byKey.get(key)
    if (
      existing &&
      existing.title === title &&
      existing.worktreeId === matchedWorktreeId &&
      existing.timestamp >= timestamp
    ) {
      continue
    }
    byKey.set(key, {
      key,
      title,
      projectName: project.repo,
      worktreeId: matchedWorktreeId,
      hostId,
      sessionId: structured.sessionId,
      agentType: session.agent ?? existing?.agentType ?? null,
      timestamp: Math.max(timestamp, existing?.timestamp ?? 0)
    })
    changed = true
  }
  if (!changed) {
    return
  }
  const sorted = [...byKey.values()]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_ARCHIVED_THREADS)
  commitState(sorted, dismissedSet)
}

export function dismissMobileArchivedCodexThread(
  threadKey: string,
  hostId: string,
  sessionId?: string | null
): void {
  hydrateOnce()
  const nextDismissed = new Set(dismissedSet)
  nextDismissed.add(threadKey)
  if (sessionId) {
    nextDismissed.add(`sid:${hostId}:${sessionId}`)
    nextDismissed.add(`archived:${hostId}:${sessionId}`)
  }
  const nextThreads = archivedThreads.filter(
    (item) =>
      item.key !== threadKey &&
      (!sessionId || item.sessionId !== sessionId || item.hostId !== hostId)
  )
  commitState(nextThreads, nextDismissed, true)
}

export function useMobileArchivedCodexThreads(): readonly MobileArchivedCodexThread[] {
  hydrateOnce()
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => archivedThreads,
    () => archivedThreads
  )
}
