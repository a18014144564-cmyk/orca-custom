import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { openDesktopStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { extractStructuredSessionIdFromKey } from './sidebar-codex-thread-archive'
import type { CodexRecentRow } from './sidebar-codex-types'
import { preloadHistoryChat } from '@/lib/agent-session/open/history-chat-preload'

function archivedTarget(item: CodexRecentRow) {
  const sessionId = item.archivedSessionId ?? extractStructuredSessionIdFromKey(item.key)
  const host = parseExecutionHostId(item.hostId)
  if (!sessionId || !host || host.kind === 'ssh') {
    return null
  }
  const target =
    host.kind === 'runtime'
      ? ({ kind: 'environment', environmentId: host.environmentId } as const)
      : ({ kind: 'local' } as const)
  return { sessionId, target }
}

export function preloadArchivedCodexThread(item: CodexRecentRow): void {
  if (item.thread || item.kind !== 'thread') {
    return
  }
  const chat = archivedTarget(item)
  if (chat) {
    preloadHistoryChat(chat.target, item.worktreeId, chat.sessionId)
  }
}

export async function reopenArchivedCodexThread(item: CodexRecentRow): Promise<boolean> {
  const chat = archivedTarget(item)
  if (!chat) {
    return false
  }
  const { sessionId, target } = chat
  const result = await openDesktopStructuredSession(
    {
      kind: 'history',
      structuredSession: { sessionId, workspaceId: item.worktreeId },
      agent: item.archivedAgentType ?? undefined
    },
    { target, retry: 'open' }
  )
  return result.kind === 'opened'
}
