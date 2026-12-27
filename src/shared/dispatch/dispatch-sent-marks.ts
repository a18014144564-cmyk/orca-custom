import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'orca.dispatch.returnedToGemini.v1'
const MAX_STORED_MARKS = 200

/** Deterministic FNV-1a 32-bit fingerprint over whitespace-normalized text (matches injected WebView JS). */
export function dispatchTextFingerprint(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return ''
  }
  let hash = 0x811c9dc5
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

const returnedMarks = new Set<string>()
const listeners = new Set<() => void>()
let hydrated = false
let version = 0

function hydrateOnce(): void {
  if (hydrated) {
    return
  }
  hydrated = true
  try {
    if (globalThis.localStorage === undefined) {
      return
    }
    const raw = globalThis.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return
    }
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item) {
          returnedMarks.add(item)
        }
      }
    }
  } catch {
    // Ignore storage read errors.
  }
}

function persistMarks(): void {
  try {
    if (globalThis.localStorage === undefined) {
      return
    }
    const list = Array.from(returnedMarks).slice(-MAX_STORED_MARKS)
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage quota/availability errors.
  }
}

export function markReturnedToGemini(text: string, messageId?: string | null): void {
  hydrateOnce()
  let changed = false
  const fp = dispatchTextFingerprint(text)
  if (fp && !returnedMarks.has(`fp:${fp}`)) {
    returnedMarks.add(`fp:${fp}`)
    changed = true
  }
  if (messageId && !returnedMarks.has(`id:${messageId}`)) {
    returnedMarks.add(`id:${messageId}`)
    changed = true
  }
  if (!changed) {
    return
  }
  while (returnedMarks.size > MAX_STORED_MARKS) {
    const oldest = returnedMarks.values().next().value
    if (typeof oldest === 'string') {
      returnedMarks.delete(oldest)
    } else {
      break
    }
  }
  version += 1
  persistMarks()
  listeners.forEach((fn) => fn())
}

export function isMarkedReturnedToGemini(text: string, messageId?: string | null): boolean {
  hydrateOnce()
  if (messageId && returnedMarks.has(`id:${messageId}`)) {
    return true
  }
  const fp = dispatchTextFingerprint(text)
  return Boolean(fp && returnedMarks.has(`fp:${fp}`))
}

export function subscribeDispatchSentMarks(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDispatchSentMarksVersion(): number {
  return useSyncExternalStore(
    subscribeDispatchSentMarks,
    () => version,
    () => version
  )
}

export function useIsReturnedToGemini(text: string, messageId?: string | null): boolean {
  useDispatchSentMarksVersion()
  return isMarkedReturnedToGemini(text, messageId)
}

export function buildMarkGeminiSentScript(text: string): string {
  const fp = dispatchTextFingerprint(text)
  if (!fp) {
    return 'false;'
  }
  return `(() => { if (typeof window.__orcaDispatchMarkSent === 'function') { window.__orcaDispatchMarkSent(${JSON.stringify(fp)}); return true; } return false; })();`
}
