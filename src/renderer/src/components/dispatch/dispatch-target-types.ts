import {
  CHAT_PANE_ADDRESS_PREFIX,
  chatPaneKey
} from '../../../../shared/agent-session/view/chat-pane-address'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { ExecutionHostHealth } from '../../../../shared/execution-host/execution-host-health'
import type { HostPlatformBucket } from '@/components/sidebar/four-zone/sidebar-four-zone-model'
import { isExcludedProjectSession } from '@/components/sidebar/four-zone/sidebar-codex-bot-filter'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import type { DispatchTask, DispatchWindowStatus } from './dispatch-model'
import {
  resolveDesktopDispatchHost,
  type DispatchPeerIdentity
} from '../../../../shared/dispatch/dispatch-host-route'
import { upgradeDispatchWindowLabel } from '../../../../shared/dispatch/dispatch-session-binding'

export function collectBotOwnedWorktreeIdentities(
  bots: readonly { folderWorkspaceId?: string; hostId?: string | null }[],
  botGroups: readonly { folderWorkspaceId?: string; hostId?: string | null }[]
): Set<string> {
  const ids = new Set<string>()
  for (const item of [...bots, ...botGroups]) {
    if (item.folderWorkspaceId) {
      const hostId = normalizeExecutionHostId(item.hostId) ?? LOCAL_EXECUTION_HOST_ID
      ids.add(getWorktreeHostIdentity({ id: item.folderWorkspaceId, hostId }))
    }
  }
  return ids
}

export type DispatchTargetWindow = {
  id: string
  tabId: string
  paneKey: string
  terminalHandle?: string
  orcaSessionId?: string
  title: string
  agent: string
  status: DispatchWindowStatus
}

export type DispatchTargetWorktree = {
  id: string
  name: string
  branch: string | null
  repoId: string
  repoName: string
  hostId: ExecutionHostId
  windows: DispatchTargetWindow[]
}

export type DispatchTargetProject = {
  id: string
  projectKey: string
  name: string
  hostId: ExecutionHostId
  worktrees: DispatchTargetWorktree[]
}

export type DispatchTargetBot = {
  id: string
  name: string
  hostId: ExecutionHostId
  folderWorkspaceId: string
  chatSessionId: string | null
}

export type DispatchTargetHost = {
  id: ExecutionHostId
  hostRuntimeId: string
  label: string
  kind: 'local' | 'ssh' | 'runtime'
  platform: HostPlatformBucket
  health: ExecutionHostHealth
  projects: DispatchTargetProject[]
  bots: DispatchTargetBot[]
}

export function isDispatchHostOnline(host: Pick<DispatchTargetHost, 'kind' | 'health'>): boolean {
  return host.kind === 'local' || host.health === 'local' || host.health === 'available'
}

export function mapTargetAgentStatus(raw: string | undefined): DispatchWindowStatus {
  if (raw === 'working') {
    return 'working'
  }
  if (raw === 'waiting' || raw === 'blocked' || raw === 'permission') {
    return 'waiting'
  }
  if (raw === 'done') {
    return 'done'
  }
  return 'idle'
}

function extractOrcaSessionId(
  tabId: string | undefined,
  entry: { orcaSessionId?: string | null } | undefined
): string | undefined {
  if (entry?.orcaSessionId) {
    return entry.orcaSessionId
  }
  if (tabId && tabId.startsWith(CHAT_PANE_ADDRESS_PREFIX)) {
    return tabId.slice(CHAT_PANE_ADDRESS_PREFIX.length) || undefined
  }
  return undefined
}

type UnifiedTabLike = { id: string; contentType: string; entityId: string; label?: string }
type StatusLike = {
  terminalTitle?: string
  conversationName?: string
  agentType?: string
  terminalHandle?: string
  orcaSessionId?: string | null
  state?: string
}

/** Merges open unified tabs and unhydrated/remote AgentPaneThreads, deduping by paneKey. */
export function collectDispatchTargetTabs(
  tabs: readonly UnifiedTabLike[] | undefined,
  agentStatusByPaneKey: ReadonlyMap<string, StatusLike>,
  threads?: readonly AgentPaneThread[],
  excludedBotSessionIds?: ReadonlySet<string>,
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): DispatchTargetWindow[] {
  const byPaneKey = new Map<string, DispatchTargetWindow>()

  for (const tab of tabs ?? []) {
    if (tab.contentType !== 'terminal' && tab.contentType !== 'agent-session') {
      continue
    }
    const pKey = tab.contentType === 'agent-session' ? chatPaneKey(tab.entityId) : `${tab.id}:0`
    const statusEntry = agentStatusByPaneKey.get(pKey)
    const orcaSessionId =
      extractOrcaSessionId(tab.id, statusEntry) ??
      (tab.contentType === 'agent-session' ? tab.entityId : undefined)
    if (orcaSessionId && isExcludedProjectSession(orcaSessionId, excludedBotSessionIds, hostId)) {
      continue
    }
    byPaneKey.set(pKey, {
      id: tab.id,
      tabId: tab.id,
      paneKey: pKey,
      orcaSessionId,
      title:
        statusEntry?.conversationName ||
        statusEntry?.terminalTitle ||
        tab.label ||
        (tab.contentType === 'agent-session' ? 'Agent' : 'Terminal'),
      agent: statusEntry?.agentType ?? (tab.contentType === 'agent-session' ? 'agent' : 'terminal'),
      terminalHandle: statusEntry?.terminalHandle,
      status: mapTargetAgentStatus(statusEntry?.state)
    })
  }

  for (const thread of threads ?? []) {
    const entry = thread.paneEntry ?? thread.currentAgentEntry ?? undefined
    const orcaSessionId = extractOrcaSessionId(thread.tab.id, entry ?? undefined)
    if (orcaSessionId && isExcludedProjectSession(orcaSessionId, excludedBotSessionIds, hostId)) {
      continue
    }
    const existing = byPaneKey.get(thread.paneKey)
    const title =
      thread.paneTitle || entry?.terminalTitle || thread.tab.title || existing?.title || 'Agent'
    const status = mapTargetAgentStatus(entry?.state ?? thread.currentAgentState ?? undefined)
    byPaneKey.set(thread.paneKey, {
      id: existing?.id ?? thread.tab.id,
      tabId: thread.tab.id,
      paneKey: thread.paneKey,
      orcaSessionId: orcaSessionId ?? existing?.orcaSessionId,
      terminalHandle: entry?.terminalHandle ?? existing?.terminalHandle,
      title,
      agent: entry?.agentType ?? thread.agentType ?? existing?.agent ?? 'agent',
      status: status !== 'idle' ? status : (existing?.status ?? 'idle')
    })
  }

  return Array.from(byPaneKey.values())
}

export function collectLiveWindowsByHost(
  hosts: readonly DispatchTargetHost[],
  runtimeEnvironments: readonly {
    id: string
    name: string
    installationId?: string | null
    runtimeId?: string | null
  }[],
  runtimeStatusByEnvironmentId: ReadonlyMap<string, { status?: unknown }>,
  allThreads?: readonly AgentPaneThread[]
) {
  const panesByHost = new Map<string, Set<string>>([[LOCAL_EXECUTION_HOST_ID, new Set()]])
  const sessionsByHost = new Map<string, Set<string>>([[LOCAL_EXECUTION_HOST_ID, new Set()]])
  const titlesByPaneKey = new Map<string, string>()
  const titlesBySessionId = new Map<string, string>()
  const peers: DispatchPeerIdentity[] = runtimeEnvironments.map((env) => {
    if (runtimeStatusByEnvironmentId.get(env.id)?.status) {
      panesByHost.set(`runtime:${env.id}`, new Set())
      sessionsByHost.set(`runtime:${env.id}`, new Set())
    }
    return {
      id: env.id,
      name: env.name,
      installationId: env.installationId ?? null,
      runtimeId: env.runtimeId ?? null
    }
  })
  for (const host of hosts) {
    const panes = panesByHost.get(host.id)
    const sessions = sessionsByHost.get(host.id)
    for (const proj of host.projects) {
      for (const wt of proj.worktrees) {
        for (const win of wt.windows) {
          if (win.paneKey) {
            panes?.add(win.paneKey)
            void (win.title && titlesByPaneKey.set(win.paneKey, win.title))
          }
          if (win.orcaSessionId) {
            sessions?.add(win.orcaSessionId)
            void (win.title && titlesBySessionId.set(win.orcaSessionId, win.title))
          }
        }
      }
    }
  }
  for (const thread of allThreads ?? []) {
    const title = thread.paneTitle?.trim() || thread.tab.title?.trim()
    if (!title) {
      continue
    }
    titlesByPaneKey.set(thread.paneKey, title)
    const sid =
      extractOrcaSessionId(thread.tab.id, thread.paneEntry ?? undefined) ??
      extractOrcaSessionId(thread.tab.id, thread.currentAgentEntry ?? undefined)
    if (sid) {
      titlesBySessionId.set(sid, title)
    }
  }
  return { panesByHost, sessionsByHost, titlesByPaneKey, titlesBySessionId, peers }
}

export function applyLiveStatusesToTasks(args: {
  tasks: DispatchTask[]
  activeTaskId: string | null
  localRuntimeId: string | null
  agentStatusByPaneKey: ReadonlyMap<string, StatusLike>
  live: ReturnType<typeof collectLiveWindowsByHost>
}): DispatchTask[] | null {
  if (args.tasks.length === 0) {
    return null
  }
  const { peers, panesByHost, sessionsByHost, titlesByPaneKey, titlesBySessionId } = args.live
  let changed = false
  const nextTasks = args.tasks.map((task) => {
    let taskChanged = false
    let becameAttention = false
    const nextWindows = task.windows.map((win) => {
      if (!win.paneKey && !win.orcaSessionId) {
        return win
      }
      const resolved = resolveDesktopDispatchHost(
        win.hostRuntimeId,
        args.localRuntimeId,
        peers,
        win.hostLabel
      )
      if (resolved.kind === 'unresolved') {
        return win
      }
      const entry = win.paneKey ? args.agentStatusByPaneKey.get(win.paneKey) : undefined
      const hostId = resolved.kind === 'local' ? LOCAL_EXECUTION_HOST_ID : resolved.hostId
      const hostPanes = panesByHost.get(hostId)
      const isLive =
        Boolean(entry) ||
        Boolean(win.paneKey && hostPanes?.has(win.paneKey)) ||
        Boolean(win.orcaSessionId && sessionsByHost.get(hostId)?.has(win.orcaSessionId))
      const nextClosed = win.kind === 'project' && Boolean(hostPanes) && !isLive ? true : undefined
      const nextStatus = entry
        ? mapTargetAgentStatus(entry.state)
        : nextClosed
          ? 'idle'
          : win.status
      const liveTitle =
        (win.paneKey ? titlesByPaneKey.get(win.paneKey) : undefined) ??
        (win.orcaSessionId ? titlesBySessionId.get(win.orcaSessionId) : undefined)
      const nextLabel = upgradeDispatchWindowLabel(win, liveTitle)
      if (
        nextStatus === win.status &&
        Boolean(nextClosed) === Boolean(win.closed) &&
        nextLabel === win.label
      ) {
        return win
      }
      taskChanged = true
      if (!nextClosed && (nextStatus === 'waiting' || nextStatus === 'done')) {
        becameAttention = true
      }
      return { ...win, status: nextStatus, closed: nextClosed, label: nextLabel }
    })
    if (!taskChanged) {
      return task
    }
    changed = true
    return {
      ...task,
      windows: nextWindows,
      unread: task.unread || (becameAttention && task.id !== args.activeTaskId)
    }
  })
  return changed ? nextTasks : null
}
