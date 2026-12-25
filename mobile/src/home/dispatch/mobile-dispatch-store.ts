import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import {
  clampDispatchNotebook,
  clampDispatchTask,
  clampTombstones,
  createDispatchId,
  DEFAULT_DISPATCH_STATE,
  DEFAULT_GEMINI_URL,
  DISPATCH_LIMITS,
  DISPATCH_STORAGE_KEY,
  getDispatchAttentionCount,
  normalizeDispatchState,
  type DispatchNotebook,
  type DispatchState,
  type DispatchTask
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  migrateLegacyWindowHostRuntimeId,
  type DispatchPeerIdentity
} from '../../../../src/shared/dispatch/dispatch-host-route'
import {
  applyDispatchSyncPayload,
  areDispatchSyncPayloadsEqual,
  extractDispatchSyncPayload,
  mergeDispatchSyncPayloads,
  type DispatchSyncPayload
} from '../../../../src/shared/dispatch/dispatch-sync'

let currentState: DispatchState = { ...DEFAULT_DISPATCH_STATE }
let hydrationPromise: Promise<void> | null = null
let syncError: string | null = null
const listeners = new Set<() => void>()
const syncStatusListeners = new Set<() => void>()
const mutationListeners = new Set<() => void>()
const hostRuntimeIdCache = new Map<string, string>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function getCachedMobileHostRuntimeId(hostId: string): string | undefined {
  return hostRuntimeIdCache.get(hostId)
}

export function setCachedMobileHostRuntimeId(hostId: string, runtimeId: string): void {
  if (hostId && runtimeId) {
    hostRuntimeIdCache.set(hostId, runtimeId)
  }
}

export function hydrateMobileDispatchStore(): Promise<void> {
  hydrationPromise ??= AsyncStorage.getItem(DISPATCH_STORAGE_KEY)
    .then((raw) => {
      if (raw) {
        currentState = normalizeDispatchState(JSON.parse(raw))
        emit()
      }
    })
    .catch(() => {
      // Ignore storage read errors and keep default state.
    })
  return hydrationPromise
}

function persist(next: DispatchState): void {
  currentState = next
  emit()
  void AsyncStorage.setItem(DISPATCH_STORAGE_KEY, JSON.stringify(next)).catch(() => {
    // Ignore storage write errors.
  })
}

function subscribe(listener: () => void): () => void {
  void hydrateMobileDispatchStore()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getMobileDispatchState(): DispatchState {
  return currentState
}

export function useMobileDispatchState(): DispatchState {
  return useSyncExternalStore(subscribe, getMobileDispatchState, getMobileDispatchState)
}

export function useMobileDispatchAttentionCount(): number {
  return getDispatchAttentionCount(useMobileDispatchState()).unreadCount
}

export function getMobileDispatchSyncError(): string | null {
  return syncError
}

export function setMobileDispatchSyncError(error: string | null): void {
  if (syncError === error) {
    return
  }
  syncError = error
  for (const listener of syncStatusListeners) {
    listener()
  }
}

export function useMobileDispatchSyncError(): string | null {
  return useSyncExternalStore(
    (listener) => {
      syncStatusListeners.add(listener)
      return () => {
        syncStatusListeners.delete(listener)
      }
    },
    getMobileDispatchSyncError,
    getMobileDispatchSyncError
  )
}

export function updateMobileDispatchState(updater: (prev: DispatchState) => DispatchState): void {
  persist(updater(currentState))
}

export function subscribeMobileDispatchLocalMutation(listener: () => void): () => void {
  mutationListeners.add(listener)
  return () => {
    mutationListeners.delete(listener)
  }
}

function notifyLocalMutation(): void {
  for (const listener of mutationListeners) {
    listener()
  }
}

export function applyMergedMobileDispatchPayload(incoming: DispatchSyncPayload): boolean {
  const localPayload = extractDispatchSyncPayload(currentState)
  const merged = mergeDispatchSyncPayloads(localPayload, incoming)
  if (areDispatchSyncPayloadsEqual(localPayload, merged)) {
    return false
  }
  persist(applyDispatchSyncPayload(currentState, merged))
  return true
}

export function migrateMobileDispatchHostIdentities(
  peers: readonly DispatchPeerIdentity[]
): boolean {
  let anyChanged = false
  updateMobileDispatchState((prev) => {
    const nextTasks = prev.tasks.map((task) => {
      let taskChanged = false
      const nextWindows = task.windows.map((win) => {
        const res = migrateLegacyWindowHostRuntimeId(win, null, peers)
        if (res.changed) {
          taskChanged = true
        }
        return res.window
      })
      if (!taskChanged) {
        return task
      }
      anyChanged = true
      return { ...task, windows: nextWindows }
    })
    return anyChanged ? { ...prev, tasks: nextTasks } : prev
  })
  if (anyChanged) {
    notifyLocalMutation()
  }
  return anyChanged
}

export function addMobileDispatchTask(task: DispatchTask): void {
  const clamped = clampDispatchTask(task)
  updateMobileDispatchState((prev) => ({
    ...prev,
    tasks: [clamped, ...prev.tasks].slice(0, DISPATCH_LIMITS.maxTasks),
    activeTaskId: clamped.id
  }))
  notifyLocalMutation()
}

/** Local-only selection & unread clear — does not bump updatedAt or trigger sync. */
export function selectMobileDispatchTask(taskId: string): void {
  updateMobileDispatchState((prev) => ({
    ...prev,
    activeTaskId: taskId,
    tasks: prev.tasks.map((task) => (task.id === taskId ? { ...task, unread: false } : task))
  }))
}

export function removeMobileDispatchTask(taskId: string): void {
  const now = Date.now()
  updateMobileDispatchState((prev) => {
    const tasks = prev.tasks.filter((task) => task.id !== taskId)
    const activeTaskId = prev.activeTaskId === taskId ? (tasks[0]?.id ?? null) : prev.activeTaskId
    return {
      ...prev,
      tasks,
      activeTaskId,
      deletedTaskIds: clampTombstones({ ...prev.deletedTaskIds, [taskId]: now })
    }
  })
  notifyLocalMutation()
}

export function updateMobileDispatchTask(
  taskId: string,
  updater: (task: DispatchTask) => DispatchTask
): void {
  updateMobileDispatchState((prev) => ({
    ...prev,
    tasks: prev.tasks.map((task) => (task.id === taskId ? clampDispatchTask(updater(task)) : task))
  }))
  notifyLocalMutation()
}

export function upsertMobileDispatchNotebook(name: string, url: string): DispatchNotebook {
  const trimmedName = name.trim() || '未命名笔记本'
  const trimmedUrl = url.trim() || DEFAULT_GEMINI_URL
  const now = Date.now()
  const existing = currentState.notebooks.find(
    (item) => item.name === trimmedName || item.url === trimmedUrl
  )
  const entry = clampDispatchNotebook(
    existing
      ? { ...existing, name: trimmedName, url: trimmedUrl, updatedAt: now }
      : { id: createDispatchId('nb'), name: trimmedName, url: trimmedUrl, updatedAt: now }
  )
  updateMobileDispatchState((prev) => ({
    ...prev,
    notebooks: (existing
      ? prev.notebooks.map((item) => (item.id === existing.id ? entry : item))
      : [entry, ...prev.notebooks]
    ).slice(0, DISPATCH_LIMITS.maxNotebooks)
  }))
  notifyLocalMutation()
  return entry
}
