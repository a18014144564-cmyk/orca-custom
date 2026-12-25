import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { DispatchWindowStatus } from './dispatch-model'

export type DispatchTargetWindow = {
  id: string
  tabId: string
  paneKey: string
  terminalHandle?: string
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
  health: string
  projects: DispatchTargetProject[]
  bots: DispatchTargetBot[]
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

type UnifiedTabLike = { id: string; contentType: string; entityId: string; label?: string }

export function collectDispatchTargetTabs(
  tabs: readonly UnifiedTabLike[] | undefined,
  agentStatusByPaneKey: ReadonlyMap<
    string,
    { terminalTitle?: string; agentType?: string; terminalHandle?: string; state?: string }
  >
): DispatchTargetWindow[] {
  const windows: DispatchTargetWindow[] = []
  for (const tab of tabs ?? []) {
    if (tab.contentType !== 'terminal' && tab.contentType !== 'agent-session') {
      continue
    }
    const pKey = tab.contentType === 'agent-session' ? chatPaneKey(tab.entityId) : `${tab.id}:0`
    const statusEntry = agentStatusByPaneKey.get(pKey)
    windows.push({
      id: tab.id,
      tabId: tab.id,
      paneKey: pKey,
      title:
        statusEntry?.terminalTitle ||
        tab.label ||
        (tab.contentType === 'agent-session' ? 'Agent' : 'Terminal'),
      agent: statusEntry?.agentType ?? (tab.contentType === 'agent-session' ? 'agent' : 'terminal'),
      terminalHandle: statusEntry?.terminalHandle,
      status: mapTargetAgentStatus(statusEntry?.state)
    })
  }
  return windows
}
