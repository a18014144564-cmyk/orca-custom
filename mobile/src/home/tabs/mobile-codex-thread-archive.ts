import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import {
  isStructuredAgentSessionHostTabId,
  structuredAgentSessionHostTabId
} from '../../../../src/shared/agent-session/view/structured-agent-session-host-tab-id'
import { structuredAgentSessionIdOfTab } from '../../../../src/shared/agent-session/view/structured-agent-session-tab'
import { isAnyBotGroupMemberSession } from '../../../../src/shared/bots/bot-group-session-id'
import type { AiVaultSession } from '../../../../src/shared/ai-vault/contracts/ai-vault-types'
import { projectHistoryTitle } from '../../../../src/shared/ai-vault/session-display/ai-vault-session-display'
import { areStructurallyEqual } from '../../worktree/catalog/structural-equality'
import { toMobileEpochMs } from './mobile-codex-project-activity'
import type { MobileCodexProjectRow, MobileCodexRecentRow } from './mobile-codex-projects'

const STORAGE_KEY = 'orca.custom.mobileCodexArchivedThreads.v1'
const HOST_TAB_PREFIX = structuredAgentSessionHostTabId('')

export type MobileArchivedCodexThread = Readonly<{
  key: string
  title: string
  named?: boolean
  projectName: string
  worktreeId: string
  hostId: string
  sessionId: string | null
  agentType: string | null
  timestamp: number
}>

const listeners = new Set<() => void>()
let hydration: Promise<void> | undefined
let writes = Promise.resolve()
let archivedThreads: readonly MobileArchivedCodexThread[] = []
let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null

function archiveIdentity(
  item: Pick<MobileArchivedCodexThread, 'hostId' | 'sessionId' | 'key'>
): string {
  return JSON.stringify([
    item.hostId,
    item.sessionId ? 'session' : 'row',
    item.sessionId ?? item.key
  ])
}

function mergeEntry(
  byKey: Map<string, MobileArchivedCodexThread>,
  item: MobileArchivedCodexThread
): void {
  const key = archiveIdentity(item)
  const previous = byKey.get(key)
  byKey.set(
    key,
    previous?.named && !item.named
      ? {
          ...item,
          title: previous.title,
          named: true,
          timestamp: Math.max(previous.timestamp, item.timestamp)
        }
      : previous
        ? { ...item, timestamp: Math.max(previous.timestamp, item.timestamp) }
        : item
  )
}

function replaceArchive(entries: Iterable<MobileArchivedCodexThread>): boolean {
  const next = [...entries].sort((a, b) => b.timestamp - a.timestamp)
  if (areStructurallyEqual(next, archivedThreads)) {
    return false
  }
  archivedThreads = next
  for (const listener of listeners) {
    listener()
  }
  return true
}

function flushSave(): void {
  pendingSaveTimer = null
  writes = writes
    .then(hydrateOnce)
    .then(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ threads: archivedThreads })))
    .catch(() => undefined)
}

function commit(entries: Iterable<MobileArchivedCodexThread>): void {
  if (replaceArchive(entries) && pendingSaveTimer === null) {
    pendingSaveTimer = setTimeout(flushSave, 1200)
  }
}

function archivedThreadKey(hostId: string, sessionId: string): string {
  return `archived:${hostId}:${sessionId}`
}

function hydrateOnce(): Promise<void> {
  hydration ??= AsyncStorage.getItem(STORAGE_KEY)
    .then((raw) => {
      const parsed: unknown = raw ? JSON.parse(raw) : null
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('threads' in parsed) ||
        !Array.isArray(parsed.threads)
      ) {
        return
      }
      const merged = new Map<string, MobileArchivedCodexThread>()
      for (const item of parsed.threads) {
        if (
          item &&
          typeof item.key === 'string' &&
          typeof item.title === 'string' &&
          typeof item.worktreeId === 'string' &&
          typeof item.hostId === 'string' &&
          typeof item.timestamp === 'number'
        ) {
          const sessionId =
            typeof item.sessionId === 'string' && item.sessionId ? item.sessionId : null
          if (isAnyBotGroupMemberSession(sessionId)) {
            continue
          }
          mergeEntry(merged, {
            key: item.key,
            title: item.title,
            named: item.named === true,
            projectName: typeof item.projectName === 'string' ? item.projectName : '',
            worktreeId: item.worktreeId,
            hostId: item.hostId,
            sessionId,
            agentType: typeof item.agentType === 'string' ? item.agentType : null,
            timestamp: item.timestamp
          })
        }
      }
      for (const item of archivedThreads) {
        mergeEntry(merged, item)
      }
      replaceArchive(merged.values())
    })
    .catch(() => undefined)
  return hydration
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
  void hydrateOnce()
  const byKey = new Map(archivedThreads.map((item) => [archiveIdentity(item), item]))
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.kind !== 'agent' || !row.agentRow || row.archived) {
      continue
    }
    const { agent } = row.agentRow.entry
    const sessionId = extractMobileStructuredSessionId(agent.paneKey, agent.orcaSessionId)
    if (!sessionId || isAnyBotGroupMemberSession(sessionId)) {
      continue
    }
    const key = archivedThreadKey(row.host.id, sessionId)
    const identity = archiveIdentity({ hostId: row.host.id, sessionId, key })
    if (seen.has(identity)) {
      continue
    }
    seen.add(identity)
    const previous = byKey.get(identity)
    const timestamp = Number.isFinite(row.timestamp) ? row.timestamp : (previous?.timestamp ?? 0)
    if (
      previous &&
      previous.title === row.title &&
      previous.worktreeId === row.worktreeId &&
      Math.abs(previous.timestamp - timestamp) < 60_000
    ) {
      continue
    }
    mergeEntry(byKey, {
      key,
      title: row.title,
      named: Boolean(agent.conversationName?.trim()),
      projectName: row.projectName,
      worktreeId: row.worktreeId,
      hostId: row.host.id,
      sessionId,
      agentType: agent.agentType ?? previous?.agentType ?? null,
      timestamp
    })
  }
  commit(byKey.values())
}

export function mergeMobileVaultSessionsForProject(args: {
  hostId: string
  project: MobileCodexProjectRow
  sessions: readonly AiVaultSession[]
}): void {
  void hydrateOnce()
  const { hostId, project, sessions } = args
  const worktreeIds = new Set(project.items.map((item) => item.row.worktreeId))
  const byKey = new Map(archivedThreads.map((item) => [archiveIdentity(item), item]))
  for (const session of sessions) {
    const structured = session?.structuredSession
    if (
      !structured?.sessionId ||
      !worktreeIds.has(structured.workspaceId) ||
      session.subagent ||
      isAnyBotGroupMemberSession(structured.sessionId)
    ) {
      continue
    }
    mergeEntry(byKey, {
      key: archivedThreadKey(hostId, structured.sessionId),
      title: projectHistoryTitle(session),
      named: session.titleKind === 'named',
      projectName: project.repo,
      worktreeId: structured.workspaceId,
      hostId,
      sessionId: structured.sessionId,
      agentType: session.agent,
      timestamp: toMobileEpochMs(session.updatedAt) || toMobileEpochMs(session.createdAt)
    })
  }
  commit(byKey.values())
}

export function useMobileArchivedCodexThreads(): readonly MobileArchivedCodexThread[] {
  void hydrateOnce()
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
