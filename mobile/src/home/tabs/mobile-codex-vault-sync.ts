import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { AI_VAULT_SCOPE_PATHS_MAX_COUNT } from '../../../../src/shared/ai-vault/contracts/ai-vault-types'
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

const PROJECT_HISTORY_SCAN_LIMIT = 200

type HistoryScanState = 'loading' | 'ready' | 'partial' | 'error' | 'offline'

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
    if (
      !archived.sessionId &&
      liveTitleKeys.has(`${archived.worktreeId}\u0000${archived.title.trim().toLowerCase()}`)
    ) {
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
  const namedBySessionId = new Map(
    archivedThreads.flatMap((item) =>
      item.hostId === project.host.id &&
      item.named &&
      item.sessionId &&
      projectWorktreeIds.has(item.worktreeId)
        ? [[item.sessionId, item.title] as const]
        : []
    )
  )
  const titledLive = liveThreads.map((item) => {
    const agent = item.agentRow?.entry.agent
    const id = extractMobileStructuredSessionId(agent?.paneKey, agent?.orcaSessionId)
    const saved = id && namedBySessionId.get(id)
    return saved && !agent?.conversationName?.trim() ? { ...item, title: saved } : item
  })
  return [...titledLive, ...mergedArchived]
}

async function scanMobileProjectHistory(
  client: RpcClient,
  project: MobileCodexProjectRow,
  deep: boolean,
  force: boolean,
  current: () => boolean
): Promise<HistoryScanState> {
  const paths = [...new Set(project.items.flatMap(({ row }) => (row.path ? [row.path] : [])))]
  let answered = false
  let complete = true
  for (let i = 0; i < paths.length && current(); i += AI_VAULT_SCOPE_PATHS_MAX_COUNT) {
    try {
      const reply = await agentHistorySessionScan.request(client, {
        ...(deep ? { unlimited: true } : { limit: PROJECT_HISTORY_SCAN_LIMIT }),
        force,
        includeAntigravityIdeSessions: true,
        scopePaths: paths.slice(i, i + AI_VAULT_SCOPE_PATHS_MAX_COUNT),
        scopeOnly: true
      })
      if (!current()) {
        return 'offline'
      }
      const result = agentHistorySessionScan.interpret(reply)
      const hidden = typeof result.hiddenRowCount === 'number' ? result.hiddenRowCount : 0
      answered = true
      complete &&=
        result.issues.length === 0 &&
        result.wslReaderPreparing !== true &&
        (deep || result.sessions.length + hidden < PROJECT_HISTORY_SCAN_LIMIT)
      mergeMobileVaultSessionsForProject({
        hostId: project.host.id,
        project,
        sessions: result.sessions as Parameters<
          typeof mergeMobileVaultSessionsForProject
        >[0]['sessions']
      })
    } catch {
      complete = false
    }
  }
  return !answered ? 'error' : complete ? 'ready' : 'partial'
}

export function useMobileProjectVaultSync(
  client: RpcClient | null,
  project: MobileCodexProjectRow,
  enabled: boolean
) {
  const readProject = useEffectEvent(() => project)
  const [status, setStatus] = useState<HistoryScanState>('loading')
  const [request, setRequest] = useState({ revision: 0, deep: false })
  const scopeKey = JSON.stringify(
    project.items.map(({ row }) => JSON.stringify([row.worktreeId, row.path])).sort()
  )
  useEffect(() => {
    if (!enabled) {
      return
    }
    let generation = 0
    const refresh = () => {
      const turn = ++generation
      const connected = client?.getState() === 'connected'
      const current = () => generation === turn && client?.getState() === 'connected'
      void Promise.resolve().then(async () => {
        if (generation !== turn) {
          return
        }
        if (!client || !connected) {
          setStatus('offline')
          return
        }
        setStatus('loading')
        const result = await scanMobileProjectHistory(
          client,
          readProject(),
          request.deep,
          request.revision > 0,
          current
        )
        if (current()) {
          setStatus(result)
        }
      })
    }
    const stop = client?.onStateChange(refresh)
    refresh()
    return () => {
      generation += 1
      stop?.()
    }
  }, [client, enabled, project.key, request, scopeKey])
  return {
    status,
    deep: request.deep,
    refresh: (deep = request.deep) =>
      setRequest((prior) => ({ revision: prior.revision + 1, deep }))
  }
}

export type MobileHistoryTarget = Pick<
  MobileCodexRecentRow,
  'host' | 'worktreeId' | 'archivedSessionId' | 'archivedAgentType'
>

export function useMobileProjectHistoryIntent(
  viewKey: string,
  clientOf: (hostId: string) => RpcClient | null,
  onNavigate: (href: string) => void,
  onFailure: () => void
) {
  const revision = useRef(0)
  useLayoutEffect(
    () => () => {
      revision.current += 1
    },
    [viewKey]
  )
  return useCallback(
    (item?: MobileHistoryTarget) => {
      const token = ++revision.current
      if (!item) {
        return
      }
      const client = clientOf(item.host.id)
      const generation = client?.getGeneration?.()
      const selected = () => revision.current === token
      void reopenMobileArchivedCodexThread({
        client,
        item,
        onNavigate,
        current: () => selected() && client?.getGeneration?.() === generation
      }).then((opened) => {
        if (!opened && selected()) {
          onFailure()
        }
      })
    },
    [clientOf, onFailure, onNavigate]
  )
}

export async function reopenMobileArchivedCodexThread(args: {
  client: RpcClient | null
  item: MobileHistoryTarget
  onNavigate: (href: string) => void
  current: () => boolean
}): Promise<boolean> {
  const { client, item, onNavigate, current } = args
  const sessionId = item.archivedSessionId
  if (!client || client.getState() !== 'connected' || !sessionId || !current()) {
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
      current
    })
    if (result.kind === 'opened' && current()) {
      onNavigate(mobileStructuredSessionHref(item.host.id, result.target))
      return true
    }
  } catch {
    return false
  }
  return false
}
