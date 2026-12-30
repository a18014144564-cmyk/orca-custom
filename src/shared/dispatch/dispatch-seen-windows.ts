import { useSyncExternalStore } from 'react'
import { chatPaneKey } from '../agent-session/view/chat-pane-address'
import type { DispatchWindowRef } from './dispatch-model'

const SEEN_WINDOWS_STORAGE_KEY = 'orca.dispatch.seenDoneWindows.v1'
const MAX_STORED_SEEN = 300

type AsyncSeenStorage = {
  load: (key: string) => Promise<string | null>
  save: (key: string, value: string) => Promise<void>
}

export type DispatchSeenWindowRef = Pick<
  DispatchWindowRef,
  'id' | 'paneKey' | 'orcaSessionId' | 'botSessionId'
>

const seenAtByKey = new Map<string, number>()
const listeners = new Set<() => void>()
let asyncStorageAdapter: AsyncSeenStorage | null = null
let hydrated = false
let asyncHydrateStarted = false
let version = 0

function clampMap(): void {
  while (seenAtByKey.size > MAX_STORED_SEEN) {
    const oldest = seenAtByKey.keys().next().value
    if (typeof oldest === 'string') {
      seenAtByKey.delete(oldest)
    } else {
      break
    }
  }
}

function notify(): void {
  version += 1
  listeners.forEach((fn) => fn())
}

function ingestRecord(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  let changed = false
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
      continue
    }
    const prev = seenAtByKey.get(key) ?? 0
    if (val > prev) {
      seenAtByKey.delete(key)
      seenAtByKey.set(key, val)
      changed = true
    }
  }
  if (changed) {
    clampMap()
  }
  return changed
}

function persist(): void {
  const payload = JSON.stringify(
    Object.fromEntries(Array.from(seenAtByKey.entries()).slice(-MAX_STORED_SEEN))
  )
  try {
    if (globalThis.localStorage !== undefined) {
      globalThis.localStorage.setItem(SEEN_WINDOWS_STORAGE_KEY, payload)
    }
  } catch {
    // Ignore storage quota/availability errors.
  }
  if (asyncStorageAdapter) {
    void asyncStorageAdapter.save(SEEN_WINDOWS_STORAGE_KEY, payload).catch(() => undefined)
  }
}

function hydrateOnce(): void {
  if (!hydrated) {
    hydrated = true
    try {
      if (globalThis.localStorage !== undefined) {
        const raw = globalThis.localStorage.getItem(SEEN_WINDOWS_STORAGE_KEY)
        if (raw) {
          ingestRecord(JSON.parse(raw))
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
      .load(SEEN_WINDOWS_STORAGE_KEY)
      .catch(() => null)
      .then((raw) => {
        if (!raw) {
          return
        }
        try {
          if (ingestRecord(JSON.parse(raw))) {
            notify()
          }
        } catch {
          // Ignore corrupt JSON.
        }
      })
  }
}

function collectKeys(win: DispatchSeenWindowRef): string[] {
  const keys: string[] = []
  const push = (key: string | null | undefined) => {
    if (key && !keys.includes(key)) {
      keys.push(key)
    }
  }
  push(win.paneKey)
  if (win.orcaSessionId) {
    push(chatPaneKey(win.orcaSessionId))
    push(win.orcaSessionId)
  }
  if (win.botSessionId) {
    push(chatPaneKey(win.botSessionId))
    push(win.botSessionId)
  }
  push(win.id)
  return keys
}

export function registerDispatchSeenWindowsStorage(storage: AsyncSeenStorage): void {
  asyncStorageAdapter = storage
  asyncHydrateStarted = false
  hydrateOnce()
}

/** Records that the user viewed a completed Dispatch window turn so it transitions from `done` to `idle`. */
export function markDispatchWindowDoneSeen(
  win: DispatchSeenWindowRef | null | undefined,
  turnStartedAt?: number | null
): void {
  if (!win) {
    return
  }
  hydrateOnce()
  const keys = collectKeys(win)
  if (keys.length === 0) {
    return
  }
  const turnTs =
    typeof turnStartedAt === 'number' && Number.isFinite(turnStartedAt) && turnStartedAt > 0
      ? turnStartedAt
      : 0
  const stamp = Math.max(Date.now(), turnTs)
  let changed = false
  for (const key of keys) {
    const prev = seenAtByKey.get(key) ?? 0
    if (stamp > prev) {
      seenAtByKey.delete(key)
      seenAtByKey.set(key, stamp)
      changed = true
    }
  }
  if (changed) {
    clampMap()
    persist()
    notify()
  }
}

/** Returns true if the user already viewed this window's completed turn (newer turns have a larger `stateStartedAt`). */
export function isDispatchWindowDoneSeen(
  win: DispatchSeenWindowRef | null | undefined,
  stateStartedAt?: number | null
): boolean {
  if (!win) {
    return false
  }
  hydrateOnce()
  let maxSeenAt = 0
  for (const key of collectKeys(win)) {
    const val = seenAtByKey.get(key) ?? 0
    if (val > maxSeenAt) {
      maxSeenAt = val
    }
  }
  if (maxSeenAt <= 0) {
    return false
  }
  if (typeof stateStartedAt === 'number' && Number.isFinite(stateStartedAt) && stateStartedAt > 0) {
    return maxSeenAt >= stateStartedAt
  }
  return true
}

export function useDispatchSeenWindowsVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      hydrateOnce()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => version,
    () => 0
  )
}

export function resetDispatchSeenWindowsForTests(): void {
  seenAtByKey.clear()
  asyncStorageAdapter = null
  hydrated = false
  asyncHydrateStarted = false
  version = 0
}
