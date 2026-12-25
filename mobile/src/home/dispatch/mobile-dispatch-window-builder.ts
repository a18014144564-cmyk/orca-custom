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
  const existing = windowChoice.startsWith('win:')
    ? picked.worktree.windows.find((w) => `win:${w.id}` === windowChoice)
    : undefined
  if (existing) {
    return {
      id: createDispatchId('win'),
      kind: 'project',
      hostRuntimeId: picked.host.hostRuntimeId,
      hostId: picked.host.id,
      hostLabel: picked.host.label,
      repoName: picked.worktree.repoName,
      worktreeId: picked.worktree.id,
      worktreeName: picked.worktree.name,
      paneKey: existing.paneKey,
      agent: existing.agent,
      label: `${picked.host.label} · ${picked.worktree.repoName} · ${existing.title}`,
      status: existing.status
    }
  }
  const agent = windowChoice.startsWith('new:') ? windowChoice.slice(4) : 'antigravity'
  return {
    id: createDispatchId('win'),
    kind: 'project',
    hostRuntimeId: picked.host.hostRuntimeId,
    hostId: picked.host.id,
    hostLabel: picked.host.label,
    repoName: picked.worktree.repoName,
    worktreeId: picked.worktree.id,
    worktreeName: picked.worktree.name,
    agent,
    label: `${picked.host.label} · ${picked.worktree.repoName} · ${agent}`,
    status: 'idle'
  }
}
