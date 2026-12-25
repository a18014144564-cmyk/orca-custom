import {
  createDispatchId,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import type { MobilePickedTarget } from './MobileDispatchTargetSheet'

export function buildMobileWindowFromPicked(
  picked: MobilePickedTarget,
  windowChoice: string,
  botLabelFormat: (host: string, name: string) => string
): DispatchWindowRef {
  if (picked.kind === 'bot') {
    return {
      id: createDispatchId('win'),
      kind: 'bot',
      hostRuntimeId: picked.host.hostRuntimeId,
      hostId: picked.host.id,
      hostLabel: picked.host.label,
      worktreeId: picked.bot.folderWorkspaceId,
      botId: picked.bot.id,
      botName: picked.bot.name,
      botSessionId: picked.bot.chatSessionId,
      orcaSessionId: picked.bot.chatSessionId,
      agent: 'bot',
      label: botLabelFormat(picked.host.label, picked.bot.name),
      status: 'idle'
    }
  }
  if (windowChoice.startsWith('win:')) {
    const targetId = windowChoice.slice(4)
    for (const wt of picked.project.worktrees) {
      const existing = wt.windows.find((w) => w.id === targetId)
      if (existing) {
        return {
          id: createDispatchId('win'),
          kind: 'project',
          hostRuntimeId: picked.host.hostRuntimeId,
          hostId: picked.host.id,
          hostLabel: picked.host.label,
          repoName: wt.repoName,
          worktreeId: wt.id,
          worktreeName: wt.name,
          paneKey: existing.paneKey,
          agent: existing.agent,
          label: `${picked.host.label} · ${wt.repoName} · ${existing.title}`,
          status: existing.status
        }
      }
    }
  }
  if (windowChoice.startsWith('new:')) {
    const parts = windowChoice.slice(4).split('::')
    const agent = parts[0] || 'antigravity'
    const wtId = parts[1]
    const wt =
      (wtId ? picked.project.worktrees.find((item) => item.id === wtId) : undefined) ??
      picked.worktree
    return {
      id: createDispatchId('win'),
      kind: 'project',
      hostRuntimeId: picked.host.hostRuntimeId,
      hostId: picked.host.id,
      hostLabel: picked.host.label,
      repoName: wt.repoName,
      worktreeId: wt.id,
      worktreeName: wt.name,
      agent,
      label: `${picked.host.label} · ${wt.repoName} · ${agent}`,
      status: 'idle'
    }
  }
  const fallbackAgent = 'antigravity'
  return {
    id: createDispatchId('win'),
    kind: 'project',
    hostRuntimeId: picked.host.hostRuntimeId,
    hostId: picked.host.id,
    hostLabel: picked.host.label,
    repoName: picked.worktree.repoName,
    worktreeId: picked.worktree.id,
    worktreeName: picked.worktree.name,
    agent: fallbackAgent,
    label: `${picked.host.label} · ${picked.worktree.repoName} · ${fallbackAgent}`,
    status: 'idle'
  }
}
