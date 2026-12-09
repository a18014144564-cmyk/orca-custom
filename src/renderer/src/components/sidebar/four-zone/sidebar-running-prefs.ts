import { useEffect, useRef, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'orca.custom.desktopRunningWindowsPrefs.v2'
const LEGACY_STORAGE_KEY = 'orca.custom.desktopRunningWindowsPrefs.v1'

/** Preset auto-hide durations (ms) for idle windows; `null` keeps idle windows until manually cleared. */
export const DESKTOP_IDLE_HIDE_PRESETS: readonly {
  readonly ms: number | null
  readonly label: string
  readonly shortLabel: string
}[] = [
  { ms: 0, label: '跑完立即消失', shortLabel: '跑完即隐' },
  { ms: 5 * 60_000, label: '不聊 5 分钟后消失', shortLabel: '5m' },
  { ms: 15 * 60_000, label: '不聊 15 分钟后消失', shortLabel: '15m' },
  { ms: 30 * 60_000, label: '不聊 30 分钟后消失（默认）', shortLabel: '30m' },
  { ms: 60 * 60_000, label: '不聊 1 小时后消失', shortLabel: '1h' },
  { ms: 120 * 60_000, label: '不聊 2 小时后消失', shortLabel: '2h' },
  { ms: null, label: '永不自动消失（仅手动清理）', shortLabel: '常驻' }
]

export const DEFAULT_DESKTOP_IDLE_HIDE_MS = 30 * 60_000

export type DesktopRunningWindowsPrefs = Readonly<{
  idleHideMs: number | null
  groupByDevice: boolean
  /** Window key -> timestamp when dismissed; auto-resurfaces if new activity occurs or task runs again. */
  dismissedAtByKey: Readonly<Record<string, number>>
  /** Window key -> timestamp when restored by user click or run; refreshes idle countdown. */
  restoredAtByKey?: Readonly<Record<string, number>>
  /** Window key -> timestamp when a running task finished; cleared once user clicks into it. */
  completedAtByKey?: Readonly<Record<string, number>>
  /** Window key -> timestamp when user last opened the card, turning "运行成功" back to idle. */
  seenAtByKey?: Readonly<Record<string, number>>
}>

const DEFAULT_PREFS: DesktopRunningWindowsPrefs = {
  idleHideMs: DEFAULT_DESKTOP_IDLE_HIDE_MS,
  groupByDevice: true,
  dismissedAtByKey: {},
  restoredAtByKey: {},
  completedAtByKey: {},
  seenAtByKey: {}
}

const listeners = new Set<() => void>()
let initialized = false
let currentPrefs: DesktopRunningWindowsPrefs = DEFAULT_PREFS

function normalizeIdleHideMs(value: unknown): number | null {
  if (value === null) {
    return null
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value
  }
  return DEFAULT_DESKTOP_IDLE_HIDE_MS
}

function normalizeDismissedMap(value: unknown): Readonly<Record<string, number>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const out: Record<string, number> = {}
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1])
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 200)
  for (const [k, v] of entries) {
    out[k] = v
  }
  return out
}

function loadOnce(): void {
  if (initialized) {
    return
  }
  initialized = true
  if (typeof window === 'undefined') {
    return
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const legacyRaw = raw ? null : window.localStorage.getItem(LEGACY_STORAGE_KEY)
    const source = raw ?? legacyRaw
    if (!source) {
      return
    }
    const parsed = JSON.parse(source) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') {
      return
    }
    currentPrefs = {
      idleHideMs:
        'idleHideMs' in parsed
          ? normalizeIdleHideMs(parsed.idleHideMs)
          : DEFAULT_DESKTOP_IDLE_HIDE_MS,
      groupByDevice: raw ? parsed.groupByDevice !== false : true,
      dismissedAtByKey: normalizeDismissedMap(parsed.dismissedAtByKey),
      restoredAtByKey: normalizeDismissedMap(parsed.restoredAtByKey),
      completedAtByKey: normalizeDismissedMap(parsed.completedAtByKey),
      seenAtByKey: normalizeDismissedMap(parsed.seenAtByKey)
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
}

function commitPrefs(next: DesktopRunningWindowsPrefs): void {
  currentPrefs = next
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage write failures.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function getDesktopRunningWindowsPrefs(): DesktopRunningWindowsPrefs {
  loadOnce()
  return currentPrefs
}

export function setDesktopRunningIdleHideMs(idleHideMs: number | null): void {
  loadOnce()
  if (currentPrefs.idleHideMs !== idleHideMs) {
    commitPrefs({ ...currentPrefs, idleHideMs })
  }
}

export function toggleDesktopRunningGroupByDevice(): void {
  loadOnce()
  commitPrefs({ ...currentPrefs, groupByDevice: !currentPrefs.groupByDevice })
}

export function dismissDesktopRunningWindows(
  items: readonly { readonly key: string; readonly lastActivityAt: number }[],
  now: number = Date.now()
): void {
  loadOnce()
  if (items.length === 0) {
    return
  }
  const nextDismissed: Record<string, number> = { ...currentPrefs.dismissedAtByKey }
  const nextRestored: Record<string, number> = { ...currentPrefs.restoredAtByKey }
  const nextCompleted: Record<string, number> = { ...currentPrefs.completedAtByKey }
  for (const item of items) {
    nextDismissed[item.key] = Math.max(now, item.lastActivityAt)
    delete nextRestored[item.key]
    delete nextCompleted[item.key]
  }
  commitPrefs({
    ...currentPrefs,
    dismissedAtByKey: normalizeDismissedMap(nextDismissed),
    restoredAtByKey: normalizeDismissedMap(nextRestored),
    completedAtByKey: normalizeDismissedMap(nextCompleted)
  })
}

export function markDesktopRunningWindowsCompleted(
  items: readonly { readonly key: string; readonly lastActivityAt: number }[],
  now: number = Date.now()
): void {
  loadOnce()
  if (items.length === 0) {
    return
  }
  const nextCompleted: Record<string, number> = { ...currentPrefs.completedAtByKey }
  for (const item of items) {
    nextCompleted[item.key] = Math.max(now, item.lastActivityAt)
  }
  commitPrefs({ ...currentPrefs, completedAtByKey: normalizeDismissedMap(nextCompleted) })
}

export function markDesktopRunningWindowSeen(
  item: { readonly key: string; readonly lastActivityAt: number },
  now: number = Date.now()
): void {
  loadOnce()
  const seenAt = Math.max(now, item.lastActivityAt)
  const nextSeen: Record<string, number> = { ...currentPrefs.seenAtByKey, [item.key]: seenAt }
  const nextCompleted: Record<string, number> = { ...currentPrefs.completedAtByKey }
  delete nextCompleted[item.key]
  commitPrefs({
    ...currentPrefs,
    seenAtByKey: normalizeDismissedMap(nextSeen),
    completedAtByKey: normalizeDismissedMap(nextCompleted)
  })
}

export function isDesktopRunningWindowCompletedUnseen(
  item: {
    readonly key: string
    readonly status: 'attention' | 'working' | 'idle'
    readonly unread: boolean
    readonly lastActivityAt: number
  },
  prefs: DesktopRunningWindowsPrefs
): boolean {
  if (item.status !== 'idle') {
    return false
  }
  const seenAt = prefs.seenAtByKey?.[item.key] ?? 0
  const completedAt = prefs.completedAtByKey?.[item.key] ?? 0
  if (completedAt > 0 && completedAt > seenAt) {
    return true
  }
  return item.unread && (seenAt === 0 || item.lastActivityAt > seenAt + 1000)
}

export function useTrackDesktopRunningCompletion<
  T extends {
    readonly key: string
    readonly status: 'attention' | 'working' | 'idle'
    readonly lastActivityAt: number
  }
>(items: readonly T[], isItemSelected: (item: T) => boolean): void {
  const prevStatusRef = useRef<Map<string, 'attention' | 'working' | 'idle'>>(new Map())
  const isSelectedRef = useRef(isItemSelected)
  isSelectedRef.current = isItemSelected
  useEffect(() => {
    const prev = prevStatusRef.current
    const newlyCompleted: { key: string; lastActivityAt: number }[] = []
    const next = new Map<string, 'attention' | 'working' | 'idle'>()
    for (const item of items) {
      next.set(item.key, item.status)
      const oldStatus = prev.get(item.key)
      if (
        (oldStatus === 'working' || oldStatus === 'attention') &&
        item.status === 'idle' &&
        !isSelectedRef.current(item)
      ) {
        newlyCompleted.push({ key: item.key, lastActivityAt: item.lastActivityAt })
      }
    }
    prevStatusRef.current = next
    if (newlyCompleted.length > 0) {
      markDesktopRunningWindowsCompleted(newlyCompleted)
    }
  }, [items])
}

export function restoreDesktopRunningWindows(
  keys: readonly string[],
  now: number = Date.now()
): void {
  loadOnce()
  if (keys.length === 0) {
    return
  }
  const nextDismissed: Record<string, number> = { ...currentPrefs.dismissedAtByKey }
  const nextRestored: Record<string, number> = { ...currentPrefs.restoredAtByKey }
  for (const key of keys) {
    nextRestored[key] = now
    delete nextDismissed[key]
  }
  commitPrefs({
    ...currentPrefs,
    dismissedAtByKey: normalizeDismissedMap(nextDismissed),
    restoredAtByKey: normalizeDismissedMap(nextRestored)
  })
}

function subscribe(listener: () => void): () => void {
  loadOnce()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDesktopRunningWindowsPrefs(): DesktopRunningWindowsPrefs {
  return useSyncExternalStore(subscribe, getDesktopRunningWindowsPrefs, () => DEFAULT_PREFS)
}

export function formatDesktopIdleHideShortLabel(ms: number | null): string {
  const preset = DESKTOP_IDLE_HIDE_PRESETS.find((p) => p.ms === ms)
  if (preset) {
    return preset.shortLabel
  }
  if (ms === null) {
    return '常驻'
  }
  if (ms === 0) {
    return '跑完即隐'
  }
  const mins = Math.round(ms / 60_000)
  return mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`
}
