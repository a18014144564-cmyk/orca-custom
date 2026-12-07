import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../../shared/bot-types'
import { botGroupRoomMembers, type BotGroup } from '../../../../../shared/bots/bot-group'
import { botGroupStatus } from '../../../../../shared/bots/bot-group-status'
import { isHome, type BotHomeOwner } from '../../../../../shared/bots/bot-homes'
import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import { getFolderWorkspaceHostIdentity } from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import {
  selectWorkspaceLastActivityAt,
  type ActivityStamps
} from '@/store/slices/worktrees/session/workspace-activity-stamps'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { WorktreeLineage } from '../../../../../shared/worktree/lineage-types'
import {
  hasThreadOrchestrationContext,
  isExcludedBotOrTeamThread
} from './sidebar-codex-bot-filter'
import type { HostPlatformBucket } from './sidebar-four-zone-model'
import {
  buildDesktopTeamContext,
  entryStatusForRunning,
  groupDesktopRunningItemsBySection,
  isDesktopBotSideChatExcluded,
  isDesktopOrchestrationDispatchedPrompt,
  shouldKeepDesktopRunningWindow,
  threadStatusForRunning,
  type DesktopRunningWindowStatus
} from './sidebar-running-filters'
import type { DesktopRunningWindowsPrefs } from './sidebar-running-prefs'
import {
  compareRunningTreeItems,
  getDesktopAutoExpiredAt,
  sortDesktopExpiredItems,
  type DesktopExpiredRunningWindowItem,
  type DesktopRunningWindowItem,
  type DesktopRunningWindowsModel
} from './sidebar-running-tree'

export {
  formatDesktopRunningAge,
  type DesktopRunningSectionBucket,
  type DesktopRunningWindowKind,
  type DesktopRunningWindowStatus
} from './sidebar-running-filters'
export { formatDesktopDisappearedAgo } from './sidebar-running-tree'
export type {
  DesktopExpiredRunningWindowItem,
  DesktopRunningDeviceGroup,
  DesktopRunningWindowItem,
  DesktopRunningWindowsModel,
  DesktopRunningWindowTree,
  RunningWindowTreeNode
} from './sidebar-running-tree'

export function buildDesktopRunningWindows(args: {
  allThreads: readonly AgentPaneThread[]
  repos: readonly Repo[]
  folderWorkspaces: readonly FolderWorkspace[]
  bots: readonly Bot[]
  botGroups: readonly BotGroup[]
  botOwnedWorktreeIdentities: ReadonlySet<string>
  excludedBotSessionIds: ReadonlySet<string>
  worktreeLineageById?: Readonly<Record<string, WorktreeLineage | undefined>>
  agentStatusByPaneKey: ReadonlyMap<string, AgentStatusEntry>
  folderActivityStamps: ActivityStamps
  hostPlatformById: ReadonlyMap<ExecutionHostId, HostPlatformBucket>
  hostLabelById: ReadonlyMap<ExecutionHostId, string>
  canonicalHostById?: ReadonlyMap<ExecutionHostId, ExecutionHostId>
  defaultHostId: ExecutionHostId
  prefs: DesktopRunningWindowsPrefs
  now?: number
}): DesktopRunningWindowsModel {
  const now = args.now ?? Date.now()
  const botHomeOwners: BotHomeOwner[] = [...args.bots, ...args.botGroups]
  const botHomeWorktreeIds = new Set<string>()
  const folderById = new Map<string, FolderWorkspace>()
  for (const folder of args.folderWorkspaces) {
    folderById.set(folder.id, folder)
    if (isHome(folder, botHomeOwners)) {
      botHomeWorktreeIds.add(folderWorkspaceKey(folder.id))
    }
  }
  const repoById = new Map<string, Repo>(args.repos.map((r) => [r.id, r]))
  const canonicalOf = (hostId: ExecutionHostId): ExecutionHostId =>
    args.canonicalHostById?.get(hostId) ?? hostId
  const platformOf = (hostId: ExecutionHostId): HostPlatformBucket =>
    args.hostPlatformById.get(hostId) ?? args.hostPlatformById.get(canonicalOf(hostId)) ?? 'other'
  const labelOf = (hostId: ExecutionHostId): string =>
    args.hostLabelById.get(canonicalOf(hostId)) ?? args.hostLabelById.get(hostId) ?? '本机'

  const botByHomeKey = new Map<string, Bot>()
  for (const bot of args.bots) {
    const wsKey = folderWorkspaceKey(bot.folderWorkspaceId)
    botByHomeKey.set(`${bot.hostId}::${wsKey}`, bot)
    botByHomeKey.set(`${canonicalOf(bot.hostId)}::${wsKey}`, bot)
  }

  const rawItems: DesktopRunningWindowItem[] = []
  const expiredItems: DesktopExpiredRunningWindowItem[] = []
  const botsWithKeptSideChats = new Map<string, { total: number; active: number }>()
  const keepOrExpire = (candidate: DesktopRunningWindowItem, forceKeep = false): boolean => {
    if (forceKeep || shouldKeepDesktopRunningWindow(candidate, args.prefs, now)) {
      rawItems.push(candidate)
      return true
    }
    const disappearedAt = getDesktopAutoExpiredAt(candidate, args.prefs, now)
    if (disappearedAt !== null) {
      expiredItems.push({ item: candidate, disappearedAt })
    }
    return false
  }

  for (const thread of args.allThreads) {
    if (thread.worktree.id === FLOATING_TERMINAL_WORKTREE_ID) {
      continue
    }
    const repo = thread.repo ?? repoById.get(thread.worktree.repoId) ?? null
    if (repo?.hiddenAt || repo?.orcadRetained) {
      continue
    }
    const hostId = getWorktreeExecutionHostId(thread.worktree, repo ?? undefined, args.defaultHostId)
    const canonicalHost = canonicalOf(hostId)
    const ownerBot =
      botByHomeKey.get(`${hostId}::${thread.worktree.id}`) ??
      botByHomeKey.get(`${canonicalHost}::${thread.worktree.id}`)
    if (ownerBot) {
      if (isDesktopBotSideChatExcluded(thread, ownerBot, args.excludedBotSessionIds)) {
        continue
      }
      const botGroupKey = `bot-home:${canonicalOf(ownerBot.hostId)}::${ownerBot.id}`
      const sideItem: DesktopRunningWindowItem = {
        key: `bot-chat:${thread.paneKey}`,
        kind: 'bot',
        status: threadStatusForRunning(thread),
        title: thread.paneTitle.trim() || ownerBot.name,
        subtitle: `${ownerBot.name} · 子窗口`,
        hostId: canonicalHost,
        deviceName: labelOf(canonicalHost),
        platform: platformOf(canonicalHost),
        lastActivityAt: thread.latestTimestamp || 0,
        unread: thread.unread,
        parentGroupKey: botGroupKey,
        isPrimaryInGroup: false,
        thread,
        bot: ownerBot
      }
      if (keepOrExpire(sideItem)) {
        const prev = botsWithKeptSideChats.get(botGroupKey) ?? { total: 0, active: 0 }
        botsWithKeptSideChats.set(botGroupKey, {
          total: prev.total + 1,
          active: prev.active + (sideItem.status === 'idle' ? 0 : 1)
        })
      }
      continue
    }
    if (
      hasThreadOrchestrationContext(thread) ||
      isExcludedBotOrTeamThread(thread, hostId, {
        botHomeWorktreeIds,
        botOwnedWorktreeIdentities: args.botOwnedWorktreeIdentities,
        excludedBotSessionIds: args.excludedBotSessionIds,
        worktreeLineageById: args.worktreeLineageById
      })
    ) {
      continue
    }
    const projectName = repo?.displayName || thread.worktree.displayName || '项目'
    const item: DesktopRunningWindowItem = {
      key: `proj:${thread.paneKey}`,
      kind: 'project',
      status: threadStatusForRunning(thread),
      title: thread.paneTitle.trim() || thread.worktree.displayName.trim() || projectName,
      subtitle: projectName,
      hostId: canonicalHost,
      deviceName: labelOf(canonicalHost),
      platform: platformOf(canonicalHost),
      lastActivityAt: Math.max(thread.latestTimestamp || 0, thread.worktree.lastActivityAt ?? 0),
      unread: thread.unread,
      parentGroupKey: `workspace:${canonicalHost}::${thread.worktree.id}`,
      isPrimaryInGroup: false,
      thread
    }
    keepOrExpire(item)
  }

  const { teamMemberKeys, delegatedByTeamKey } = buildDesktopTeamContext(
    args.botGroups,
    args.bots,
    args.agentStatusByPaneKey,
    now
  )

  for (const group of args.botGroups) {
    const teamKey = `${group.hostId}::${group.id}`
    const home = folderById.get(group.folderWorkspaceId)
    const dot = botGroupStatus(group, args.agentStatusByPaneKey, now)
    const baseStatus: DesktopRunningWindowStatus =
      dot === 'permission' ? 'attention' : dot === 'working' ? 'working' : 'idle'
    const delegated = delegatedByTeamKey.get(teamKey)
    const status: DesktopRunningWindowStatus =
      delegated &&
      (baseStatus === 'idle' || (delegated.status === 'attention' && baseStatus === 'working'))
        ? delegated.status
        : baseStatus
    let memberAt = 0
    for (const room of botGroupRoomMembers(group)) {
      for (const m of room) {
        const e = args.agentStatusByPaneKey.get(chatPaneKey(m.sessionId))
        if (e) {
          memberAt = Math.max(memberAt, e.updatedAt || e.stateStartedAt || 0)
        }
      }
    }
    const homeStamp = home
      ? selectWorkspaceLastActivityAt(
          args.folderActivityStamps,
          home,
          getFolderWorkspaceHostIdentity(home)
        )
      : 0
    const lastActivityAt = Math.max(group.latest?.at ?? 0, delegated?.lastActivityAt ?? 0, memberAt, homeStamp)
    const canonicalHost = canonicalOf(group.hostId)
    const item: DesktopRunningWindowItem = {
      key: `team:${teamKey}`,
      kind: 'team',
      status,
      title: group.name,
      subtitle:
        delegated && baseStatus === 'idle'
          ? `${delegated.memberName} 正在执行团队任务`
          : group.latest?.text?.trim() || 'Bot 团队',
      hostId: canonicalHost,
      deviceName: labelOf(canonicalHost),
      platform: platformOf(canonicalHost),
      lastActivityAt,
      unread: home?.isUnread === true,
      group
    }
    keepOrExpire(item)
  }

  for (const bot of args.bots) {
    const canonicalHost = canonicalOf(bot.hostId)
    const botGroupKey = `bot-home:${canonicalHost}::${bot.id}`
    const sideSummary = botsWithKeptSideChats.get(botGroupKey)
    const isTeamMember =
      teamMemberKeys.has(`${bot.hostId}::${bot.id}`) || teamMemberKeys.has(`remote::${bot.id}`)
    const home = folderById.get(bot.folderWorkspaceId)
    const directEntry = bot.chatSessionId
      ? args.agentStatusByPaneKey.get(chatPaneKey(bot.chatSessionId))
      : undefined
    if (
      !sideSummary &&
      isTeamMember &&
      (!directEntry || isDesktopOrchestrationDispatchedPrompt(directEntry.prompt))
    ) {
      continue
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
    const item: DesktopRunningWindowItem = {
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
      hostId: canonicalHost,
      deviceName: labelOf(canonicalHost),
      platform: platformOf(canonicalHost),
      lastActivityAt: isTeamMember ? directAt : Math.max(directAt, homeStamp),
      unread: home?.isUnread === true,
      parentGroupKey: botGroupKey,
      isPrimaryInGroup: true,
      bot
    }
    keepOrExpire(item, Boolean(sideSummary))
  }

  rawItems.sort(compareRunningTreeItems)
  return {
    items: rawItems,
    expiredItems: sortDesktopExpiredItems(expiredItems),
    ...groupDesktopRunningItemsBySection(rawItems)
  }
}
