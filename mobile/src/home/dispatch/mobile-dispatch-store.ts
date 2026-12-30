import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import {
  clampDispatchNotebook,
  clampDispatchTask,
  clampTombstones,
  DEFAULT_DISPATCH_STATE,
  DISPATCH_LIMITS,
  DISPATCH_STORAGE_KEY,
  getDispatchAttentionCount,
  isGeminiSpecificUrl,
  normalizeDispatchState,
  notebookIdFromName,
  normalizeNotebookKey,
  type DispatchNotebook,
  type DispatchState,
  type DispatchTask
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  mergeNotebookRecord,
  mergeScannedNotebooks,
  type ScannedGeminiNotebook
} from '../../../../src/shared/dispatch/dispatch-notebooks'
import {
  applyDispatchSyncPayload,
  areDispatchSyncPayloadsEqual,
  extractDispatchSyncPayload,
  mergeDispatchSyncPayloads,
  type DispatchSyncPayload
} from '../../../../src/shared/dispatch/dispatch-sync'
import { registerDispatchCollapsedTasksStorage } from '../../../../src/shared/dispatch/dispatch-collapsed-tasks'
import { registerDispatchSeenWindowsStorage } from '../../../../src/shared/dispatch/dispatch-seen-windows'
import { registerDispatchSentMarksStorage } from '../../../../src/shared/dispatch/dispatch-sent-marks'

registerDispatchCollapsedTasksStorage({
  load: (key) => AsyncStorage.getItem(key),
  save: (key, value) => AsyncStorage.setItem(key, value)
})

registerDispatchSeenWindowsStorage({
  load: (key) => AsyncStorage.getItem(key),
  save: (key, value) => AsyncStorage.setItem(key, value)
})

registerDispatchSentMarksStorage({
  load: (key) => AsyncStorage.getItem(key),
  save: (key, value) => AsyncStorage.setItem(key, value)
})

let currentState: DispatchState = { ...DEFAULT_DISPATCH_STATE }
let hydrationPromise: Promise<void> | null = null
let hydrated = false
let mutatedBeforeHydration = false
let syncError: string | null = null
const listeners = new Set<() => void>()
const hydrationListeners = new Set<() => void>()
const syncStatusListeners = new Set<() => void>()
const mutationListeners = new Set<() => void>()
const hostRuntimeIdCache = new Map<string, string>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function emitHydrated(): void {
  for (const listener of hydrationListeners) {
    listener()
  }
}

export function isMobileDispatchHydrated(): boolean {
  return hydrated
}

export function useMobileDispatchHydrated(): boolean {
  return useSyncExternalStore(
    (listener) => {
      void hydrateMobileDispatchStore()
      hydrationListeners.add(listener)
      return () => {
        hydrationListeners.delete(listener)
      }
    },
    isMobileDispatchHydrated,
    isMobileDispatchHydrated
  )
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
        const diskState = normalizeDispatchState(JSON.parse(raw))
        if (mutatedBeforeHydration) {
          const diskPayload = extractDispatchSyncPayload(diskState)
          const localPayload = extractDispatchSyncPayload(currentState)
          const merged = mergeDispatchSyncPayloads(diskPayload, localPayload)
          currentState = applyDispatchSyncPayload(currentState, merged)
          void AsyncStorage.setItem(DISPATCH_STORAGE_KEY, JSON.stringify(currentState)).catch(
            () => undefined
          )
        } else {
          currentState = diskState
        }
        emit()
      }
    })
    .catch(() => {
      // Ignore storage read errors and keep default state.
    })
    .finally(() => {
      hydrated = true
      emitHydrated()
    })
  return hydrationPromise
}

function persist(next: DispatchState): void {
  if (!hydrated) {
    mutatedBeforeHydration = true
  }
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

export function notifyMobileDispatchLocalMutation(): void {
  notifyLocalMutation()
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
  const rawUrl = url.trim()
  const cleanUrl = isGeminiSpecificUrl(rawUrl) ? rawUrl : ''
  const now = Date.now()
  const nameKey = normalizeNotebookKey(trimmedName)
  const existing = currentState.notebooks.find(
    (item) =>
      normalizeNotebookKey(item.name) === nameKey || (cleanUrl !== '' && item.url === cleanUrl)
  )
  const candidate = clampDispatchNotebook({
    id: existing?.id ?? notebookIdFromName(trimmedName),
    name: trimmedName,
    url: cleanUrl,
    updatedAt: now
  })
  const entry = existing ? mergeNotebookRecord(existing, candidate) : candidate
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

export function applyScannedMobileDispatchNotebooks(
  scanned: readonly ScannedGeminiNotebook[],
  activeNotebook?: ScannedGeminiNotebook
): boolean {
  let changed = false
  updateMobileDispatchState((prev) => {
    const next = mergeScannedNotebooks({
      existing: prev.notebooks,
      scanned,
      activeNotebook,
      deletedNotebookIds: prev.deletedNotebookIds
    })
    if (!next) {
      return prev
    }
    changed = true
    return { ...prev, notebooks: next }
  })
  if (changed) {
    notifyLocalMutation()
  }
  return changed
}

export function removeMobileDispatchNotebook(notebookId: string): void {
  const now = Date.now()
  updateMobileDispatchState((prev) => ({
    ...prev,
    notebooks: prev.notebooks.filter((item) => item.id !== notebookId),
    deletedNotebookIds: clampTombstones({ ...prev.deletedNotebookIds, [notebookId]: now })
  }))
  notifyLocalMutation()
}
