import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../../shared/bot-types'
import { botGroupRoomMembers, type BotGroup } from '../../../../../shared/bots/bot-group'
import { botGroupStatus } from '../../../../../shared/bots/bot-group-status'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import { getFolderWorkspaceHostIdentity } from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import {
  selectWorkspaceLastActivityAt,
  type ActivityStamps
} from '@/store/slices/worktrees/session/workspace-activity-stamps'
import type { HostPlatformBucket } from './sidebar-four-zone-model'
import {
  entryStatusForRunning,
  isDesktopOrchestrationDispatchedPrompt,
  type DesktopRunningWindowStatus,
  type TeamDelegatedActivity
} from './sidebar-running-filters'
import { resolveDesktopRunningQuestion } from './sidebar-running-question'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'

export function buildDesktopBotGroupItem(args: {
  group: BotGroup
  home: FolderWorkspace | undefined
  delegated: TeamDelegatedActivity | undefined
  agentStatusByPaneKey: ReadonlyMap<string, AgentStatusEntry>
  folderActivityStamps: ActivityStamps
  canonicalHost: ExecutionHostId
  deviceName: string
  platform: HostPlatformBucket
  now: number
}): DesktopRunningWindowItem {
  const { group, home, delegated, agentStatusByPaneKey, folderActivityStamps, now } = args
  const teamKey = `${group.hostId}::${group.id}`
  const dot = botGroupStatus(group, agentStatusByPaneKey, now)
  const baseStatus: DesktopRunningWindowStatus =
    dot === 'permission' ? 'attention' : dot === 'working' ? 'working' : 'idle'
  const status: DesktopRunningWindowStatus =
    delegated &&
    (baseStatus === 'idle' || (delegated.status === 'attention' && baseStatus === 'working'))
      ? delegated.status
      : baseStatus
  let memberAt = 0
  let latestMemberPrompt = ''
  for (const room of botGroupRoomMembers(group)) {
    for (const m of room) {
      const e = agentStatusByPaneKey.get(chatPaneKey(m.sessionId))
      if (e) {
        const at = e.updatedAt || e.stateStartedAt || 0
        if (at >= memberAt) {
          const cleaned = resolveDesktopRunningQuestion(e.prompt)
          if (cleaned) {
            latestMemberPrompt = cleaned
          }
        }
        memberAt = Math.max(memberAt, at)
      }
    }
  }
  const teamQuestion = latestMemberPrompt || resolveDesktopRunningQuestion(group.latest?.text)
  const homeStamp = home
    ? selectWorkspaceLastActivityAt(
        folderActivityStamps,
        home,
        getFolderWorkspaceHostIdentity(home)
      )
    : 0
  const lastActivityAt = Math.max(
    group.latest?.at ?? 0,
    delegated?.lastActivityAt ?? 0,
    memberAt,
    homeStamp
  )
  return {
    key: `team:${teamKey}`,
    kind: 'team',
    status,
    title: group.name,
    subtitle:
      delegated && baseStatus === 'idle'
        ? `${delegated.memberName} 正在执行团队任务`
        : group.latest?.text?.trim() || 'Bot 团队',
    ...(teamQuestion ? { question: teamQuestion } : {}),
    hostId: args.canonicalHost,
    deviceName: args.deviceName,
    platform: args.platform,
    lastActivityAt,
    unread: home?.isUnread === true,
    group
  }
}

export function buildDesktopBotHomeItem(args: {
  bot: Bot
  botGroupKey: string
  sideSummary: { total: number; active: number } | undefined
  isTeamMember: boolean
  home: FolderWorkspace | undefined
  agentStatusByPaneKey: ReadonlyMap<string, AgentStatusEntry>
  folderActivityStamps: ActivityStamps
  canonicalHost: ExecutionHostId
  deviceName: string
  platform: HostPlatformBucket
  now: number
}): DesktopRunningWindowItem | null {
  const { bot, botGroupKey, sideSummary, isTeamMember, home, agentStatusByPaneKey, now } = args
  const directEntry = bot.chatSessionId
    ? agentStatusByPaneKey.get(chatPaneKey(bot.chatSessionId))
    : undefined
  if (
    !sideSummary &&
    isTeamMember &&
    (!directEntry || isDesktopOrchestrationDispatchedPrompt(directEntry.prompt))
  ) {
    return null
  }
  const status: DesktopRunningWindowStatus = bot.paused
    ? 'idle'
    : entryStatusForRunning(directEntry, now)
  const homeStamp = home
    ? selectWorkspaceLastActivityAt(
        args.folderActivityStamps,
        home,
        getFolderWorkspaceHostIdentity(home)
      )
    : 0
  const directAt = directEntry ? directEntry.updatedAt || directEntry.stateStartedAt || 0 : 0
  const botQuestion = resolveDesktopRunningQuestion(directEntry?.prompt)
  return {
    key: `bot:${bot.hostId}::${bot.id}`,
    kind: 'bot',
    status,
    title: bot.name,
    subtitle:
      directEntry?.lastAssistantMessage?.trim() ||
      directEntry?.lastCompletedAssistantMessage?.trim() ||
      (sideSummary && sideSummary.active > 0
        ? `${sideSummary.active} 个子标签正在运行`
        : '单独 Bot'),
    ...(botQuestion ? { question: botQuestion } : {}),
    hostId: args.canonicalHost,
    deviceName: args.deviceName,
    platform: args.platform,
    lastActivityAt: isTeamMember ? directAt : Math.max(directAt, homeStamp),
    unread: home?.isUnread === true,
    parentGroupKey: botGroupKey,
    isPrimaryInGroup: true,
    bot
  }
}
