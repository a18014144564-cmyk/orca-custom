import { useSyncExternalStore } from 'react'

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
}>

const DEFAULT_PREFS: DesktopRunningWindowsPrefs = {
  idleHideMs: DEFAULT_DESKTOP_IDLE_HIDE_MS,
  groupByDevice: true,
  dismissedAtByKey: {},
  restoredAtByKey: {}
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
      restoredAtByKey: normalizeDismissedMap(parsed.restoredAtByKey)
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
  for (const item of items) {
    nextDismissed[item.key] = Math.max(now, item.lastActivityAt)
    delete nextRestored[item.key]
  }
  commitPrefs({
    ...currentPrefs,
    dismissedAtByKey: normalizeDismissedMap(nextDismissed),
    restoredAtByKey: normalizeDismissedMap(nextRestored)
  })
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
