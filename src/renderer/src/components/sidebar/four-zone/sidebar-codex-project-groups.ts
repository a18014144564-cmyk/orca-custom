import { useSyncExternalStore } from 'react'
import { importRemoteCodexProjectGroups } from '../../../../../shared/sidebar/remote-codex-project-groups'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  EMPTY_PROJECT_GROUPS_STATE,
  areCodexProjectGroupsStatesEqual,
  hasCodexProjectGroups,
  sanitizeCodexProjectGroupsState,
  type CodexProjectGroup,
  type CodexProjectGroupsApi,
  type CodexProjectGroupsState
} from '../../../../../shared/sidebar/codex-project-groups'
import {
  assignProjectToGroupInState,
  clearHostGroupsInState,
  createGroupInState,
  deleteGroupInState,
  moveGroupInState,
  renameGroupInState,
  unassignProjectFromGroupInState,
  type CodexProjectDragPayload
} from './sidebar-codex-project-group-model'

export * from './sidebar-codex-project-group-model'

const STORAGE_KEY = 'orca.custom.codexProjectGroups.v1'
const listeners = new Set<() => void>()
let activeProjectDrag: CodexProjectDragPayload | null = null
let localRevision = 0
let syncedBridge: CodexProjectGroupsApi | null = null
let disposeBridgeSync: (() => void) | null = null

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

function getDesktopProjectGroupsBridge(): CodexProjectGroupsApi | null {
  if (typeof window === 'undefined') {
    return null
  }
  return window.api?.codexProjectGroups ?? null
}

function readLocalStorageState(): CodexProjectGroupsState {
  if (typeof window === 'undefined') {
    return EMPTY_PROJECT_GROUPS_STATE
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return EMPTY_PROJECT_GROUPS_STATE
    }
    return sanitizeCodexProjectGroupsState(JSON.parse(raw))
  } catch {
    return EMPTY_PROJECT_GROUPS_STATE
  }
}

function writeLocalStorageMirror(state: CodexProjectGroupsState): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors.
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener()
  }
}

let currentState: CodexProjectGroupsState = readLocalStorageState()

function applyExternalState(raw: unknown): void {
  const clean = sanitizeCodexProjectGroupsState(raw)
  if (areCodexProjectGroupsStatesEqual(currentState, clean)) {
    return
  }
  currentState = clean
  writeLocalStorageMirror(clean)
  notifyListeners()
}

function commitState(next: CodexProjectGroupsState): void {
  localRevision += 1
  currentState = next
  writeLocalStorageMirror(next)
  notifyListeners()
  const bridge = getDesktopProjectGroupsBridge() ?? syncedBridge
  if (bridge) {
    void bridge.write(next).catch(() => {
      // Keep local mirror updated even if desktop IPC write fails.
    })
  }
}

export function hydrateCodexProjectGroupsFromDesktop(
  bridge: CodexProjectGroupsApi | null = getDesktopProjectGroupsBridge()
): Promise<void> {
  if (!bridge) {
    return Promise.resolve()
  }
  ensureDesktopSyncAttached(bridge)
  const startRevision = localRevision
  return bridge
    .read()
    .then((snapshot) => {
      if (localRevision !== startRevision) {
        return
      }
      if (snapshot.exists) {
        applyExternalState(snapshot.state)
        return
      }
      if (hasCodexProjectGroups(currentState)) {
        void bridge.write(currentState).catch(() => {})
      }
    })
    .catch(() => {
      // Fall back to localStorage mirror if IPC read fails.
    })
}

function ensureDesktopSyncAttached(bridge: CodexProjectGroupsApi): void {
  if (syncedBridge === bridge) {
    return
  }
  disposeBridgeSync?.()
  syncedBridge = bridge
  const unsubscribeIpc = bridge.onChanged((nextState) => {
    applyExternalState(nextState)
  })
  const triggerReload = (): void => {
    void bridge
      .checkReload()
      .then((nextState) => {
        if (nextState) {
          applyExternalState(nextState)
        }
      })
      .catch(() => {})
  }
  const onFocus = (): void => triggerReload()
  const onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      triggerReload()
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  disposeBridgeSync = () => {
    unsubscribeIpc()
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onFocus)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }
}

export function resetCodexProjectGroupsPersistenceForTests(): void {
  disposeBridgeSync?.()
  disposeBridgeSync = null
  syncedBridge = null
  localRevision = 0
  currentState = readLocalStorageState()
  notifyListeners()
}

if (getDesktopProjectGroupsBridge()) {
  void hydrateCodexProjectGroupsFromDesktop()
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

export function unassignCodexProjectFromGroup(hostId: ExecutionHostId, projectKey: string): void {
  const next = unassignProjectFromGroupInState(currentState, hostId, projectKey)
  if (next !== currentState) {
    commitState(next)
  }
}

export function clearCodexProjectGroupsForHost(hostId: ExecutionHostId): void {
  const next = clearHostGroupsInState(currentState, hostId)
  if (next !== currentState) {
    commitState(next)
  }
}

export function getCodexProjectGroupsSnapshot(): CodexProjectGroupsState {
  return currentState
}

export async function restoreRemoteCodexProjectGroups(
  hostId: ExecutionHostId,
  remoteState: unknown
): Promise<void> {
  await hydrateCodexProjectGroupsFromDesktop()
  const next = importRemoteCodexProjectGroups(currentState, hostId, remoteState)
  if (next !== currentState) {
    commitState(next)
  }
}

export function useCodexProjectGroups(): CodexProjectGroupsState {
  return useSyncExternalStore(
    (listener) => {
      const bridge = getDesktopProjectGroupsBridge()
      if (bridge && syncedBridge !== bridge) {
        void hydrateCodexProjectGroupsFromDesktop(bridge)
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => currentState,
    () => currentState
  )
}
