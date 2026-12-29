import { useSyncExternalStore } from 'react'

const COLLAPSED_TASKS_STORAGE_KEY = 'orca.dispatch.collapsedTasks.v1'
const MAX_STORED_COLLAPSED = 200

type AsyncCollapsedStorage = {
  load: (key: string) => Promise<string | null>
  save: (key: string, value: string) => Promise<void>
}

const collapsedTaskIds = new Set<string>()
const localToggledIds = new Set<string>()
const listeners = new Set<() => void>()
let asyncStorageAdapter: AsyncCollapsedStorage | null = null
let hydrated = false
let asyncHydrateStarted = false

function clampSet(set: Set<string>): void {
  while (set.size > MAX_STORED_COLLAPSED) {
    const oldest = set.values().next().value
    if (typeof oldest === 'string') {
      set.delete(oldest)
    } else {
      break
    }
  }
}

function notify(): void {
  listeners.forEach((fn) => fn())
}

function ingestIds(raw: unknown, respectLocalToggles: boolean): boolean {
  if (!Array.isArray(raw)) {
    return false
  }
  let changed = false
  for (const item of raw) {
    if (typeof item !== 'string' || !item) {
      continue
    }
    if (respectLocalToggles && localToggledIds.has(item)) {
      continue
    }
    if (!collapsedTaskIds.has(item)) {
      collapsedTaskIds.add(item)
      changed = true
    }
  }
  if (changed) {
    clampSet(collapsedTaskIds)
  }
  return changed
}

function persist(): void {
  const payload = JSON.stringify(Array.from(collapsedTaskIds).slice(-MAX_STORED_COLLAPSED))
  try {
    if (globalThis.localStorage !== undefined) {
      globalThis.localStorage.setItem(COLLAPSED_TASKS_STORAGE_KEY, payload)
    }
  } catch {
    // Ignore storage quota/availability errors.
  }
  if (asyncStorageAdapter) {
    void asyncStorageAdapter.save(COLLAPSED_TASKS_STORAGE_KEY, payload).catch(() => undefined)
  }
}

function hydrateOnce(): void {
  if (!hydrated) {
    hydrated = true
    try {
      if (globalThis.localStorage !== undefined) {
        const raw = globalThis.localStorage.getItem(COLLAPSED_TASKS_STORAGE_KEY)
        if (raw) {
          ingestIds(JSON.parse(raw), true)
        }
      }
    } catch {
      // Ignore storage read errors.
    }
  }
  if (asyncStorageAdapter && !asyncHydrateStarted) {
    asyncHydrateStarted = true
    const adapter = asyncStorageAdapter
    void adapter
      .load(COLLAPSED_TASKS_STORAGE_KEY)
      .catch(() => null)
      .then((raw) => {
        if (!raw) {
          return
        }
        try {
          if (ingestIds(JSON.parse(raw), true)) {
            notify()
          }
        } catch {
          // Ignore corrupt JSON.
        }
      })
  }
}

function subscribe(listener: () => void): () => void {
  hydrateOnce()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function registerDispatchCollapsedTasksStorage(storage: AsyncCollapsedStorage): void {
  asyncStorageAdapter = storage
  asyncHydrateStarted = false
  hydrateOnce()
}

export function isDispatchTaskCollapsed(taskId: string): boolean {
  hydrateOnce()
  return collapsedTaskIds.has(taskId)
}

export function setDispatchTaskCollapsed(taskId: string, collapsed: boolean): void {
  if (!taskId) {
    return
  }
  hydrateOnce()
  localToggledIds.add(taskId)
  const had = collapsedTaskIds.has(taskId)
  if (collapsed && !had) {
    collapsedTaskIds.add(taskId)
    clampSet(collapsedTaskIds)
    persist()
    notify()
  } else if (!collapsed && had) {
    collapsedTaskIds.delete(taskId)
    persist()
    notify()
  }
}

export function toggleDispatchTaskCollapsed(taskId: string): boolean {
  const next = !isDispatchTaskCollapsed(taskId)
  setDispatchTaskCollapsed(taskId, next)
  return next
}

export function useIsDispatchTaskCollapsed(taskId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isDispatchTaskCollapsed(taskId),
    () => false
  )
}

export function resetDispatchCollapsedTasksForTests(): void {
  collapsedTaskIds.clear()
  localToggledIds.clear()
  asyncStorageAdapter = null
  hydrated = false
  asyncHydrateStarted = false
}
