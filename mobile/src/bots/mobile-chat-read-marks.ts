import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'

const storageKey = 'orca.mobile.chatReadMarks.v1'
type Marks = ReadonlyMap<string, number>
let marks: Marks = new Map()
const listeners = new Set<() => void>()
let loading: Promise<void> | undefined

export function chatReadKey(hostId: string, sessionId: string): string {
  return JSON.stringify([hostId, sessionId])
}

function load() {
  loading ??= AsyncStorage.getItem(storageKey)
    .then((raw) => {
      if (!raw) {
        return
      }
      const entries: unknown = JSON.parse(raw)
      if (!Array.isArray(entries)) {
        return
      }
      const merged = new Map(marks)
      for (const entry of entries) {
        if (!Array.isArray(entry)) {
          continue
        }
        const [key, at] = entry
        if (typeof key === 'string' && typeof at === 'number' && at > (merged.get(key) ?? 0)) {
          merged.set(key, at)
        }
      }
      marks = merged
      for (const listener of listeners) {
        listener()
      }
    })
    .catch(() => undefined)
  return loading
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  void load()
  return () => listeners.delete(listener)
}

export function useChatReadMarks(): Marks {
  return useSyncExternalStore(subscribe, () => marks)
}

export function recordViewedChat(hostId: string, sessionId: string, at: number) {
  if (!hostId || !sessionId || !Number.isFinite(at) || at <= 0) {
    return
  }
  const key = chatReadKey(hostId, sessionId)
  if ((marks.get(key) ?? 0) >= at) {
    return
  }
  marks = new Map(marks).set(key, at)
  for (const listener of listeners) {
    listener()
  }
  void load()
    .then(() => {
      const latest = [...marks].sort((a, b) => b[1] - a[1]).slice(0, 2000)
      return AsyncStorage.setItem(storageKey, JSON.stringify(latest))
    })
    .catch(() => undefined)
}
