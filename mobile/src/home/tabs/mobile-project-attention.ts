import { isBotOrWorkerWorktree, type AgentListRow } from '../../agents/agent-list-rows'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'

/** Returns only project agents that need the user (excluding solo bots and orchestration workers). */
export function selectProjectAttentionRows(args: {
  agentsNeedingYou: readonly AgentListRow[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botHomeWorktreeIds: ReadonlySet<string>
  hostIds?: ReadonlySet<string>
}): AgentListRow[] {
  const { agentsNeedingYou, worktreeInfo, botHomeWorktreeIds, hostIds } = args
  const result: AgentListRow[] = []
  for (const row of agentsNeedingYou) {
    if (hostIds && !hostIds.has(row.hostId)) {
      continue
    }
    const wtId = row.entry.worktreeId
    if (
      row.entry.bot ||
      botHomeWorktreeIds.has(JSON.stringify([row.hostId, wtId])) ||
      botHomeWorktreeIds.has(wtId)
    ) {
      continue
    }
    const info = worktreeInfo[row.hostId]
    if (
      isBotOrWorkerWorktree(wtId, {
        rows: info?.rows,
        workspaceLineage: info?.workspaceLineage,
        botHomeWorktreeIds,
        excludeBotHomeSelf: true
      })
    ) {
      continue
    }
    result.push(row)
  }
  return result
}

export function partitionProjectAttentionRows(args: {
  agentsNeedingYou: readonly AgentListRow[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  botHomeWorktreeIds: ReadonlySet<string>
  winHosts: readonly { id: string }[]
  macHosts: readonly { id: string }[]
}): { win: AgentListRow[]; mac: AgentListRow[] } {
  const all = selectProjectAttentionRows(args)
  const winIds = new Set(args.winHosts.map((h) => h.id))
  const macIds = new Set(args.macHosts.map((h) => h.id))
  return {
    win: all.filter((row) => winIds.has(row.hostId)),
    mac: all.filter((row) => macIds.has(row.hostId))
  }
}
