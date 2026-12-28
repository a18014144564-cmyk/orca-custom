import { useSyncExternalStore } from 'react'

const RETURNED_STORAGE_KEY = 'orca.dispatch.returnedToGemini.v1'
const SENT_STORAGE_KEY = 'orca.dispatch.sentToOrca.v1'
const MAX_STORED_MARKS = 200

export type DispatchSentMarksSnapshot = {
  returnedToGemini: string[]
  sentToOrca: string[]
}

type AsyncMarksStorage = {
  load: (key: string) => Promise<string | null>
  save: (key: string, value: string) => Promise<void>
}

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
const sentToOrcaMarks = new Set<string>()
const listeners = new Set<() => void>()
const localMutationListeners = new Set<() => void>()
let asyncStorageAdapter: AsyncMarksStorage | null = null
let hydrated = false
let asyncHydrateStarted = false
let version = 0

function clampSet(set: Set<string>): void {
  while (set.size > MAX_STORED_MARKS) {
    const oldest = set.values().next().value
    if (typeof oldest === 'string') {
      set.delete(oldest)
    } else {
      break
    }
  }
}

function ingestList(target: Set<string>, raw: unknown): boolean {
  if (!Array.isArray(raw)) {
    return false
  }
  let changed = false
  for (const item of raw) {
    if (typeof item === 'string' && item.length > 0 && item.length <= 128 && !target.has(item)) {
      target.add(item)
      changed = true
    }
  }
  if (changed) {
    clampSet(target)
  }
  return changed
}

function notify(isLocalMutation: boolean): void {
  version += 1
  listeners.forEach((fn) => fn())
  if (isLocalMutation) {
    localMutationListeners.forEach((fn) => fn())
  }
}

function readLocalStorageKey(key: string, target: Set<string>): void {
  try {
    if (globalThis.localStorage === undefined) {
      return
    }
    const raw = globalThis.localStorage.getItem(key)
    if (raw) {
      ingestList(target, JSON.parse(raw))
    }
  } catch {
    // Ignore storage read errors.
  }
}

function persistKey(key: string, set: Set<string>): void {
  const payload = JSON.stringify(Array.from(set).slice(-MAX_STORED_MARKS))
  try {
    if (globalThis.localStorage !== undefined) {
      globalThis.localStorage.setItem(key, payload)
    }
  } catch {
    // Ignore storage quota/availability errors.
  }
  if (asyncStorageAdapter) {
    void asyncStorageAdapter.save(key, payload).catch(() => undefined)
  }
}

function hydrateOnce(): void {
  if (!hydrated) {
    hydrated = true
    readLocalStorageKey(RETURNED_STORAGE_KEY, returnedMarks)
    readLocalStorageKey(SENT_STORAGE_KEY, sentToOrcaMarks)
  }
  if (asyncStorageAdapter && !asyncHydrateStarted) {
    asyncHydrateStarted = true
    const adapter = asyncStorageAdapter
    void Promise.all([
      adapter.load(RETURNED_STORAGE_KEY).catch(() => null),
      adapter.load(SENT_STORAGE_KEY).catch(() => null)
    ]).then(([retRaw, sentRaw]) => {
      let changed = false
      try {
        if (retRaw && ingestList(returnedMarks, JSON.parse(retRaw))) {
          changed = true
        }
      } catch {
        // Ignore corrupt JSON.
      }
      try {
        if (sentRaw && ingestList(sentToOrcaMarks, JSON.parse(sentRaw))) {
          changed = true
        }
      } catch {
        // Ignore corrupt JSON.
      }
      if (changed) {
        notify(false)
      }
    })
  }
}

/** Registers React Native AsyncStorage (or similar) so mobile persists marks across restarts. */
export function registerDispatchSentMarksStorage(adapter: AsyncMarksStorage): void {
  asyncStorageAdapter = adapter
  asyncHydrateStarted = false
  hydrateOnce()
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
  clampSet(returnedMarks)
  persistKey(RETURNED_STORAGE_KEY, returnedMarks)
  notify(true)
}

export function markSentToOrca(text: string): void {
  hydrateOnce()
  const fp = dispatchTextFingerprint(text)
  if (!fp || sentToOrcaMarks.has(fp)) {
    return
  }
  sentToOrcaMarks.add(fp)
  clampSet(sentToOrcaMarks)
  persistKey(SENT_STORAGE_KEY, sentToOrcaMarks)
  notify(true)
}

export function isMarkedReturnedToGemini(
  text: string,
  messageId?: string | null,
  _marksVersion?: number
): boolean {
  hydrateOnce()
  if (messageId && returnedMarks.has(`id:${messageId}`)) {
    return true
  }
  const fp = dispatchTextFingerprint(text)
  return Boolean(fp && returnedMarks.has(`fp:${fp}`))
}

export function isMarkedSentToOrca(text: string, _marksVersion?: number): boolean {
  hydrateOnce()
  const fp = dispatchTextFingerprint(text)
  return Boolean(fp && sentToOrcaMarks.has(fp))
}

export function exportDispatchSentMarks(): DispatchSentMarksSnapshot {
  hydrateOnce()
  return {
    returnedToGemini: Array.from(returnedMarks).slice(-MAX_STORED_MARKS),
    sentToOrca: Array.from(sentToOrcaMarks).slice(-MAX_STORED_MARKS)
  }
}

export function mergeDispatchSentMarks(incoming?: Partial<DispatchSentMarksSnapshot> | null): void {
  if (!incoming) {
    return
  }
  hydrateOnce()
  let changed = false
  if (ingestList(returnedMarks, incoming.returnedToGemini)) {
    persistKey(RETURNED_STORAGE_KEY, returnedMarks)
    changed = true
  }
  if (ingestList(sentToOrcaMarks, incoming.sentToOrca)) {
    persistKey(SENT_STORAGE_KEY, sentToOrcaMarks)
    changed = true
  }
  if (changed) {
    notify(false)
  }
}

export function subscribeDispatchSentMarks(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function subscribeDispatchSentMarksLocalMutation(listener: () => void): () => void {
  localMutationListeners.add(listener)
  return () => {
    localMutationListeners.delete(listener)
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
  return useSyncExternalStore(
    subscribeDispatchSentMarks,
    () => isMarkedReturnedToGemini(text, messageId),
    () => isMarkedReturnedToGemini(text, messageId)
  )
}

export function useIsSentToOrca(text: string): boolean {
  return useSyncExternalStore(
    subscribeDispatchSentMarks,
    () => isMarkedSentToOrca(text),
    () => isMarkedSentToOrca(text)
  )
}

export function buildMarkGeminiSentScript(text: string): string {
  const fp = dispatchTextFingerprint(text)
  if (!fp) {
    return 'false;'
  }
  return `(() => { if (typeof window.__orcaDispatchMarkSent === 'function') { window.__orcaDispatchMarkSent(${JSON.stringify(fp)}); return true; } return false; })();`
}

export function buildHydrateGeminiSentScript(): string {
  hydrateOnce()
  const fps = Array.from(sentToOrcaMarks).slice(-120)
  if (fps.length === 0) {
    return 'false;'
  }
  return `(() => { if (typeof window.__orcaDispatchMarkSent === 'function') { ${JSON.stringify(fps)}.forEach(function(s){ window.__orcaDispatchMarkSent(s); }); return true; } return false; })();`
}

/** Extracts a concise single-line preview for collapsed sent/returned message cards. */
export function summarizeDispatchCollapsedText(raw: string, maxLen = 42): string {
  const lines = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[#>*+-]+|\d+[.)、])\s*/, '')
        .replace(/[*_`~]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
  const picked = lines.slice(0, 4).find((line) => /【[^】]+】/.test(line)) ?? lines[0] ?? ''
  if (!picked) {
    return ''
  }
  return picked.length > maxLen ? `${picked.slice(0, maxLen).trimEnd()}…` : picked
}
