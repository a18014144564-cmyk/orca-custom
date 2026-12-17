import { DEFAULT_REPO_BADGE_COLOR } from '../../../../src/shared/repository/appearance/repo-badge-color'
import type { RepoIcon } from '../../../../src/shared/repository/appearance/repo-icon'
import {
  repoMarkKey,
  resolveRepoMarkAppearances
} from '../../../../src/shared/repository/appearance/repo-mark-appearance'
import type { WorkspaceLineage } from '../../../../src/shared/worktree/lineage-types'
import { isBotOrWorkerWorktree, type AgentListRow } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { PlatformProjectGroup } from './mobile-four-zone'
import type { MobileCodexProjectRow, MobileCodexTone } from './mobile-codex-projects'

export const TONE_PRIORITY: Record<MobileCodexTone, number> = {
  attention: 3,
  working: 2,
  active: 1,
  idle: 0
}

export function mobileTaskPriority(tone: MobileCodexTone): number {
  return tone === 'attention' ? 3 : tone === 'working' ? 2 : 0
}

export function mobileProjectTaskPriority(project: MobileCodexProjectRow): number {
  let best = mobileTaskPriority(project.statusTone)
  for (const thread of project.threads) {
    const p = mobileTaskPriority(thread.statusTone)
    if (p > best) {
      best = p
    }
  }
  return best
}

export function higherTone(left: MobileCodexTone, right: MobileCodexTone): MobileCodexTone {
  return TONE_PRIORITY[left] >= TONE_PRIORITY[right] ? left : right
}

export function projectHasLiveActivity(project: MobileCodexProjectRow): boolean {
  return (
    project.statusTone !== 'idle' ||
    project.unread ||
    project.threads.some((t) => t.statusTone !== 'idle' || t.unread)
  )
}

export function isExcludedMobileBotOrWorkerRow(
  row: Worktree,
  botHomeWorktreeIds: ReadonlySet<string>,
  workspaceLineage?: Readonly<Record<string, WorkspaceLineage | undefined>>,
  allRows?: readonly Worktree[]
): boolean {
  return (
    row.isArchived === true ||
    isBotOrWorkerWorktree(row.worktreeId, {
      rows: allRows ?? [row],
      workspaceLineage,
      botHomeWorktreeIds,
      excludeBotHomeSelf: true
    })
  )
}

/** Fast O(N) project count for the inactive Win/Mac segment pill without building the full Codex model. */
export function countMobilePlatformProjects(
  hosts: readonly HostCatalogEntry[],
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>,
  botHomeWorktreeIds: ReadonlySet<string>
): number {
  const keys = new Set<string>()
  for (const host of hosts) {
    const info = worktreeInfo[host.id]
    const rows = info?.rows
    const hiddenRepoIds = info?.hiddenRepoIds?.length ? new Set(info.hiddenRepoIds) : null
    if (!rows) {
      continue
    }
    for (const row of rows) {
      if (
        (hiddenRepoIds && row.repoId && hiddenRepoIds.has(row.repoId)) ||
        isExcludedMobileBotOrWorkerRow(row, botHomeWorktreeIds, info?.workspaceLineage)
      ) {
        continue
      }
      keys.add(`${host.id}::${row.repoId || row.repo || row.worktreeId}`)
    }
  }
  return keys.size
}

export function formatMobileRelativeTime(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return ''
  }
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000))
  if (diffSec < 60) {
    return '刚刚'
  }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return `${diffMin}m`
  }
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) {
    return `${diffHour}h`
  }
  const diffDay = Math.floor(diffHour / 24)
  return diffDay < 30 ? `${diffDay}d` : `${Math.floor(diffDay / 30)}mo`
}

export function isExcludedMobileProjectAgent(
  row: AgentListRow,
  botHomes: ReadonlySet<string>
): boolean {
  const { worktreeId } = row.entry
  return (
    row.depth > 0 ||
    Boolean(row.entry.bot) ||
    botHomes.has(JSON.stringify([row.hostId, worktreeId])) ||
    botHomes.has(worktreeId)
  )
}

export function toMobileEpochMs(value: string | number | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

export function resolveMobileProjectMarks(
  groups: readonly PlatformProjectGroup[]
): Map<string, { icon: RepoIcon; color: string }> {
  const inputs = groups.map((group, index) => {
    const first = group.items[0]!.row
    return {
      id: `${group.host.id}::${first.repoId || group.repo}`,
      displayName: group.repo,
      badgeColor: DEFAULT_REPO_BADGE_COLOR,
      repoIcon: null,
      addedAt: first.createdAt ?? index
    }
  })
  const resolved = resolveRepoMarkAppearances(inputs)
  const byGroupKey = new Map<string, { icon: RepoIcon; color: string }>()
  groups.forEach((group, index) => {
    const mark = resolved.get(repoMarkKey(inputs[index]!)) ?? {
      icon: { type: 'letters' as const, text: group.repo.slice(0, 2).toUpperCase() || '?' },
      color: DEFAULT_REPO_BADGE_COLOR
    }
    byGroupKey.set(group.key, mark)
  })
  return byGroupKey
}
