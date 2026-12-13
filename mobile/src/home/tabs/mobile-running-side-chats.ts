import {
  isAnyBotGroupMemberSession,
  REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX
} from '../../../../src/shared/bots/bot-group'
import { agentListTitle } from '../../agents/agent-list-row-text'
import {
  agentStatusGroup,
  agentListRowKey,
  listedAgentVerdict,
  type AgentListRow
} from '../../agents/agent-list-rows'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import { agentDotState, agentRowTimeAt } from '../../worktree/agent-lineage/agent-row-display'
import type { HomeBotRow } from '../bots/home-bot-rows'

/**
 * Reads side-chat tabs inside each Bot's own home workspace directly from host agent entries,
 * so bot-launched side chats (even those with parentPaneKey or handoff prompts) are never lost.
 */
export function collectMobileBotHomeSideChats(args: {
  hostId: string
  connected: boolean
  info: HostWorktreeInfo | undefined
  botRowByHome: ReadonlyMap<string, HomeBotRow>
  botSessionIds: ReadonlySet<string>
  now: number
}): readonly { ownerBot: HomeBotRow; agentRow: AgentListRow; workerCount?: number }[] {
  const { hostId, connected, info, botRowByHome, botSessionIds, now } = args
  if (!info || botRowByHome.size === 0) {
    return []
  }
  const liveAgents = connected && !info.catalogUnavailable ? info.agents : undefined
  const live = liveAgents !== undefined
  const entries = liveAgents ?? info.lastSeenAgents ?? info.agents ?? []
  const out: { ownerBot: HomeBotRow; agentRow: AgentListRow; workerCount?: number }[] = []

  for (const entry of entries) {
    const ownerBot = botRowByHome.get(`${hostId}::${entry.worktreeId}`)
    if (!ownerBot) {
      continue
    }
    const { agent } = entry
    if (
      agent.paneKey.includes('bot-group-member-') ||
      agent.paneKey.includes(REMOTE_BOT_GROUP_MEMBER_SESSION_PREFIX) ||
      isAnyBotGroupMemberSession(agent.orcaSessionId)
    ) {
      continue
    }
    const colonIdx = agent.paneKey.indexOf(':')
    const paneSession = colonIdx !== -1 ? agent.paneKey.slice(colonIdx + 1) : ''
    if (
      (agent.orcaSessionId && botSessionIds.has(agent.orcaSessionId)) ||
      (paneSession && botSessionIds.has(paneSession))
    ) {
      continue
    }
    const verdict = listedAgentVerdict(agent)
    const workers =
      live &&
      ownerBot.kind === 'bot' &&
      (ownerBot.executionHost ?? 'local') === (entry.executionHost?.id ?? 'local')
        ? ownerBot.chatWorkers?.get(agent.orcaSessionId || paneSession)
        : undefined
    const direct = !live ? 'idle' : verdict ? verdict.status : agentDotState(agent, now)
    const dotState =
      !workers || agentStatusGroup(direct) === 'needs-you'
        ? direct
        : workers.waiting
          ? 'permission'
          : 'working'
    const title = verdict?.title.trim() || agentListTitle(agent)
    out.push({
      ownerBot,
      workerCount: workers?.count,
      agentRow: {
        key: agentListRowKey(hostId, agent.paneKey),
        hostId,
        entry,
        title,
        forked: agent.conversationForked === true && title === agent.conversationName?.trim(),
        dotState,
        timeAt: verdict?.sortAt ?? agentRowTimeAt(agent),
        stale: !live,
        offline: !connected,
        unread: live && verdict ? verdict.unread : undefined,
        clearable: false,
        depth: 0,
        workers: []
      }
    })
  }
  return out
}
