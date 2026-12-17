import { translate } from '@/i18n/i18n'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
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
  isDesktopRunningWindowDismissed,
  resolveDesktopEffectiveActivityAt,
  shouldKeepDesktopRunningWindow,
  threadStatusForRunning,
  type DesktopRunningWindowStatus
} from './sidebar-running-filters'
import {
  isDesktopRunningWindowCompletedUnseen,
  type DesktopRunningWindowsPrefs
} from './sidebar-running-prefs'
import { buildDesktopBotGroupItem } from './sidebar-running-group-item'
import {
  resolveDesktopRunningQuestion,
  resolveDesktopThreadQuestion
} from './sidebar-running-question'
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
  for (const folder of selectFolderWorkspaces(args)) {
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
      const effectiveActivityAt = resolveDesktopEffectiveActivityAt(candidate, args.prefs)
      const completedUnseen = isDesktopRunningWindowCompletedUnseen(candidate, args.prefs)
      const pinned = args.prefs.pinnedAtByKey?.[candidate.key] !== undefined
      rawItems.push(
        effectiveActivityAt > candidate.lastActivityAt
          ? { ...candidate, lastActivityAt: effectiveActivityAt, completedUnseen, pinned }
          : { ...candidate, completedUnseen, pinned }
      )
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
    const hostId = getWorktreeExecutionHostId(
      thread.worktree,
      repo ?? undefined,
      args.defaultHostId
    )
    const canonicalHost = canonicalOf(hostId)
    const ownerBot =
      botByHomeKey.get(`${hostId}::${thread.worktree.id}`) ??
      botByHomeKey.get(`${canonicalHost}::${thread.worktree.id}`)
    if (ownerBot) {
      if (isDesktopBotSideChatExcluded(thread, ownerBot, args.excludedBotSessionIds)) {
        continue
      }
      const botGroupKey = `bot-home:${canonicalOf(ownerBot.hostId)}::${ownerBot.id}`
      const sideQuestion = resolveDesktopThreadQuestion(thread, args.agentStatusByPaneKey)
      const sideItem: DesktopRunningWindowItem = {
        key: `bot-chat:${JSON.stringify([hostId, thread.paneKey])}`,
        kind: 'bot',
        status: threadStatusForRunning(thread),
        title: thread.paneTitle.trim() || ownerBot.name,
        subtitle: translate('fourZone.valueChildWindow', '{{name}} · Child window', {
          name: ownerBot.name
        }),
        ...(sideQuestion ? { question: sideQuestion } : {}),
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
    const projectQuestion = resolveDesktopThreadQuestion(thread, args.agentStatusByPaneKey)
    const item: DesktopRunningWindowItem = {
      key: `proj:${JSON.stringify([hostId, thread.paneKey])}`,
      kind: 'project',
      status: threadStatusForRunning(thread),
      title: thread.paneTitle.trim() || thread.worktree.displayName.trim() || projectName,
      subtitle: projectName,
      ...(projectQuestion ? { question: projectQuestion } : {}),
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
    const canonicalHost = canonicalOf(group.hostId)
    keepOrExpire(
      buildDesktopBotGroupItem({
        group,
        home: folderById.get(group.folderWorkspaceId),
        delegated: delegatedByTeamKey.get(teamKey),
        agentStatusByPaneKey: args.agentStatusByPaneKey,
        folderActivityStamps: args.folderActivityStamps,
        canonicalHost,
        deviceName: labelOf(canonicalHost),
        platform: platformOf(canonicalHost),
        now
      })
    )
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
    const botQuestion = resolveDesktopRunningQuestion(directEntry?.prompt)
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
      ...(botQuestion ? { question: botQuestion } : {}),
      hostId: canonicalHost,
      deviceName: labelOf(canonicalHost),
      platform: platformOf(canonicalHost),
      lastActivityAt: isTeamMember ? directAt : Math.max(directAt, homeStamp),
      unread: home?.isUnread === true,
      parentGroupKey: botGroupKey,
      isPrimaryInGroup: true,
      bot
    }
    keepOrExpire(item, Boolean(sideSummary) && !isDesktopRunningWindowDismissed(item, args.prefs))
  }

  rawItems.sort(compareRunningTreeItems)
  return {
    items: rawItems,
    expiredItems: sortDesktopExpiredItems(expiredItems),
    ...groupDesktopRunningItemsBySection(rawItems, args.prefs.sectionOrder)
  }
}
