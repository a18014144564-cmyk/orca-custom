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
