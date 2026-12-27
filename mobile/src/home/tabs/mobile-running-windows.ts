import { collectMobileBotHomeSideChats } from './mobile-running-side-chats'
import { splitWorktreeId } from '../../../../src/shared/worktree/id'
import {
  isDispatchBoundBotHome,
  isDispatchBoundPaneOrSession,
  type DispatchBoundWindowIndex
} from '../../../../src/shared/dispatch/dispatch-window-sync'
import { resolveRunningHomeChat, runningWorktreeInfo } from './mobile-running-summary'
import { agentStatusGroup, hostAgents, type AgentListInput } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { MobileArchivedCodexThread } from './mobile-codex-thread-archive'
import { collectRecentRunningItems } from './mobile-running-recent'
import {
  collectTeamBotFilterContext,
  collectTeamDelegatedActivity,
  indexBotHomeRows,
  isDispatchedOrTeamWorkerRow
} from './mobile-running-filters'
import {
  isMobileRunningWindowCompletedUnseen,
  type MobileRunningWindowsPrefs
} from './mobile-running-prefs'
import {
  getMobileAutoExpiredAt,
  resolveMobileEffectiveActivityAt,
  shouldKeepMobileRunningWindow,
  sortMobileExpiredItems,
  type MobileExpiredRunningWindowItem
} from './mobile-running-expired'
import {
  compareMobileRunningItems,
  groupMobileRunningItemsBySection,
  type MobileRunningDevicePlatform,
  type MobileRunningWindowItem,
  type MobileRunningWindowsModel,
  type MobileRunningWindowStatus
} from './mobile-running-tree'

export * from './mobile-running-prefs'
export {
  countActiveMobileRunningWindows,
  isMobileRunningItemSelected,
  summarizeActiveMobileRunningWindows,
  type ActiveMobileRunningSummary
} from './mobile-running-summary'
export {
  formatMobileDisappearedAgo,
  formatRunningWindowAge,
  type MobileExpiredRunningWindowItem
} from './mobile-running-expired'
export type {
  MobileRunningDeviceGroup,
  MobileRunningDevicePlatform,
  MobileRunningSectionBucket,
  MobileRunningWindowItem,
  MobileRunningWindowKind,
  MobileRunningWindowsModel,
  MobileRunningWindowStatus,
  MobileRunningWindowTree
} from './mobile-running-tree'

export function buildMobileRunningWindows(args: {
  hosts: readonly HostCatalogEntry[]
  winHostIds: ReadonlySet<string>
  macHostIds: ReadonlySet<string>
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botRows: readonly HomeBotRow[]
  botHomeWorktreeIds: ReadonlySet<string>
  pendingActivity?: AgentListInput['pendingActivity']
  prefs: MobileRunningWindowsPrefs
  archivedThreads?: readonly MobileArchivedCodexThread[]
  dispatchBound?: DispatchBoundWindowIndex
  now?: number
}): MobileRunningWindowsModel {
  const now = args.now ?? Date.now()
  const safeWorktreeInfo = runningWorktreeInfo(args)
  const teamCtx = collectTeamBotFilterContext(args.botRows)
  const { botSessionIds, teamMemberKeys } = teamCtx
  const botRowByHome = indexBotHomeRows(args.botRows)
  const delegatedByTeam = collectTeamDelegatedActivity(args.botRows, safeWorktreeInfo, teamCtx, now)
  const platformOf = (hostId: string): MobileRunningDevicePlatform =>
    args.winHostIds.has(hostId) ? 'win' : args.macHostIds.has(hostId) ? 'mac' : 'other'

  const rawItems: MobileRunningWindowItem[] = []
  const history = new Map<string, MobileRunningWindowItem>()
  const expiredItems: MobileExpiredRunningWindowItem[] = []
  const botsWithKeptSideChats = new Map<string, { total: number; active: number }>()
  const pushKept = (candidate: MobileRunningWindowItem) => {
    const effectiveActivityAt = resolveMobileEffectiveActivityAt(candidate, args.prefs)
    const completedUnseen = isMobileRunningWindowCompletedUnseen(candidate, args.prefs)
    const pinned = args.prefs.pinnedAtByKey?.[candidate.key] !== undefined
    const next =
      effectiveActivityAt > candidate.lastActivityAt
        ? { ...candidate, lastActivityAt: effectiveActivityAt, completedUnseen, pinned }
        : { ...candidate, completedUnseen, pinned }
    rawItems.push(next)
  }
  const recordIfExpired = (candidate: MobileRunningWindowItem) => {
    if (
      candidate.status === 'idle' &&
      Number.isFinite(candidate.lastActivityAt) &&
      candidate.lastActivityAt > 0
    ) {
      history.set(candidate.key, candidate)
    }
    const disappearedAt = getMobileAutoExpiredAt(candidate, args.prefs, now)
    if (disappearedAt !== null) {
      expiredItems.push({
        item: {
          ...candidate,
          completedUnseen: isMobileRunningWindowCompletedUnseen(candidate, args.prefs)
        },
        disappearedAt
      })
    }
  }

  const isBoundAgent = (agent: { paneKey: string; orcaSessionId?: string }) =>
    isDispatchBoundPaneOrSession(args.dispatchBound, agent.paneKey, agent.orcaSessionId)

  for (const host of args.hosts) {
    const info = safeWorktreeInfo[host.id]
    const seenSideChatKeys = new Set<string>()
    for (const { ownerBot, agentRow, workerCount } of collectMobileBotHomeSideChats({
      hostId: host.id,
      connected: args.hostStates[host.id] === 'connected',
      info,
      botRowByHome,
      botSessionIds,
      pendingActivity: args.pendingActivity,
      now
    })) {
      seenSideChatKeys.add(agentRow.key)
      if (isBoundAgent(agentRow.entry.agent)) {
        continue
      }
      const group = agentRow.stale ? 'done' : agentStatusGroup(agentRow.dotState)
      const status: MobileRunningWindowStatus =
        group === 'needs-you' ? 'attention' : group === 'working' ? 'working' : 'idle'
      const botGroupKey =
        ownerBot.kind === 'bot' && ownerBot.bot?.id
          ? `bot-home:${ownerBot.pairedHostId}::${ownerBot.bot.id}`
          : undefined
      const item: MobileRunningWindowItem = {
        key: `bot-chat:${agentRow.key}`,
        kind: 'bot',
        status,
        workerCount,
        title: agentRow.title,
        tabTitle:
          ownerBot.kind === 'bot' &&
          (ownerBot.executionHost ?? 'local') === (agentRow.entry.executionHost?.id ?? 'local')
            ? ownerBot.ownChats?.find((chat) => chat.paneKey === agentRow.entry.agent.paneKey)
                ?.title
            : undefined,
        subtitle: ownerBot.title,
        hostId: host.id,
        deviceName: agentRow.entry.executionHost?.label ?? host.name,
        platform: agentRow.entry.executionHost ? 'other' : platformOf(host.id),
        lastActivityAt: agentRow.timeAt,
        unread: agentRow.unread === true,
        parentGroupKey: botGroupKey,
        isPrimaryInGroup: false,
        agentRow
      }
      if (shouldKeepMobileRunningWindow(item, args.prefs, now)) {
        pushKept(item)
        if (botGroupKey) {
          const prev = botsWithKeptSideChats.get(botGroupKey) ?? { total: 0, active: 0 }
          botsWithKeptSideChats.set(botGroupKey, {
            total: prev.total + 1,
            active: prev.active + (status === 'idle' ? 0 : 1)
          })
        }
      } else {
        recordIfExpired(item)
      }
    }
    const agentRows = hostAgents(
      {
        hosts: args.hosts,
        hostStates: args.hostStates,
        worktreeInfo: safeWorktreeInfo,
        pendingActivity: args.pendingActivity,
        now
      },
      host.id,
      'single-chat'
    ).roots
    for (const agentRow of agentRows) {
      if (
        seenSideChatKeys.has(agentRow.key) ||
        isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds) ||
        isBoundAgent(agentRow.entry.agent)
      ) {
        continue
      }
      const group = agentRow.stale ? 'done' : agentStatusGroup(agentRow.dotState)
      const status: MobileRunningWindowStatus =
        group === 'needs-you' ? 'attention' : group === 'working' ? 'working' : 'idle'
      const { worktreeId, executionHost } = agentRow.entry
      const repoId = splitWorktreeId(worktreeId)?.repoId
      const item: MobileRunningWindowItem = {
        key: `proj:${agentRow.key}`,
        kind: 'project',
        status,
        title: agentRow.title,
        subtitle: agentRow.entry.repo || agentRow.entry.workspaceName || '项目',
        hostId: host.id,
        deviceName: agentRow.entry.executionHost?.label ?? host.name,
        platform: agentRow.entry.executionHost ? 'other' : platformOf(host.id),
        lastActivityAt: agentRow.timeAt,
        unread: agentRow.unread === true,
        parentGroupKey: JSON.stringify([
          host.id,
          executionHost?.id ?? 'local',
          repoId ? 'project' : 'workspace',
          repoId || worktreeId
        ]),
        isPrimaryInGroup: false,
        agentRow
      }
      if (shouldKeepMobileRunningWindow(item, args.prefs, now)) {
        pushKept(item)
      } else {
        recordIfExpired(item)
      }
    }
  }

  for (const row of args.botRows) {
    const botGroupKey =
      row.kind === 'bot' && row.bot?.id ? `bot-home:${row.pairedHostId}::${row.bot.id}` : undefined
    const sideSummary = botGroupKey ? botsWithKeptSideChats.get(botGroupKey) : undefined
    if (
      row.kind === 'bot' &&
      !sideSummary &&
      isDispatchBoundBotHome(args.dispatchBound, row.bot?.id, row.bot?.chatSessionId, true)
    ) {
      continue
    }
    const resolved = resolveRunningHomeChat(
      !!sideSummary?.active,
      row,
      safeWorktreeInfo,
      teamMemberKeys,
      now,
      delegatedByTeam
    )
    const key = `bot:${row.key}`
    const aggregateOnly =
      sideSummary?.active &&
      row.kind === 'bot' &&
      row.dot === 'working' &&
      !args.prefs.pinnedAtByKey?.[key]
    if (!resolved && (!sideSummary || aggregateOnly)) {
      continue
    }
    const status: MobileRunningWindowStatus = resolved?.status ?? 'idle'
    const item: MobileRunningWindowItem = {
      key,
      kind: row.kind === 'group' ? 'team' : 'bot',
      status,
      workerCount: resolved?.workerCount,
      title: row.title,
      homePrompt: row.kind === 'bot' ? row.homePrompt : undefined,
      subtitle:
        resolved?.subtitle ||
        (sideSummary && sideSummary.active > 0
          ? `${sideSummary.active} 个子标签正在运行`
          : row.preview.trim() || '单独 Bot'),
      hostId: row.pairedHostId,
      deviceName: row.hostLabel,
      platform: platformOf(row.pairedHostId),
      lastActivityAt: resolved?.lastActivityAt ?? row.activityAt,
      unread: row.unread,
      parentGroupKey: botGroupKey,
      isPrimaryInGroup: row.kind === 'bot',
      botRow: row
    }
    if (shouldKeepMobileRunningWindow(item, args.prefs, now)) {
      pushKept(item)
    } else {
      recordIfExpired(item)
    }
  }

  rawItems.sort(compareMobileRunningItems)
  return {
    items: rawItems,
    expiredItems: sortMobileExpiredItems(expiredItems),
    recentItems: collectRecentRunningItems(
      rawItems,
      history.values(),
      args.hosts,
      platformOf,
      args.archivedThreads
    ),
    ...groupMobileRunningItemsBySection(rawItems, args.prefs.sectionOrder)
  }
}
