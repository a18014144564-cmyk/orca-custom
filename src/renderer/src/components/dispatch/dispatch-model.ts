import { useSyncExternalStore } from 'react'
import {
  buildReturnToGeminiMessage,
  clampDispatchNotebook,
  clampDispatchTask,
  clampTombstones,
  createDispatchId,
  DEFAULT_DISPATCH_STATE,
  DEFAULT_GEMINI_URL,
  DISPATCH_AGENTS,
  DISPATCH_LIMITS,
  DISPATCH_STORAGE_KEY,
  filterDispatchTasks,
  formatGeminiShortLabel,
  getDispatchAttentionCount,
  isGeminiConversationUrl,
  mapRawAgentStatus,
  normalizeDispatchState,
  summarizePromptTitle,
  type DispatchNotebook,
  type DispatchState,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from '../../../../shared/dispatch/dispatch-model'
import {
  migrateLegacyWindowHostRuntimeId,
  type DispatchPeerIdentity
} from '../../../../shared/dispatch/dispatch-host-route'
import {
  applyDispatchSyncPayload,
  areDispatchSyncPayloadsEqual,
  extractDispatchSyncPayload,
  mergeDispatchSyncPayloads,
  type DispatchSyncPayload
} from '../../../../shared/dispatch/dispatch-sync'

export {
  buildReturnToGeminiMessage,
  createDispatchId,
  DEFAULT_GEMINI_URL,
  DISPATCH_AGENTS,
  DISPATCH_STORAGE_KEY,
  filterDispatchTasks,
  formatGeminiShortLabel,
  getDispatchAttentionCount,
  isGeminiConversationUrl,
  mapRawAgentStatus,
  summarizePromptTitle,
  type DispatchNotebook,
  type DispatchState,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef,
  type DispatchWindowStatus
}

function readInitialState(): DispatchState {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_DISPATCH_STATE }
  }
  try {
    const raw = window.localStorage.getItem(DISPATCH_STORAGE_KEY)
    return raw ? normalizeDispatchState(JSON.parse(raw)) : { ...DEFAULT_DISPATCH_STATE }
  } catch {
    return { ...DEFAULT_DISPATCH_STATE }
  }
}

let currentState: DispatchState = readInitialState()
let syncError: string | null = null
const listeners = new Set<() => void>()
const syncStatusListeners = new Set<() => void>()
const mutationListeners = new Set<() => void>()

function persist(next: DispatchState): void {
  currentState = next
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DISPATCH_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota or restricted environment errors.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getDispatchState(): DispatchState {
  return currentState
}

export function useDispatchState(): DispatchState {
  return useSyncExternalStore(subscribe, getDispatchState, getDispatchState)
}

export function getDispatchSyncError(): string | null {
  return syncError
}

export function setDispatchSyncError(error: string | null): void {
  if (syncError === error) {
    return
  }
  syncError = error
  for (const listener of syncStatusListeners) {
    listener()
  }
}

export function useDispatchSyncError(): string | null {
  return useSyncExternalStore(
    (listener) => {
      syncStatusListeners.add(listener)
      return () => {
        syncStatusListeners.delete(listener)
      }
    },
    getDispatchSyncError,
    getDispatchSyncError
  )
}

export function useDispatchAttentionCounts(): { waitingCount: number; unreadCount: number } {
  return getDispatchAttentionCount(useDispatchState())
}

export function updateDispatchState(updater: (prev: DispatchState) => DispatchState): void {
  persist(updater(currentState))
}

export function subscribeDispatchLocalMutation(listener: () => void): () => void {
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

export function addDispatchTask(task: DispatchTask): void {
  const clamped = clampDispatchTask(task)
  updateDispatchState((prev) => ({
    ...prev,
    tasks: [clamped, ...prev.tasks].slice(0, DISPATCH_LIMITS.maxTasks),
    activeTaskId: clamped.id
  }))
  notifyLocalMutation()
}

/** Local-only selection & unread clear — does not bump updatedAt or trigger sync. */
export function selectDispatchTask(taskId: string): void {
  updateDispatchState((prev) => ({
    ...prev,
    activeTaskId: taskId,
    tasks: prev.tasks.map((task) => (task.id === taskId ? { ...task, unread: false } : task))
  }))
}

export function applyMergedDispatchPayload(incoming: DispatchSyncPayload): boolean {
  const localPayload = extractDispatchSyncPayload(currentState)
  const merged = mergeDispatchSyncPayloads(localPayload, incoming)
  if (areDispatchSyncPayloadsEqual(localPayload, merged)) {
    return false
  }
  persist(applyDispatchSyncPayload(currentState, merged))
  return true
}

export function migrateDispatchHostIdentities(
  localRuntimeId: string | null,
  peers: readonly DispatchPeerIdentity[]
): boolean {
  let anyChanged = false
  updateDispatchState((prev) => {
    const nextTasks = prev.tasks.map((task) => {
      let taskChanged = false
      const nextWindows = task.windows.map((win) => {
        const res = migrateLegacyWindowHostRuntimeId(win, localRuntimeId, peers)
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

export function removeDispatchTask(taskId: string): void {
  const now = Date.now()
  updateDispatchState((prev) => {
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

export function updateDispatchTask(
  taskId: string,
  updater: (task: DispatchTask) => DispatchTask
): void {
  updateDispatchState((prev) => ({
    ...prev,
    tasks: prev.tasks.map((task) => (task.id === taskId ? clampDispatchTask(updater(task)) : task))
  }))
  notifyLocalMutation()
}

export function upsertDispatchNotebook(name: string, url: string): DispatchNotebook {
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
  updateDispatchState((prev) => ({
    ...prev,
    notebooks: (existing
      ? prev.notebooks.map((item) => (item.id === existing.id ? entry : item))
      : [entry, ...prev.notebooks]
    ).slice(0, DISPATCH_LIMITS.maxNotebooks)
  }))
  notifyLocalMutation()
  return entry
}

export function removeDispatchNotebook(notebookId: string): void {
  const now = Date.now()
  updateDispatchState((prev) => ({
    ...prev,
    notebooks: prev.notebooks.filter((item) => item.id !== notebookId),
    deletedNotebookIds: clampTombstones({ ...prev.deletedNotebookIds, [notebookId]: now })
  }))
  notifyLocalMutation()
}

export function setDispatchLayout(
  patch: Partial<
    Pick<DispatchState, 'leftCollapsed' | 'rightCollapsed' | 'leftWidth' | 'rightWidth'>
  >
): void {
  updateDispatchState((prev) => ({ ...prev, ...patch }))
}
