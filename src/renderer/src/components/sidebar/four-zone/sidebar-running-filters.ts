import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import { isAgentStatusFresh } from '../../../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../../shared/bot-types'
import { botGroupRoomMembers, type BotGroup } from '../../../../../shared/bots/bot-group'
import type { DesktopRunningWindowsPrefs } from './sidebar-running-prefs'

export type DesktopRunningWindowKind = 'project' | 'bot' | 'team'
export type DesktopRunningWindowStatus = 'attention' | 'working' | 'idle'

export type TeamDelegatedActivity = Readonly<{
  status: 'attention' | 'working'
  lastActivityAt: number
  memberName: string
}>

const ORCHESTRATION_MAIL_PROMPT_RE =
  /^\s*(?:────\s*From:|---\s*Orchestration Messages\s*\(|You have \d+ (?:new )?orchestration |An item was added for you:|You are answering in the shared group )/i

export function isDesktopOrchestrationDispatchedPrompt(prompt: string | null | undefined): boolean {
  if (!prompt) {
    return false
  }
  return (
    ORCHESTRATION_MAIL_PROMPT_RE.test(prompt) ||
    prompt.includes('[Reply: orca orchestration reply') ||
    prompt.includes('orca bot item show ')
  )
}

export function shouldKeepDesktopRunningWindow(
  item: { key: string; status: DesktopRunningWindowStatus; lastActivityAt: number },
  prefs: DesktopRunningWindowsPrefs,
  now: number
): boolean {
  if (item.status === 'attention' || item.status === 'working') {
    return true
  }
  if (!Number.isFinite(item.lastActivityAt) || item.lastActivityAt <= 0) {
    return false
  }
  const dismissedAt = prefs.dismissedAtByKey[item.key]
  if (dismissedAt !== undefined && item.lastActivityAt <= dismissedAt + 1000) {
    return false
  }
  if (prefs.idleHideMs === null) {
    return true
  }
  if (prefs.idleHideMs === 0) {
    return false
  }
  return now - item.lastActivityAt < prefs.idleHideMs
}

export function entryStatusForRunning(
  entry: AgentStatusEntry | undefined,
  now: number
): DesktopRunningWindowStatus {
  if (!entry || !isAgentStatusFresh(entry, now)) {
    return 'idle'
  }
  if (entry.state === 'blocked' || entry.state === 'waiting') {
    return 'attention'
  }
  if (entry.state === 'working') {
    return 'working'
  }
  return 'idle'
}

export function threadStatusForRunning(thread: AgentPaneThread): DesktopRunningWindowStatus {
  if (thread.currentAgentState === 'blocked' || thread.currentAgentState === 'waiting') {
    return 'attention'
  }
  if (
    thread.currentAgentState === 'working' ||
    thread.currentAgentState === 'monitoring' ||
    thread.currentAgentState === 'unverifiable'
  ) {
    return 'working'
  }
  return 'idle'
}

/**
 * Mirrors mobile `collectTeamBotFilterContext` + `collectTeamDelegatedActivity`:
 * maps every team member bot to its owning team and rolls live mail/item-dispatched turns back up to the team card.
 */
export function buildDesktopTeamContext(
  botGroups: readonly BotGroup[],
  bots: readonly Bot[],
  statusByPaneKey: ReadonlyMap<string, AgentStatusEntry>,
  now: number
): { teamMemberKeys: Set<string>; delegatedByTeamKey: Map<string, TeamDelegatedActivity> } {
  const teamMemberKeys = new Set<string>()
  const owningTeamKeyByBot = new Map<string, string>()
  const owningTeamActivity = new Map<string, number>()
  const recordOwner = (memberKey: string, teamKey: string, at: number) => {
    teamMemberKeys.add(memberKey)
    if (at >= (owningTeamActivity.get(memberKey) ?? -1)) {
      owningTeamActivity.set(memberKey, at)
      owningTeamKeyByBot.set(memberKey, teamKey)
    }
  }
  for (const group of botGroups) {
    const teamKey = `${group.hostId}::${group.id}`
    const at = group.latest?.at ?? 0
    for (const room of botGroupRoomMembers(group)) {
      for (const member of room) {
        if (member.botId) {
          recordOwner(`${group.hostId}::${member.botId}`, teamKey, at)
        }
      }
    }
    for (const remote of group.remoteMembers ?? []) {
      if (remote.botId) {
        recordOwner(`remote::${remote.botId}`, teamKey, at)
      }
    }
  }
  const delegatedByTeamKey = new Map<string, TeamDelegatedActivity>()
  for (const bot of bots) {
    if (bot.paused || !bot.chatSessionId) {
      continue
    }
    const ownerTeamKey =
      owningTeamKeyByBot.get(`${bot.hostId}::${bot.id}`) ??
      owningTeamKeyByBot.get(`remote::${bot.id}`)
    if (!ownerTeamKey) {
      continue
    }
    const entry = statusByPaneKey.get(chatPaneKey(bot.chatSessionId))
    if (!entry || !isDesktopOrchestrationDispatchedPrompt(entry.prompt)) {
      continue
    }
    const status = entryStatusForRunning(entry, now)
    if (status === 'idle') {
      continue
    }
    const lastActivityAt = entry.updatedAt || entry.stateStartedAt || 0
    const prev = delegatedByTeamKey.get(ownerTeamKey)
    if (
      !prev ||
      (status === 'attention' && prev.status !== 'attention') ||
      (status === prev.status && lastActivityAt > prev.lastActivityAt)
    ) {
      delegatedByTeamKey.set(ownerTeamKey, { status, lastActivityAt, memberName: bot.name })
    }
  }
  return { teamMemberKeys, delegatedByTeamKey }
}

export function formatDesktopRunningAge(
  item: { status: DesktopRunningWindowStatus; lastActivityAt: number },
  now: number = Date.now()
): string {
  if (item.status === 'attention') {
    return '待确认'
  }
  if (item.status === 'working') {
    return '运行中'
  }
  const deltaSec = Math.max(0, Math.floor((now - item.lastActivityAt) / 1000))
  if (deltaSec < 60) {
    return '空闲 刚刚'
  }
  const mins = Math.floor(deltaSec / 60)
  if (mins < 60) {
    return `空闲 ${mins}m`
  }
  const hours = Math.floor(mins / 60)
  if (hours < 24) {
    return `空闲 ${hours}h`
  }
  return `空闲 ${Math.floor(hours / 24)}d`
}
