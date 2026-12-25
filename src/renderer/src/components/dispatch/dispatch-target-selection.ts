import { translate } from '@/i18n/i18n'
import { aggregateProjectWindows } from '../../../../shared/dispatch/dispatch-gemini-hub'
import {
  createDispatchId,
  DISPATCH_AGENTS,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from './dispatch-model'
import type {
  DispatchTargetBot,
  DispatchTargetHost,
  DispatchTargetProject,
  DispatchTargetWindow,
  DispatchTargetWorktree
} from './use-dispatch-targets'

export { DISPATCH_AGENTS }
export type TargetKind = 'project' | 'bot'
export type WindowMode = 'new' | 'existing'
export type GeminiBindMode = 'notebook' | 'current' | 'blank'

export function dispatchStatusMeta(status: DispatchWindowStatus): {
  label: string
  className: string
} {
  switch (status) {
    case 'working': {
      return {
        label: translate('dispatch.status.working', 'Working'),
        className: 'bg-agent-working/15 text-agent-working-text'
      }
    }
    case 'waiting': {
      return {
        label: translate('dispatch.status.waiting', 'Waiting for you'),
        className: 'bg-agent-question/15 text-agent-question-text'
      }
    }
    case 'done': {
      return {
        label: translate('dispatch.status.done', 'Done'),
        className: 'bg-status-success/15 text-status-success'
      }
    }
    case 'idle': {
      return {
        label: translate('dispatch.status.idle', 'Idle'),
        className: 'bg-muted text-muted-foreground'
      }
    }
  }
}

export type ResolvedTargetSelection = {
  host: DispatchTargetHost | undefined
  project: DispatchTargetProject | undefined
  worktree: DispatchTargetWorktree | undefined
  win: DispatchTargetWindow | undefined
  bot: DispatchTargetBot | undefined
}

export function resolveDispatchSelection(
  hosts: DispatchTargetHost[],
  hostId: string,
  kind: TargetKind,
  targetId: string,
  worktreeId: string,
  windowId: string
): ResolvedTargetSelection {
  const host = hosts.find((h) => h.id === hostId) ?? hosts[0]
  const project =
    kind === 'project'
      ? (host?.projects.find((p) => p.id === targetId) ?? host?.projects[0])
      : undefined
  let worktree = project?.worktrees.find((w) => w.id === worktreeId) ?? project?.worktrees[0]
  let win: DispatchTargetWindow | undefined
  if (project && windowId) {
    const agg = aggregateProjectWindows(project.worktrees).find(
      (item) => item.window.id === windowId || item.window.paneKey === windowId
    )
    if (agg) {
      win = agg.window
      worktree = project.worktrees.find((w) => w.id === agg.worktreeId) ?? worktree
    }
  }
  win ??= worktree?.windows[0]
  const bot =
    kind === 'bot' ? (host?.bots.find((b) => b.id === targetId) ?? host?.bots[0]) : undefined
  return { host, project, worktree, win, bot }
}

export function buildWindowRefFromSelection(args: {
  sel: ResolvedTargetSelection
  kind: TargetKind
  winMode: WindowMode
  agent: string
  newLabelSuffix: string
}): DispatchWindowRef | null {
  const { sel, kind, winMode, agent, newLabelSuffix } = args
  if (!sel.host) {
    return null
  }
  if (kind === 'bot' && sel.bot) {
    return {
      id: createDispatchId('win'),
      kind: 'bot',
      hostRuntimeId: sel.host.hostRuntimeId,
      hostId: sel.host.id,
      hostLabel: sel.host.label,
      worktreeId: sel.bot.folderWorkspaceId,
      botId: sel.bot.id,
      botName: sel.bot.name,
      botSessionId: sel.bot.chatSessionId ?? undefined,
      orcaSessionId: sel.bot.chatSessionId ?? undefined,
      agent: 'bot',
      label: translate('dispatch.botWindowLabel', '{{host}} · Bot {{name}}', {
        host: sel.host.label,
        name: sel.bot.name
      }),
      status: 'idle'
    }
  }
  if (kind === 'project' && sel.project && sel.worktree) {
    return winMode === 'existing' && sel.win
      ? {
          id: createDispatchId('win'),
          kind: 'project',
          hostRuntimeId: sel.host.hostRuntimeId,
          hostId: sel.host.id,
          hostLabel: sel.host.label,
          repoId: sel.project.id,
          repoName: sel.project.name,
          worktreeId: sel.worktree.id,
          worktreeName: sel.worktree.name,
          tabId: sel.win.tabId,
          paneKey: sel.win.paneKey,
          terminalHandle: sel.win.terminalHandle,
          orcaSessionId: sel.win.orcaSessionId,
          agent: sel.win.agent,
          label: `${sel.host.label} · ${sel.project.name} · ${sel.win.title}`,
          status: sel.win.status
        }
      : {
          id: createDispatchId('win'),
          kind: 'project',
          hostRuntimeId: sel.host.hostRuntimeId,
          hostId: sel.host.id,
          hostLabel: sel.host.label,
          repoId: sel.project.id,
          repoName: sel.project.name,
          worktreeId: sel.worktree.id,
          worktreeName: sel.worktree.name,
          agent,
          label: `${sel.host.label} · ${sel.project.name} · ${newLabelSuffix}(${agent})`,
          status: 'idle'
        }
  }
  return null
}
