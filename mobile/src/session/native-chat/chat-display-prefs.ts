import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'orca.custom.mobileChatDisplayPrefs.v2'
const LEGACY_STORAGE_KEY = 'orca.custom.mobileChatDisplayPrefs.v1'

export type MobileChatDisplayPrefs = Readonly<{
  /** Hide noisy tool/command/file-edit detail rows by default; show only conclusions + optional reasoning. */
  showToolDetails: boolean
  /** Show reasoning ("过程思考") disclosure rows; off by default to match desktop. */
  showReasoning: boolean
}>

const DEFAULT_PREFS: MobileChatDisplayPrefs = {
  showToolDetails: false,
  showReasoning: false
}

const listeners = new Set<() => void>()
let hydrated = false
let hasLocalWrite = false
let currentPrefs: MobileChatDisplayPrefs = DEFAULT_PREFS

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function hydrateOnce(): void {
  if (hydrated) {
    return
  }
  hydrated = true
  void Promise.all([
    AsyncStorage.getItem(STORAGE_KEY).catch(() => null),
    AsyncStorage.getItem(LEGACY_STORAGE_KEY).catch(() => null)
  ])
    .then(([raw, legacyRaw]) => {
      // Never clobber a toggle the user already made while AsyncStorage was resolving.
      if (hasLocalWrite) {
        return
      }
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown> | null
        if (!parsed || typeof parsed !== 'object') {
          return
        }
        currentPrefs = {
          showToolDetails: parsed.showToolDetails === true,
          showReasoning: parsed.showReasoning === true
        }
        notify()
        return
      }
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Record<string, unknown> | null
        if (parsed && typeof parsed === 'object' && parsed.showToolDetails === true) {
          currentPrefs = {
            showToolDetails: true,
            showReasoning: false
          }
          notify()
        }
      }
    })
    .catch(() => undefined)
}

function commit(next: MobileChatDisplayPrefs): void {
  hasLocalWrite = true
  currentPrefs = next
  notify()
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => undefined)
}

export function getMobileChatDisplayPrefs(): MobileChatDisplayPrefs {
  hydrateOnce()
  return currentPrefs
}

export function subscribeMobileChatDisplayPrefs(listener: () => void): () => void {
  hydrateOnce()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useMobileChatDisplayPrefs(): MobileChatDisplayPrefs {
  return useSyncExternalStore(
    subscribeMobileChatDisplayPrefs,
    getMobileChatDisplayPrefs,
    () => DEFAULT_PREFS
  )
}

export function toggleMobileChatReasoning(): void {
  const cur = getMobileChatDisplayPrefs()
  commit({ ...cur, showReasoning: !cur.showReasoning })
}

export function toggleMobileChatToolDetails(): void {
  const cur = getMobileChatDisplayPrefs()
  commit({ ...cur, showToolDetails: !cur.showToolDetails })
}

/** Test-only reset for hydration race checks. */
export function resetMobileChatDisplayPrefsForTests(): void {
  hydrated = false
  hasLocalWrite = false
  currentPrefs = DEFAULT_PREFS
}

// Start hydrating immediately on app load instead of waiting for the first chat mount.
hydrateOnce()
