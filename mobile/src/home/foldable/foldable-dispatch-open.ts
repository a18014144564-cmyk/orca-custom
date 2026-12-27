import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { botHomeWorktreeId } from '../../bots/core/host-bots-read'
import { collectBotHomeWorktreeIds } from '../tabs/mobile-four-zone'
import { isExcludedMobileBotOrWorkerRow } from '../tabs/mobile-codex-projects'
import type { FoldableStageTarget } from './foldable-stage-types'
import type { DispatchWindowRef } from '../../../../src/shared/dispatch/dispatch-model'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers } from '../dispatch/mobile-dispatch-actions'

export function openMobileDispatchWindowInStage(args: {
  win: DispatchWindowRef
  data: MobileHomeData
  onOpenBot: (row: HomeBotRow, paneKey?: string) => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree, paneKey?: string) => void
}): void {
  const { win, data, onOpenBot, onOpenWorktree } = args
  const resolved = resolveMobileDispatchHost(
    win.hostRuntimeId,
    readMobileDispatchPeers(data),
    win.hostLabel
  )
  if (resolved.kind === 'unresolved') {
    return
  }
  if (win.kind === 'bot' && win.botId) {
    const botRow = data.bots.rows.find(
      (r) => r.kind === 'bot' && r.bot.id === win.botId && r.pairedHostId === resolved.hostId
    )
    if (botRow) {
      const sid = win.botSessionId || win.orcaSessionId
      onOpenBot(botRow, win.paneKey || (sid ? chatPaneKey(sid) : undefined))
      return
    }
  }
  if (win.worktreeId) {
    const host = data.sortedHostCatalog.find((h) => h.id === resolved.hostId)
    const wtRow = data.worktreeInfo[resolved.hostId]?.rows?.find(
      (row) => row.worktreeId === win.worktreeId
    )
    if (host && wtRow) {
      onOpenWorktree(host, wtRow, win.paneKey)
    }
  }
}

export function buildFoldableSecondaryCandidates(
  data: MobileHomeData
): readonly FoldableStageTarget[] {
  const list: FoldableStageTarget[] = []
  const botHomeIds = collectBotHomeWorktreeIds(data.bots.rows)
  for (const host of data.connectedHosts) {
    const info = data.worktreeInfo[host.id]
    for (const row of info?.rows ?? []) {
      if (isExcludedMobileBotOrWorkerRow(row, botHomeIds, info?.workspaceLineage)) {
        continue
      }
      list.push({
        kind: 'session',
        source: 'project',
        hostId: host.id,
        worktreeId: row.worktreeId,
        name: row.displayName?.trim() || row.repo
      })
    }
  }
  for (const row of data.bots.rows) {
    if (row.offline) {
      continue
    }
    if (row.kind === 'group') {
      list.push({
        kind: 'group',
        hostId: row.pairedHostId,
        groupId: row.group.id,
        worktreeId: botHomeWorktreeId(row.group),
        name: row.group.name
      })
    } else if (row.kind === 'bot') {
      list.push({
        kind: 'session',
        source: 'bot',
        hostId: row.pairedHostId,
        worktreeId: botHomeWorktreeId(row.bot),
        name: row.bot.name,
        ...(row.executionHost !== LOCAL_EXECUTION_HOST_ID
          ? { executionHost: row.executionHost }
          : {})
      })
    }
  }
  return list
}
