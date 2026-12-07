import { agentStatusGroup, hostAgents } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeBotRow } from '../bots/home-bot-rows'
import { formatMobileRelativeTime } from './mobile-codex-projects'
import {
  collectTeamBotFilterContext,
  collectTeamDelegatedActivity,
  indexBotHomeRows,
  isDispatchedOrTeamWorkerRow,
  resolveBotRowForRunning
} from './mobile-running-filters'
import type { MobileRunningWindowsPrefs } from './mobile-running-prefs'
import {
  getMobileAutoExpiredAt,
  shouldKeepMobileRunningWindow,
  sortMobileExpiredItems,
  type MobileExpiredRunningWindowItem
} from './mobile-running-expired'
import {
  collectMobileBotHomeSideChats,
  compareMobileRunningItems,
  groupMobileRunningItemsBySection,
  type MobileRunningDevicePlatform,
  type MobileRunningWindowItem,
  type MobileRunningWindowsModel,
  type MobileRunningWindowStatus
} from './mobile-running-tree'

export * from './mobile-running-prefs'
export { formatMobileDisappearedAgo, type MobileExpiredRunningWindowItem } from './mobile-running-expired'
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

export type ActiveMobileRunningSummary = Readonly<{
  activeCount: number
  attentionCount: number
  topTitle: string
  topDevice: string
}>

export function summarizeActiveMobileRunningWindows(args: {
  hosts: readonly HostCatalogEntry[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botRows: readonly HomeBotRow[]
  botHomeWorktreeIds: ReadonlySet<string>
  now?: number
}): ActiveMobileRunningSummary {
  const now = args.now ?? Date.now()
  let activeCount = 0
  let attentionCount = 0
  let topRank = -1
  let topTitle = ''
  let topDevice = ''
  const consider = (status: 'attention' | 'working', title: string, device: string) => {
    activeCount += 1
    if (status === 'attention') { attentionCount += 1 }
    const rank = status === 'attention' ? 2 : 1
    if (rank > topRank) {
      topRank = rank
      topTitle = title
      topDevice = device
    }
  }
  const teamCtx = collectTeamBotFilterContext(args.botRows)
  const { botSessionIds, teamMemberKeys } = teamCtx
  const botRowByHome = indexBotHomeRows(args.botRows)
  const delegatedByTeam = collectTeamDelegatedActivity(args.botRows, args.worktreeInfo, teamCtx, now)
  const safeWorktreeInfo: Record<string, HostWorktreeInfo> = {}
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    if (info) { safeWorktreeInfo[host.id] = info }
  }
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    const seenSideChatKeys = new Set<string>()
    for (const { agentRow } of collectMobileBotHomeSideChats({
      hostId: host.id,
      connected: args.hostStates[host.id] === 'connected',
      info,
      botRowByHome,
      botSessionIds,
      now
    })) {
      seenSideChatKeys.add(agentRow.key)
      if (agentRow.stale) { continue }
      const group = agentStatusGroup(agentRow.dotState)
      if (group !== 'working' && group !== 'needs-you') { continue }
      consider(group === 'needs-you' ? 'attention' : 'working', agentRow.title, host.name)
    }
    const agentRows = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id
    ).roots
    for (const agentRow of agentRows) {
      if (agentRow.stale || seenSideChatKeys.has(agentRow.key)) { continue }
      if (isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds)) {
        continue
      }
      const group = agentStatusGroup(agentRow.dotState)
      if (group !== 'working' && group !== 'needs-you') { continue }
      consider(group === 'needs-you' ? 'attention' : 'working', agentRow.title, host.name)
    }
  }
  for (const row of args.botRows) {
    const resolved = resolveBotRowForRunning(row, args.worktreeInfo, teamMemberKeys, now, delegatedByTeam)
    if (resolved && (resolved.status === 'attention' || resolved.status === 'working')) {
      consider(resolved.status, row.title, row.hostLabel)
    }
  }
  return { activeCount, attentionCount, topTitle, topDevice }
}

export function countActiveMobileRunningWindows(args: {
  hosts: readonly HostCatalogEntry[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botRows: readonly HomeBotRow[]
  botHomeWorktreeIds: ReadonlySet<string>
  now?: number
}): number {
  return summarizeActiveMobileRunningWindows(args).activeCount
}

export function buildMobileRunningWindows(args: {
  hosts: readonly HostCatalogEntry[]
  winHostIds: ReadonlySet<string>
  macHostIds: ReadonlySet<string>
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botRows: readonly HomeBotRow[]
  botHomeWorktreeIds: ReadonlySet<string>
  prefs: MobileRunningWindowsPrefs
  now?: number
}): MobileRunningWindowsModel {
  const now = args.now ?? Date.now()
  const teamCtx = collectTeamBotFilterContext(args.botRows)
  const { botSessionIds, teamMemberKeys } = teamCtx
  const botRowByHome = indexBotHomeRows(args.botRows)
  const delegatedByTeam = collectTeamDelegatedActivity(args.botRows, args.worktreeInfo, teamCtx, now)
  const platformOf = (hostId: string): MobileRunningDevicePlatform =>
    args.winHostIds.has(hostId) ? 'win' : args.macHostIds.has(hostId) ? 'mac' : 'other'

  const safeWorktreeInfo: Record<string, HostWorktreeInfo> = {}
  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    if (info) { safeWorktreeInfo[host.id] = info }
  }

  const rawItems: MobileRunningWindowItem[] = []
  const expiredItems: MobileExpiredRunningWindowItem[] = []
  const botsWithKeptSideChats = new Map<string, { total: number; active: number }>()
  const recordIfExpired = (candidate: MobileRunningWindowItem) => {
    const disappearedAt = getMobileAutoExpiredAt(candidate, args.prefs, now)
    if (disappearedAt !== null) {
      expiredItems.push({ item: candidate, disappearedAt })
    }
  }

  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    const seenSideChatKeys = new Set<string>()
    for (const { ownerBot, agentRow } of collectMobileBotHomeSideChats({
      hostId: host.id,
      connected: args.hostStates[host.id] === 'connected',
      info,
      botRowByHome,
      botSessionIds,
      now
    })) {
      seenSideChatKeys.add(agentRow.key)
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
        title: agentRow.title,
        subtitle: `${ownerBot.title} · 子窗口`,
        hostId: host.id,
        deviceName: host.name,
        platform: platformOf(host.id),
        lastActivityAt: agentRow.timeAt,
        unread: agentRow.unread === true,
        parentGroupKey: botGroupKey,
        isPrimaryInGroup: false,
        agentRow
      }
      if (shouldKeepMobileRunningWindow(item, args.prefs, now)) {
        rawItems.push(item)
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
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id
    ).roots
    for (const agentRow of agentRows) {
      if (
        seenSideChatKeys.has(agentRow.key) ||
        isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds)
      ) {
        continue
      }
      const group = agentRow.stale ? 'done' : agentStatusGroup(agentRow.dotState)
      const status: MobileRunningWindowStatus =
        group === 'needs-you' ? 'attention' : group === 'working' ? 'working' : 'idle'
      const item: MobileRunningWindowItem = {
        key: `proj:${agentRow.key}`,
        kind: 'project',
        status,
        title: agentRow.title,
        subtitle: agentRow.entry.repo || agentRow.entry.workspaceName || '项目',
        hostId: host.id,
        deviceName: host.name,
        platform: platformOf(host.id),
        lastActivityAt: agentRow.timeAt,
        unread: agentRow.unread === true,
        parentGroupKey: `workspace:${host.id}::${agentRow.entry.worktreeId}`,
        isPrimaryInGroup: false,
        agentRow
      }
      if (shouldKeepMobileRunningWindow(item, args.prefs, now)) {
        rawItems.push(item)
      } else {
        recordIfExpired(item)
      }
    }
  }

  for (const row of args.botRows) {
    const botGroupKey =
      row.kind === 'bot' && row.bot?.id
        ? `bot-home:${row.pairedHostId}::${row.bot.id}`
        : undefined
    const sideSummary = botGroupKey ? botsWithKeptSideChats.get(botGroupKey) : undefined
    const resolved = resolveBotRowForRunning(row, args.worktreeInfo, teamMemberKeys, now, delegatedByTeam)
    if (!resolved && !sideSummary) { continue }
    const status: MobileRunningWindowStatus = resolved?.status ?? 'idle'
    const item: MobileRunningWindowItem = {
      key: `bot:${row.key}`,
      kind: row.kind === 'group' ? 'team' : 'bot',
      status,
      title: row.title,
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
    if (sideSummary || shouldKeepMobileRunningWindow(item, args.prefs, now)) {
      rawItems.push(item)
    } else {
      recordIfExpired(item)
    }
  }

  rawItems.sort(compareMobileRunningItems)
  return {
    items: rawItems,
    expiredItems: sortMobileExpiredItems(expiredItems),
    ...groupMobileRunningItemsBySection(rawItems)
  }
}

export function formatRunningWindowAge(item: Pick<MobileRunningWindowItem, 'status' | 'lastActivityAt'>, now: number = Date.now()): string {
  if (item.status === 'attention') { return '待确认' }
  if (item.status === 'working') { return '运行中' }
  const rel = formatMobileRelativeTime(item.lastActivityAt, now)
  return rel ? `空闲 ${rel}` : '空闲'
}
