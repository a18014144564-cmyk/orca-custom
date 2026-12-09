import { useEffect } from 'react'
import { agentHistorySessionScan } from '../../agent-history/mobile-agent-history-operations'
import {
  mobileStructuredSessionHref,
  openMobileStructuredSession
} from '../../session/native-chat/agent-session/open-mobile-structured-session'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { MobileCodexProjectRow, MobileCodexRecentRow } from './mobile-codex-projects'
import {
  extractMobileStructuredSessionId,
  mergeMobileVaultSessionsForProject,
  type MobileArchivedCodexThread
} from './mobile-codex-thread-archive'

const VAULT_SYNC_TTL_MS = 60_000
const vaultFetchedAtByProject = new Map<string, number>()
const vaultInFlightProjects = new Set<string>()

export function mergeArchivedThreadsIntoProject(
  project: MobileCodexProjectRow,
  liveThreads: readonly MobileCodexRecentRow[],
  archivedThreads: readonly MobileArchivedCodexThread[] | undefined
): readonly MobileCodexRecentRow[] {
  if (!archivedThreads || archivedThreads.length === 0) {
    return liveThreads
  }
  const liveSessionIds = new Set<string>()
  const liveTitleKeys = new Set<string>()
  const liveRowKeys = new Set<string>()
  for (const live of liveThreads) {
    liveRowKeys.add(live.key)
    const sid = live.agentRow
      ? extractMobileStructuredSessionId(
          live.agentRow.entry.agent.paneKey,
          live.agentRow.entry.agent.orcaSessionId
        )
      : null
    if (sid) {
      liveSessionIds.add(sid)
    }
    liveTitleKeys.add(`${live.worktreeId}\u0000${live.title.trim().toLowerCase()}`)
  }
  const projectWorktreeIds = new Set(project.items.map((item) => item.row.worktreeId))
  const worktreeById = new Map(project.items.map((item) => [item.row.worktreeId, item.row]))
  const mergedArchived: MobileCodexRecentRow[] = []
  const seenArchivedSids = new Set<string>()
  for (const archived of archivedThreads) {
    if (archived.hostId !== project.host.id || !projectWorktreeIds.has(archived.worktreeId)) {
      continue
    }
    if (liveRowKeys.has(archived.key)) {
      continue
    }
    if (
      archived.sessionId &&
      (liveSessionIds.has(archived.sessionId) || seenArchivedSids.has(archived.sessionId))
    ) {
      continue
    }
    if (liveTitleKeys.has(`${archived.worktreeId}\u0000${archived.title.trim().toLowerCase()}`)) {
      continue
    }
    if (archived.sessionId) {
      seenArchivedSids.add(archived.sessionId)
    }
    mergedArchived.push({
      key: archived.key,
      kind: 'agent',
      title: archived.title,
      projectName: project.repo,
      host: project.host,
      worktreeId: archived.worktreeId,
      row: worktreeById.get(archived.worktreeId) ?? project.primaryItem.row,
      agentRow: null,
      markIcon: project.markIcon,
      markColor: project.markColor,
      statusTone: 'idle',
      unread: false,
      timestamp: archived.timestamp,
      archived: true,
      archivedSessionId: archived.sessionId,
      archivedAgentType: archived.agentType
    })
  }
  return [...liveThreads, ...mergedArchived]
}

export function useMobileProjectVaultSync(
  client: RpcClient | null,
  project: MobileCodexProjectRow,
  enabled: boolean
): void {
  useEffect(() => {
    if (!enabled || !client || client.getState() !== 'connected') {
      return
    }
    const cacheKey = `${project.host.id}::${project.key}`
    const lastFetched = vaultFetchedAtByProject.get(cacheKey) ?? 0
    if (vaultInFlightProjects.has(cacheKey) || Date.now() - lastFetched < VAULT_SYNC_TTL_MS) {
      return
    }
    const scopePaths = [
      ...new Set(project.items.map((item) => item.row.path).filter((p): p is string => Boolean(p)))
    ]
    if (scopePaths.length === 0) {
      return
    }
    vaultInFlightProjects.add(cacheKey)
    void agentHistorySessionScan
      .request(client, {
        limit: 60,
        includeAntigravityIdeSessions: true,
        scopePaths,
        scopeOnly: true
      })
      .then((reply) => {
        const result = agentHistorySessionScan.interpret(reply)
        if (Array.isArray(result.sessions)) {
          vaultFetchedAtByProject.set(cacheKey, Date.now())
          mergeMobileVaultSessionsForProject({
            hostId: project.host.id,
            project,
            sessions: result.sessions as Parameters<
              typeof mergeMobileVaultSessionsForProject
            >[0]['sessions']
          })
        }
      })
      .catch(() => undefined)
      .finally(() => {
        vaultInFlightProjects.delete(cacheKey)
      })
  }, [client, enabled, project])
}

export async function reopenMobileArchivedCodexThread(args: {
  client: RpcClient | null
  item: MobileCodexRecentRow
  onNavigate: (href: string) => void
  onFallbackWorktree: () => void
}): Promise<boolean> {
  const { client, item, onNavigate, onFallbackWorktree } = args
  const sessionId = item.archivedSessionId
  if (!client || client.getState() !== 'connected' || !sessionId) {
    onFallbackWorktree()
    return false
  }
  try {
    const result = await openMobileStructuredSession({
      client,
      source: {
        kind: 'history',
        structuredSession: { sessionId, workspaceId: item.worktreeId },
        agent: item.archivedAgentType ?? undefined
      },
      current: () => client.getState() === 'connected'
    })
    if (result.kind === 'opened') {
      onNavigate(mobileStructuredSessionHref(item.host.id, result.target))
      return true
    }
  } catch {
    // Fall back to opening the project workspace directly.
  }
  onFallbackWorktree()
  return false
}
