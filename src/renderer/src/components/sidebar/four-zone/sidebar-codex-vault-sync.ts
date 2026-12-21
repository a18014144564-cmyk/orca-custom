import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { projectHistoryTitle } from '../../../../../shared/ai-vault/session-display/ai-vault-session-display'
import { AI_VAULT_SCOPE_PATHS_MAX_COUNT } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import { isAnyBotGroupMemberSession } from '../../../../../shared/bots/bot-group-session-id'
import { projectChatTabs } from './sidebar-project-chats'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { useRuntimeHostStatusViewSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { isExcludedProjectSession } from './sidebar-codex-bot-filter'
import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../../../shared/repository/appearance/repo-badge-color'
import {
  extractStructuredSessionIdFromKey,
  extractStructuredSessionIdFromTabId,
  mergeExternalArchivedCodexThreads,
  type ArchivedCodexThread
} from './sidebar-codex-thread-archive'
import type { CodexProjectRow, CodexRecentRow } from './sidebar-codex-types'

const PROJECT_HISTORY_SCAN_LIMIT = 200
const PROJECT_HISTORY_SCAN_CACHE_TTL_MS = 30_000
const recentProjectHistoryScans = new Map<string, number>()

type HistoryScanState = 'loading' | 'ready' | 'partial' | 'error'

const contactStamp = (
  entry: { connectionGeneration?: number; hostContactEpoch?: number } | undefined
) => `${entry?.connectionGeneration ?? 0}:${entry?.hostContactEpoch ?? 0}`

const toEpochMs = (value: string | number | null | undefined): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : typeof value === 'string' && value.trim()
      ? Date.parse(value) || 0
      : 0

async function scanDesktopProjectHistory(
  project: CodexProjectRow,
  deep: boolean,
  force: boolean,
  current: () => boolean
): Promise<HistoryScanState> {
  const vault = window.api?.aiVault
  if (!vault?.listSessions) {
    return 'error'
  }
  const store = useAppStore.getState()
  const byHost = new Map<ExecutionHostId, Map<string, string>>()
  for (const wt of project.worktrees) {
    const path = store.getKnownWorktreeById?.(wt.id, wt.hostId)?.path
    if (path) {
      const scopes = byHost.get(wt.hostId) ?? new Map<string, string>()
      scopes.set(wt.id, path)
      byHost.set(wt.hostId, scopes)
    }
  }
  let complete = true
  let answered = false
  for (const [hostId, scopes] of byHost) {
    const paths = [...new Set(scopes.values())]
    for (let i = 0; i < paths.length && current(); i += AI_VAULT_SCOPE_PATHS_MAX_COUNT) {
      try {
        const listed = await vault.listSessions({
          includeAntigravityIdeSessions: true,
          ...(deep ? { unlimited: true } : { limit: PROJECT_HISTORY_SCAN_LIMIT }),
          force,
          scopePaths: paths.slice(i, i + AI_VAULT_SCOPE_PATHS_MAX_COUNT),
          scopeOnly: true,
          executionHostScope: hostId,
          requestToken: `codex-folder:${JSON.stringify([hostId, project.key, i])}`
        })
        if (!current() || listed.cancelled) {
          return 'partial'
        }
        answered = true
        complete &&=
          !listed.wslReaderPreparing &&
          listed.issues.length === 0 &&
          (deep ||
            listed.sessions.length + (listed.hiddenRowCount ?? 0) < PROJECT_HISTORY_SCAN_LIMIT)
        mergeExternalArchivedCodexThreads(
          listed.sessions.flatMap((session) => {
            const chat = session.structuredSession
            if (
              !chat?.sessionId ||
              !scopes.has(chat.workspaceId) ||
              session.subagent ||
              session.executionHostId !== hostId ||
              isAnyBotGroupMemberSession(chat.sessionId)
            ) {
              return []
            }
            return [
              {
                key: `vault:${JSON.stringify([hostId, chat.sessionId])}`,
                title: projectHistoryTitle(session),
                historyNamed: session.titleKind === 'named',
                projectName: project.name,
                worktreeId: chat.workspaceId,
                hostId,
                sessionId: chat.sessionId,
                agentType: session.agent,
                timestamp: toEpochMs(session.updatedAt) || toEpochMs(session.createdAt)
              }
            ]
          })
        )
      } catch {
        complete = false
      }
    }
  }
  return !answered ? 'error' : complete ? 'ready' : 'partial'
}

export function useDesktopProjectVaultSync(project: CodexProjectRow, enabled: boolean) {
  const readProject = useEffectEvent(() => project)
  const { hostId, key } = project
  const host = parseExecutionHostId(hostId)
  const stamp = useRuntimeHostStatusViewSelector(
    enabled && host?.kind === 'runtime' ? host.environmentId : null,
    contactStamp
  )
  const [request, setRequest] = useState({ revision: 0, deep: false })
  const [status, setStatus] = useState<HistoryScanState>('loading')
  const scopes = useMemo(
    () => JSON.stringify(project.worktrees.map((wt) => JSON.stringify([wt.hostId, wt.id])).sort()),
    [project.worktrees]
  )
  useEffect(() => {
    if (!enabled) {
      return
    }
    const cacheKey = `${hostId}\u0000${key}\u0000${scopes}\u0000${stamp}`
    const force = request.revision > 0
    const scannedAt = !force && !request.deep ? recentProjectHistoryScans.get(cacheKey) : undefined
    if (scannedAt !== undefined && Date.now() - scannedAt < PROJECT_HISTORY_SCAN_CACHE_TTL_MS) {
      setStatus('ready')
      return
    }
    let current = true
    void Promise.resolve()
      .then(async () => {
        if (!current) {
          return
        }
        setStatus('loading')
        const result = await scanDesktopProjectHistory(
          readProject(),
          request.deep,
          force,
          () => current
        )
        if (result === 'ready') {
          recentProjectHistoryScans.set(cacheKey, Date.now())
        }
        if (current) {
          setStatus(result)
        }
      })
      .catch(() => {
        if (current) {
          setStatus('error')
        }
      })
    return () => {
      current = false
    }
  }, [enabled, hostId, key, request, scopes, stamp])
  return {
    status,
    deep: request.deep,
    refresh: (deep?: boolean) =>
      setRequest((prior) => ({ revision: prior.revision + 1, deep: deep ?? prior.deep }))
  }
}

/** Merges previously seen threads (whose top tab was closed) back into their project tree so closing a tab never deletes sidebar history. */
export function mergeArchivedCodexThreads(args: {
  projects: readonly CodexProjectRow[]
  liveRows: CodexRecentRow[]
  chatNames?: StructuredChatTabNames
  excludedBotSessionIds?: ReadonlySet<string>
  archivedThreads: readonly ArchivedCodexThread[] | undefined
  hostIdSet: ReadonlySet<ExecutionHostId>
  botHomeWorktreeIds: ReadonlySet<string>
  activeWorktreeId: string | null
  selectedPaneKey: string | null
}): void {
  const { archivedThreads = [] } = args
  if (!args.chatNames?.size && archivedThreads.length === 0) {
    return
  }
  const liveKeys = new Set<string>(
    args.liveRows.map((row) => JSON.stringify([row.hostId, row.key]))
  )
  const liveSessionIds = new Set<string>()
  const chats = projectChatTabs(args.chatNames, args.excludedBotSessionIds)
  const cached = new Map<string, ArchivedCodexThread>()
  for (const item of archivedThreads) {
    if (item.sessionId) {
      const key = JSON.stringify([item.hostId, item.sessionId])
      if (!cached.has(key) || item.userNamed) {
        cached.set(key, item)
      }
    }
  }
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
      const identity = JSON.stringify([row.hostId, sid])
      liveSessionIds.add(identity)
      const previous = cached.get(identity)
      const open = chats.get(identity)
      if (open?.worktreeId === row.worktreeId && open.userNamed) {
        row.userNamed = true
        row.title = open.title
      } else if (
        previous?.worktreeId === row.worktreeId &&
        (previous.userNamed || previous.historyNamed)
      ) {
        row.userNamed = previous.userNamed
        row.title = previous.title
      } else if (open?.worktreeId === row.worktreeId) {
        row.title = open.title
      } else {
        row.title =
          row.thread.tab.customTitle?.trim() ||
          row.thread.tab.generatedTitle?.trim() ||
          row.thread.agentType ||
          'Chat'
      }
    }
  }
  const projectByWorktreeId = new Map<string, CodexProjectRow>()
  for (const project of args.projects) {
    for (const wt of project.worktrees) {
      projectByWorktreeId.set(JSON.stringify([wt.hostId, wt.id]), project)
    }
  }
  for (const archived of [...chats.values(), ...archivedThreads]) {
    const resolvedSessionId = archived.sessionId ?? extractStructuredSessionIdFromKey(archived.key)
    const sessionKey = resolvedSessionId && JSON.stringify([archived.hostId, resolvedSessionId])
    if (
      !args.hostIdSet.has(archived.hostId) ||
      args.botHomeWorktreeIds.has(JSON.stringify([archived.hostId, archived.worktreeId])) ||
      args.botHomeWorktreeIds.has(archived.worktreeId) ||
      (resolvedSessionId &&
        isExcludedProjectSession(resolvedSessionId, args.excludedBotSessionIds, archived.hostId)) ||
      liveKeys.has(JSON.stringify([archived.hostId, archived.key])) ||
      (sessionKey && liveSessionIds.has(sessionKey))
    ) {
      continue
    }
    const owner = projectByWorktreeId.get(JSON.stringify([archived.hostId, archived.worktreeId]))
    if (!owner) {
      continue
    }
    if (sessionKey) {
      liveSessionIds.add(sessionKey)
    }
    liveKeys.add(JSON.stringify([archived.hostId, archived.key]))
    const prior = sessionKey ? cached.get(sessionKey) : undefined
    const keepRename = prior?.userNamed && !archived.userNamed
    const preferredTitle =
      !archived.userNamed && (prior?.userNamed || prior?.historyNamed)
        ? prior.title
        : archived.title
    const row: CodexRecentRow = {
      key: archived.key,
      kind: 'thread',
      title: preferredTitle,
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
      isArchived: !('savedName' in archived),
      userNamed: keepRename || archived.userNamed,
      openingLabel: prior?.openingLabel ?? archived.openingLabel,
      archivedSessionId: resolvedSessionId,
      archivedAgentType: archived.agentType
    }
    owner.threads.push(row)
    args.liveRows.push(row)
  }
}
