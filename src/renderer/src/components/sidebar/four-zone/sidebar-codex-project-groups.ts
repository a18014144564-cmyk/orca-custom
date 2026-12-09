import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  EMPTY_PROJECT_GROUPS_STATE,
  assignProjectToGroupInState,
  createGroupInState,
  deleteGroupInState,
  moveGroupInState,
  renameGroupInState,
  unassignProjectFromGroupInState,
  type CodexHostProjectGroupConfig,
  type CodexProjectDragPayload,
  type CodexProjectGroup,
  type CodexProjectGroupsState
} from './sidebar-codex-project-group-model'

export * from './sidebar-codex-project-group-model'

const STORAGE_KEY = 'orca.custom.codexProjectGroups.v1'
const listeners = new Set<() => void>()
let activeProjectDrag: CodexProjectDragPayload | null = null

export function encodeCodexProjectDragPayload(payload: CodexProjectDragPayload): string {
  return JSON.stringify({ projectKey: payload.projectKey, hostId: payload.hostId })
}

export function decodeCodexProjectDragPayload(raw: string): CodexProjectDragPayload | null {
  if (!raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const candidate = parsed as { projectKey?: unknown; hostId?: unknown }
    if (
      typeof candidate.projectKey === 'string' &&
      candidate.projectKey.length > 0 &&
      typeof candidate.hostId === 'string' &&
      candidate.hostId.length > 0
    ) {
      return { projectKey: candidate.projectKey, hostId: candidate.hostId as ExecutionHostId }
    }
    return null
  } catch {
    return null
  }
}

export function setActiveCodexProjectDrag(payload: CodexProjectDragPayload | null): void {
  activeProjectDrag = payload
}

export function getActiveCodexProjectDrag(): CodexProjectDragPayload | null {
  return activeProjectDrag
}

function sanitizeHostConfig(value: unknown): CodexHostProjectGroupConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const raw = value as { groups?: unknown; projectGroupMap?: unknown }
  const groups: CodexProjectGroup[] = []
  const validGroupIds = new Set<string>()
  if (Array.isArray(raw.groups)) {
    for (const entry of raw.groups) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const id = (entry as { id?: unknown }).id
      const name = (entry as { name?: unknown }).name
      if (
        typeof id === 'string' &&
        id.length > 0 &&
        typeof name === 'string' &&
        name.trim().length > 0 &&
        !validGroupIds.has(id)
      ) {
        validGroupIds.add(id)
        groups.push({ id, name: name.trim() })
      }
    }
  }
  const projectGroupMap: Record<string, string> = {}
  if (
    raw.projectGroupMap &&
    typeof raw.projectGroupMap === 'object' &&
    !Array.isArray(raw.projectGroupMap)
  ) {
    for (const [projectKey, groupId] of Object.entries(
      raw.projectGroupMap as Record<string, unknown>
    )) {
      if (projectKey.length > 0 && typeof groupId === 'string' && validGroupIds.has(groupId)) {
        projectGroupMap[projectKey] = groupId
      }
    }
  }
  return groups.length === 0 ? null : { groups, projectGroupMap }
}

function readStoredState(): CodexProjectGroupsState {
  if (typeof window === 'undefined') {
    return EMPTY_PROJECT_GROUPS_STATE
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return EMPTY_PROJECT_GROUPS_STATE
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_PROJECT_GROUPS_STATE
    }
    const rawByHost = (parsed as { byHost?: unknown }).byHost
    if (!rawByHost || typeof rawByHost !== 'object' || Array.isArray(rawByHost)) {
      return EMPTY_PROJECT_GROUPS_STATE
    }
    const byHost: Record<string, CodexHostProjectGroupConfig> = {}
    for (const [hostId, hostValue] of Object.entries(rawByHost as Record<string, unknown>)) {
      if (hostId.length === 0) {
        continue
      }
      const clean = sanitizeHostConfig(hostValue)
      if (clean) {
        byHost[hostId] = clean
      }
    }
    return { byHost }
  } catch {
    return EMPTY_PROJECT_GROUPS_STATE
  }
}

let currentState: CodexProjectGroupsState = readStoredState()

function commitState(next: CodexProjectGroupsState): void {
  currentState = next
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function createCodexProjectGroup(
  hostId: ExecutionHostId,
  name: string,
  initialProjectKey?: string | null
): CodexProjectGroup | null {
  const result = createGroupInState(currentState, hostId, name, { initialProjectKey })
  if (result.group) {
    commitState(result.state)
  }
  return result.group
}

export function renameCodexProjectGroup(
  hostId: ExecutionHostId,
  groupId: string,
  nextName: string
): void {
  const next = renameGroupInState(currentState, hostId, groupId, nextName)
  if (next !== currentState) {
    commitState(next)
  }
}

export function deleteCodexProjectGroup(hostId: ExecutionHostId, groupId: string): void {
  const next = deleteGroupInState(currentState, hostId, groupId)
  if (next !== currentState) {
    commitState(next)
  }
}

export function moveCodexProjectGroup(
  hostId: ExecutionHostId,
  groupId: string,
  offset: -1 | 1
): void {
  const next = moveGroupInState(currentState, hostId, groupId, offset)
  if (next !== currentState) {
    commitState(next)
  }
}

export function assignCodexProjectToGroup(
  hostId: ExecutionHostId,
  projectKey: string,
  groupId: string
): void {
  const next = assignProjectToGroupInState(currentState, hostId, projectKey, groupId)
  if (next !== currentState) {
    commitState(next)
  }
}

export function unassignCodexProjectFromGroup(
  hostId: ExecutionHostId,
  projectKey: string
): void {
  const next = unassignProjectFromGroupInState(currentState, hostId, projectKey)
  if (next !== currentState) {
    commitState(next)
  }
}

export function useCodexProjectGroups(): CodexProjectGroupsState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => currentState,
    () => currentState
  )
}
