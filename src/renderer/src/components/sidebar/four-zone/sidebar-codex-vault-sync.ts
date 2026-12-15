import { useEffect, useEffectEvent } from 'react'
import { useAppStore } from '@/store'
import {
  isStructuredAgentSessionHostTabId,
  structuredAgentSessionHostTabId
} from '../../../../../shared/agent-session/view/structured-agent-session-host-tab-id'
import { structuredAgentSessionIdOfTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../../../shared/repository/appearance/repo-badge-color'
import {
  mergeExternalArchivedCodexThreads,
  type ArchivedCodexThread
} from './sidebar-codex-thread-archive'
import type { CodexProjectRow, CodexRecentRow } from './sidebar-codex-types'

const HOST_TAB_PREFIX = structuredAgentSessionHostTabId('')
const VAULT_SYNC_TTL_MS = 15 * 60_000
const lastSyncedByProject = new Map<string, number>()
const inFlightProjects = new Set<string>()

export function extractStructuredSessionIdFromTabId(
  tabId: string | null | undefined
): string | null {
  if (!tabId) {
    return null
  }
  const legacy = structuredAgentSessionIdOfTab(tabId)
  if (legacy) {
    return legacy
  }
  if (isStructuredAgentSessionHostTabId(tabId) && tabId.length > HOST_TAB_PREFIX.length) {
    return tabId.slice(HOST_TAB_PREFIX.length)
  }
  return null
}

/** Extracts a structured sessionId from a paneKey (`structured-agent-session-<id>:<leaf>` or `agent-session:<id>:<leaf>`) or row key (`thread:...`). */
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
  const tabPart = lastColon > 0 ? paneKey.slice(0, lastColon) : paneKey
  return extractStructuredSessionIdFromTabId(tabPart)
}

function normalizePath(path: string | null | undefined): string {
  return (path ?? '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
}

function toEpochMs(value: string | number | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

/** Lazily loads closed AI Vault sessions for an expanded desktop project folder and merges them into the project archive. */
export function useDesktopProjectVaultSync(project: CodexProjectRow, enabled: boolean): void {
  const readProject = useEffectEvent(() => project)
  const { hostId, key } = project
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.api?.aiVault?.listSessions) {
      return
    }
    const cacheKey = `${hostId}::${key}`
    const last = lastSyncedByProject.get(cacheKey) ?? 0
    if (inFlightProjects.has(cacheKey) || Date.now() - last < VAULT_SYNC_TTL_MS) {
      return
    }
    const current = readProject()
    const store = useAppStore.getState()
    const worktreeIds = new Set<string>()
    const worktreeIdByPath = new Map<string, string>()
    const scopePaths: string[] = []
    for (const wt of current.worktrees) {
      worktreeIds.add(wt.id)
      const full = store.getKnownWorktreeById?.(wt.id, current.hostId)
      const path = full?.path
      if (path) {
        scopePaths.push(path)
        worktreeIdByPath.set(normalizePath(path), wt.id)
      }
    }
    const uniquePaths = [...new Set(scopePaths)]
    if (uniquePaths.length === 0) {
      return
    }
    inFlightProjects.add(cacheKey)
    void window.api.aiVault
      .listSessions({
        includeAntigravityIdeSessions: true,
        limit: 60,
        scopePaths: uniquePaths,
        scopeOnly: true,
        executionHostScope: current.hostId,
        requestToken: `codex-folder:${cacheKey}`
      })
      .then((listed) => {
        lastSyncedByProject.set(cacheKey, Date.now())
        if (listed.unchanged || !Array.isArray(listed.sessions)) {
          return
        }
        const incoming: ArchivedCodexThread[] = []
        for (const session of listed.sessions) {
          const structured = session.structuredSession
          if (!structured?.sessionId) {
            continue
          }
          const title = session.title.trim()
          if (!title) {
            continue
          }
          const matchedWorktreeId =
            (structured.workspaceId && worktreeIds.has(structured.workspaceId)
              ? structured.workspaceId
              : worktreeIdByPath.get(normalizePath(session.cwd))) ?? current.primaryWorktree.id
          incoming.push({
            key: `vault:${current.hostId}:${structured.sessionId}`,
            title,
            projectName: current.name,
            worktreeId: matchedWorktreeId,
            hostId: current.hostId,
            sessionId: structured.sessionId,
            agentType: session.agent ?? null,
            timestamp: toEpochMs(session.updatedAt) || toEpochMs(session.createdAt)
          })
        }
        mergeExternalArchivedCodexThreads(incoming)
      })
      .catch(() => undefined)
      .finally(() => {
        inFlightProjects.delete(cacheKey)
      })
  }, [enabled, hostId, key])
}

/** Merges previously seen threads (whose top tab was closed) back into their project tree so closing a tab never deletes sidebar history. */
export function mergeArchivedCodexThreads(args: {
  projects: readonly CodexProjectRow[]
  liveRows: CodexRecentRow[]
  archivedThreads: readonly ArchivedCodexThread[] | undefined
  hostIdSet: ReadonlySet<ExecutionHostId>
  botHomeWorktreeIds: ReadonlySet<string>
  activeWorktreeId: string | null
  selectedPaneKey: string | null
}): void {
  const { archivedThreads } = args
  if (!archivedThreads || archivedThreads.length === 0) {
    return
  }
  const liveKeys = new Set<string>(args.liveRows.map((row) => row.key))
  const liveSessionIds = new Set<string>()
  for (const row of args.liveRows) {
    if (!row.thread) {
      continue
    }
    const sid =
      extractStructuredSessionIdFromKey(row.thread.paneKey) ??
      extractStructuredSessionIdFromTabId(row.thread.tab.id) ??
      row.thread.paneEntry?.orcaSessionId ??
      row.thread.currentAgentEntry?.orcaSessionId ??
      (row.thread.tab as { entityId?: string }).entityId
    if (sid) {
      liveSessionIds.add(sid)
    }
  }
  const projectByWorktreeId = new Map<string, CodexProjectRow>()
  for (const project of args.projects) {
    for (const wt of project.worktrees) {
      projectByWorktreeId.set(wt.id, project)
    }
  }
  for (const archived of archivedThreads) {
    const resolvedSessionId = archived.sessionId ?? extractStructuredSessionIdFromKey(archived.key)
    if (
      !args.hostIdSet.has(archived.hostId) ||
      args.botHomeWorktreeIds.has(archived.worktreeId) ||
      liveKeys.has(archived.key) ||
      (resolvedSessionId && liveSessionIds.has(resolvedSessionId))
    ) {
      continue
    }
    const owner = projectByWorktreeId.get(archived.worktreeId)
    if (!owner) {
      continue
    }
    liveKeys.add(archived.key)
    const row: CodexRecentRow = {
      key: archived.key,
      kind: 'thread',
      title: archived.title,
      projectName: owner.name || archived.projectName,
      worktreeId: archived.worktreeId,
      hostId: archived.hostId,
      markRepo: owner.markRepo ?? {
        id: archived.worktreeId,
        displayName: archived.projectName,
        badgeColor: DEFAULT_REPO_BADGE_COLOR,
        repoIcon: null,
        addedAt: 0,
        executionHostId: archived.hostId,
        connectionId: null
      },
      statusTone: 'idle',
      isActive: args.selectedPaneKey === archived.key,
      isUnread: false,
      timestamp: archived.timestamp,
      thread: null,
      isArchived: true,
      archivedSessionId: resolvedSessionId,
      archivedAgentType: archived.agentType
    }
    owner.threads.push(row)
    args.liveRows.push(row)
  }
}
