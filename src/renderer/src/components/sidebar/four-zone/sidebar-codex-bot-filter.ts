import type { Bot } from '../../../../../shared/bot-types'
import {
  botGroupSessionIds,
  isAnyBotGroupMemberSession,
  REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX,
  type BotGroup
} from '../../../../../shared/bots/bot-group'
import { getWorktreeHostIdentity } from '../../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { WorktreeLineage } from '../../../../../shared/worktree/lineage-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'

const STRUCTURED_TAB_PREFIX = 'structured-agent-session-'

export function collectExcludedBotTeamSessionIds(
  botGroups: readonly Pick<BotGroup, 'members' | 'formerSessionIds' | 'threads'>[]
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const group of botGroups) {
    const rooms = [group, ...(group.threads ?? [])]
    for (const sessionId of botGroupSessionIds(rooms)) {
      if (sessionId) {
        ids.add(sessionId)
      }
    }
  }
  return ids
}

export function collectExcludedBotSessionIds(
  bots: readonly Pick<Bot, 'hostId' | 'chatSessionId'>[],
  botGroups: readonly Pick<BotGroup, 'hostId' | 'members' | 'formerSessionIds' | 'threads'>[]
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const group of botGroups) {
    for (const sessionId of collectExcludedBotTeamSessionIds([group])) {
      ids.add(JSON.stringify([group.hostId, sessionId]))
    }
  }
  for (const bot of bots) {
    if (bot.chatSessionId) {
      ids.add(JSON.stringify([bot.hostId, bot.chatSessionId]))
    }
  }
  return ids
}

export function isExcludedProjectSession(
  sessionId: string,
  excluded: ReadonlySet<string> | undefined,
  hostId: ExecutionHostId
): boolean {
  return (
    isAnyBotGroupMemberSession(sessionId) ||
    Boolean(excluded?.has(JSON.stringify([hostId, sessionId])) || excluded?.has(sessionId))
  )
}

function extractSessionIdFromTabOrPane(tabId: string | undefined, paneKey?: string): string | null {
  if (tabId && tabId.startsWith(STRUCTURED_TAB_PREFIX)) {
    return tabId.slice(STRUCTURED_TAB_PREFIX.length)
  }
  if (paneKey) {
    const colonIndex = paneKey.indexOf(':')
    if (colonIndex !== -1 && colonIndex < paneKey.length - 1) {
      return paneKey.slice(colonIndex + 1)
    }
  }
  return null
}

export function isExcludedBotSessionTabId(
  tabId: string | undefined,
  excludedBotSessionIds: ReadonlySet<string>,
  hostId: ExecutionHostId = 'local'
): boolean {
  if (!tabId) {
    return false
  }
  if (
    tabId.includes('bot-group-member-') ||
    tabId.includes(REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX)
  ) {
    return true
  }
  const sessionId = extractSessionIdFromTabOrPane(tabId) ?? tabId
  return isExcludedProjectSession(sessionId, excludedBotSessionIds, hostId)
}

export function hasThreadOrchestrationContext(thread: AgentPaneThread): boolean {
  if (
    thread.currentAgentEntry?.orchestration ||
    thread.paneEntry?.orchestration ||
    thread.latestEvent?.entry.orchestration
  ) {
    return true
  }
  return thread.events.some((event) => Boolean(event.entry.orchestration))
}

export function isBotOrOrchestrationWorktree(
  worktree: Pick<Worktree, 'id' | 'hostId'>,
  resolvedHostId: ExecutionHostId,
  botOwnedWorktreeIdentities: ReadonlySet<string>,
  worktreeLineageById?: Readonly<Record<string, WorktreeLineage | undefined>>
): boolean {
  if (
    botOwnedWorktreeIdentities.has(getWorktreeHostIdentity({ ...worktree, hostId: resolvedHostId }))
  ) {
    return true
  }
  const lineage = worktreeLineageById?.[worktree.id]
  if (!lineage) {
    return false
  }
  return (
    lineage.origin === 'orchestration' ||
    lineage.capture?.source === 'bot-hand-over' ||
    Boolean(lineage.orchestrationRunId)
  )
}

export function isExcludedBotOrTeamThread(
  thread: AgentPaneThread,
  resolvedHostId: ExecutionHostId,
  ctx: {
    botHomeWorktreeIds: ReadonlySet<string>
    botOwnedWorktreeIdentities: ReadonlySet<string>
    excludedBotSessionIds: ReadonlySet<string>
    worktreeLineageById?: Readonly<Record<string, WorktreeLineage | undefined>>
  }
): boolean {
  if (
    ctx.botHomeWorktreeIds.has(JSON.stringify([resolvedHostId, thread.worktree.id])) ||
    ctx.botHomeWorktreeIds.has(thread.worktree.id)
  ) {
    return true
  }
  if (
    isBotOrOrchestrationWorktree(
      thread.worktree,
      resolvedHostId,
      ctx.botOwnedWorktreeIdentities,
      ctx.worktreeLineageById
    )
  ) {
    return true
  }
  if (
    thread.paneKey.includes('bot-group-member-') ||
    thread.paneKey.includes(REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX) ||
    isExcludedBotSessionTabId(thread.tab?.id, ctx.excludedBotSessionIds, resolvedHostId)
  ) {
    return true
  }
  const sessionId =
    thread.paneEntry?.orcaSessionId ??
    thread.currentAgentEntry?.orcaSessionId ??
    extractSessionIdFromTabOrPane(thread.tab?.id, thread.paneKey)
  if (sessionId && isExcludedProjectSession(sessionId, ctx.excludedBotSessionIds, resolvedHostId)) {
    return true
  }
  if (hasThreadOrchestrationContext(thread)) {
    return true
  }
  return false
}
