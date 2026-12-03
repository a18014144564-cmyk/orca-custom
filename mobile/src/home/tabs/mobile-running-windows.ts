import { agentStatusGroup, hostAgents, type AgentListRow } from '../../agents/agent-list-rows'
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
  resolveBotRowForRunning,
  resolveBotSideChatRow
} from './mobile-running-filters'
import type { MobileRunningWindowsPrefs } from './mobile-running-prefs'

export * from './mobile-running-prefs'

export type MobileRunningDevicePlatform = 'win' | 'mac' | 'other'
export type MobileRunningWindowKind = 'project' | 'bot' | 'team'
export type MobileRunningWindowStatus = 'attention' | 'working' | 'idle'

export type MobileRunningWindowItem = Readonly<{
  key: string
  kind: MobileRunningWindowKind
  status: MobileRunningWindowStatus
  title: string
  subtitle: string
  hostId: string
  deviceName: string
  platform: MobileRunningDevicePlatform
  lastActivityAt: number
  unread: boolean
  agentRow?: AgentListRow
  botRow?: HomeBotRow
}>

export type MobileRunningSectionBucket = 'bot' | 'win' | 'mac' | 'other'

export type MobileRunningDeviceGroup = Readonly<{
  bucket: MobileRunningSectionBucket
  label: string
  items: readonly MobileRunningWindowItem[]
  activeCount: number
  distinctDeviceCount: number
}>

export type MobileRunningWindowsModel = Readonly<{
  items: readonly MobileRunningWindowItem[]
  groupedByDevice: readonly MobileRunningDeviceGroup[]
  activeCount: number
  idleCount: number
}>

const STATUS_RANK: Record<MobileRunningWindowStatus, number> = { attention: 2, working: 1, idle: 0 }

function compareItems(a: MobileRunningWindowItem, b: MobileRunningWindowItem): number {
  return (
    STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
    b.lastActivityAt - a.lastActivityAt ||
    a.title.localeCompare(b.title)
  )
}

function shouldKeepWindow(
  item: Pick<MobileRunningWindowItem, 'key' | 'status' | 'lastActivityAt'>,
  prefs: MobileRunningWindowsPrefs,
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
    const agentRows = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id
    ).roots
    for (const agentRow of agentRows) {
      if (agentRow.stale) { continue }
      const ownerBot = resolveBotSideChatRow(agentRow, host.id, botRowByHome, botSessionIds)
      if (!ownerBot && isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds)) {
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

  for (const host of args.hosts) {
    const info = args.worktreeInfo[host.id]
    const agentRows = hostAgents(
      { hosts: args.hosts, hostStates: args.hostStates, worktreeInfo: safeWorktreeInfo, now },
      host.id
    ).roots
    for (const agentRow of agentRows) {
      const ownerBot = resolveBotSideChatRow(agentRow, host.id, botRowByHome, botSessionIds)
      if (!ownerBot && isDispatchedOrTeamWorkerRow(agentRow, info, args.botHomeWorktreeIds, botSessionIds)) {
        continue
      }
      const group = agentRow.stale ? 'done' : agentStatusGroup(agentRow.dotState)
      const status: MobileRunningWindowStatus =
        group === 'needs-you' ? 'attention' : group === 'working' ? 'working' : 'idle'
      const item: MobileRunningWindowItem = {
        key: ownerBot ? `bot-chat:${agentRow.key}` : `proj:${agentRow.key}`,
        kind: ownerBot ? 'bot' : 'project',
        status,
        title: agentRow.title,
        subtitle: ownerBot
          ? `${ownerBot.title} · 子窗口`
          : agentRow.entry.repo || agentRow.entry.workspaceName || '项目',
        hostId: host.id,
        deviceName: host.name,
        platform: platformOf(host.id),
        lastActivityAt: agentRow.timeAt,
        unread: agentRow.unread === true,
        agentRow
      }
      if (shouldKeepWindow(item, args.prefs, now)) { rawItems.push(item) }
    }
  }

  for (const row of args.botRows) {
    const resolved = resolveBotRowForRunning(row, args.worktreeInfo, teamMemberKeys, now, delegatedByTeam)
    if (!resolved) { continue }
    const item: MobileRunningWindowItem = {
      key: `bot:${row.key}`,
      kind: row.kind === 'group' ? 'team' : 'bot',
      status: resolved.status,
      title: row.title,
      subtitle: resolved.subtitle,
      hostId: row.pairedHostId,
      deviceName: row.hostLabel,
      platform: platformOf(row.pairedHostId),
      lastActivityAt: resolved.lastActivityAt,
      unread: row.unread,
      botRow: row
    }
    if (shouldKeepWindow(item, args.prefs, now)) { rawItems.push(item) }
  }

  rawItems.sort(compareItems)

  let activeCount = 0
  let idleCount = 0
  const bucketOrder: readonly { bucket: MobileRunningSectionBucket; label: string }[] = [
    { bucket: 'bot', label: 'Bot' },
    { bucket: 'win', label: 'Win' },
    { bucket: 'mac', label: 'Mac' },
    { bucket: 'other', label: '其他' }
  ]
  const byBucket = new Map<
    MobileRunningSectionBucket,
    { items: MobileRunningWindowItem[]; activeCount: number; hostIds: Set<string> }
  >()
  for (const item of rawItems) {
    const isRunning = item.status === 'attention' || item.status === 'working'
    if (isRunning) { activeCount += 1 } else { idleCount += 1 }
    const bucketKey: MobileRunningSectionBucket =
      item.kind === 'bot' || item.kind === 'team' ? 'bot' : item.platform
    const existing = byBucket.get(bucketKey)
    if (existing) {
      existing.items.push(item)
      existing.hostIds.add(item.hostId)
      if (isRunning) { existing.activeCount += 1 }
    } else {
      byBucket.set(bucketKey, {
        items: [item],
        activeCount: isRunning ? 1 : 0,
        hostIds: new Set([item.hostId])
      })
    }
  }

  const groupedByDevice: MobileRunningDeviceGroup[] = []
  for (const { bucket, label } of bucketOrder) {
    const entry = byBucket.get(bucket)
    if (entry && entry.items.length > 0) {
      groupedByDevice.push({
        bucket,
        label,
        items: entry.items,
        activeCount: entry.activeCount,
        distinctDeviceCount: entry.hostIds.size
      })
    }
  }

  return { items: rawItems, groupedByDevice, activeCount, idleCount }
}

export function formatRunningWindowAge(item: Pick<MobileRunningWindowItem, 'status' | 'lastActivityAt'>, now: number = Date.now()): string {
  if (item.status === 'attention') { return '待确认' }
  if (item.status === 'working') { return '运行中' }
  const rel = formatMobileRelativeTime(item.lastActivityAt, now)
  return rel ? `空闲 ${rel}` : '空闲'
}
