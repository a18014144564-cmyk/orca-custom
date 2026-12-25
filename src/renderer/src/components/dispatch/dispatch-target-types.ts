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

export function applyLiveStatusesToTasks(args: {
  tasks: DispatchTask[]
  activeTaskId: string | null
  localRuntimeId: string | null
  peers: readonly DispatchPeerIdentity[]
  agentStatusByPaneKey: ReadonlyMap<string, StatusLike>
}): DispatchTask[] | null {
  if (args.tasks.length === 0) {
    return null
  }
  let changed = false
  const nextTasks = args.tasks.map((task) => {
    let taskChanged = false
    let becameAttention = false
    const nextWindows = task.windows.map((win) => {
      if (!win.paneKey) {
        return win
      }
      const resolved = resolveDesktopDispatchHost(
        win.hostRuntimeId,
        args.localRuntimeId,
        args.peers,
        win.hostLabel
      )
      if (resolved.kind === 'unresolved') {
        return win
      }
      const entry = args.agentStatusByPaneKey.get(win.paneKey)
      if (!entry) {
        return win
      }
      const nextStatus = mapTargetAgentStatus(entry.state)
      if (nextStatus === win.status) {
        return win
      }
      taskChanged = true
      if (nextStatus === 'waiting' || nextStatus === 'done') {
        becameAttention = true
      }
      return { ...win, status: nextStatus }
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
