import { createSidebarStorageWriter } from './sidebar-storage-write'
import { useSyncExternalStore } from 'react'
import type { DesktopRunningSectionBucket } from './sidebar-running-filters'
import {
  DEFAULT_DESKTOP_RUNNING_SECTION_ORDER,
  formatDesktopIdleHideShortLabelFromPresets,
  moveDesktopRunningSectionOrder,
  moveDesktopRunningSectionToTopOrder,
  normalizeDesktopRunningSectionOrder,
  reorderDesktopRunningSectionOrder
} from './sidebar-running-section-order'

export { useTrackDesktopRunningCompletion } from './sidebar-running-tree'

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
  /** Window key -> timestamp when pinned by user; stays pinned above idle and never auto-hides. */
  pinnedAtByKey?: Readonly<Record<string, number>>
  /** User-defined display order of the Running card sections (Win / Bot / Mac / Other). */
  sectionOrder?: readonly DesktopRunningSectionBucket[]
}>

const DEFAULT_PREFS: DesktopRunningWindowsPrefs = {
  idleHideMs: DEFAULT_DESKTOP_IDLE_HIDE_MS,
  groupByDevice: true,
  dismissedAtByKey: {},
  restoredAtByKey: {},
  completedAtByKey: {},
  seenAtByKey: {},
  pinnedAtByKey: {},
  sectionOrder: DEFAULT_DESKTOP_RUNNING_SECTION_ORDER
}

const listeners = new Set<() => void>()
let initialized = false
let currentPrefs: DesktopRunningWindowsPrefs = DEFAULT_PREFS

function normalizeIdleHideMs(value: unknown): number | null {
  return value === null
    ? null
    : typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : DEFAULT_DESKTOP_IDLE_HIDE_MS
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
      seenAtByKey: normalizeDismissedMap(parsed.seenAtByKey),
      pinnedAtByKey: normalizeDismissedMap(parsed.pinnedAtByKey),
      sectionOrder: normalizeDesktopRunningSectionOrder(parsed.sectionOrder)
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
}

const writePrefs = createSidebarStorageWriter(STORAGE_KEY, () => currentPrefs, 100)

function commitPrefs(next: DesktopRunningWindowsPrefs): void {
  currentPrefs = next
  writePrefs()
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

export function moveDesktopRunningSection(
  bucket: DesktopRunningSectionBucket,
  delta: -1 | 1,
  visibleBuckets?: readonly DesktopRunningSectionBucket[]
): void {
  loadOnce()
  const sectionOrder = moveDesktopRunningSectionOrder(
    currentPrefs.sectionOrder,
    bucket,
    delta,
    visibleBuckets
  )
  commitPrefs({ ...currentPrefs, sectionOrder })
}

export function moveDesktopRunningSectionToTop(bucket: DesktopRunningSectionBucket): void {
  loadOnce()
  commitPrefs({
    ...currentPrefs,
    sectionOrder: moveDesktopRunningSectionToTopOrder(currentPrefs.sectionOrder, bucket)
  })
}

export function reorderDesktopRunningSection(
  fromBucket: DesktopRunningSectionBucket,
  toBucket: DesktopRunningSectionBucket
): void {
  loadOnce()
  commitPrefs({
    ...currentPrefs,
    sectionOrder: reorderDesktopRunningSectionOrder(currentPrefs.sectionOrder, fromBucket, toBucket)
  })
}

export function resetDesktopRunningSectionOrder(): void {
  loadOnce()
  commitPrefs({ ...currentPrefs, sectionOrder: [...DEFAULT_DESKTOP_RUNNING_SECTION_ORDER] })
}

export function dismissDesktopRunningWindows(
  items: readonly { readonly key: string; readonly lastActivityAt: number }[],
  now: number = Date.now(),
  opts?: { readonly unpin?: boolean }
): void {
  loadOnce()
  if (items.length === 0) {
    return
  }
  const nextDismissed: Record<string, number> = { ...currentPrefs.dismissedAtByKey }
  const nextRestored: Record<string, number> = { ...currentPrefs.restoredAtByKey }
  const nextCompleted: Record<string, number> = { ...currentPrefs.completedAtByKey }
  const nextPinned: Record<string, number> | null = opts?.unpin
    ? { ...currentPrefs.pinnedAtByKey }
    : null
  for (const item of items) {
    nextDismissed[item.key] = Math.max(now, item.lastActivityAt)
    delete nextRestored[item.key]
    delete nextCompleted[item.key]
    if (nextPinned) {
      delete nextPinned[item.key]
    }
  }
  commitPrefs({
    ...currentPrefs,
    dismissedAtByKey: normalizeDismissedMap(nextDismissed),
    restoredAtByKey: nextRestored,
    completedAtByKey: nextCompleted,
    ...(nextPinned ? { pinnedAtByKey: nextPinned } : {})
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
  if (
    (currentPrefs.seenAtByKey?.[item.key] ?? -1) >= item.lastActivityAt &&
    currentPrefs.completedAtByKey?.[item.key] === undefined
  ) {
    return
  }
  const nextSeen = { ...currentPrefs.seenAtByKey, [item.key]: Math.max(now, item.lastActivityAt) }
  const nextCompleted: Record<string, number> = { ...currentPrefs.completedAtByKey }
  delete nextCompleted[item.key]
  commitPrefs({
    ...currentPrefs,
    seenAtByKey: normalizeDismissedMap(nextSeen),
    completedAtByKey: nextCompleted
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

export function toggleDesktopRunningWindowPinned(key: string, now: number = Date.now()): boolean {
  loadOnce()
  const nextPinned: Record<string, number> = { ...currentPrefs.pinnedAtByKey }
  const nextDismissed: Record<string, number> = { ...currentPrefs.dismissedAtByKey }
  const willPin = !(key in nextPinned)
  if (willPin) {
    nextPinned[key] = now
    delete nextDismissed[key]
  } else {
    delete nextPinned[key]
  }
  commitPrefs({
    ...currentPrefs,
    pinnedAtByKey: normalizeDismissedMap(nextPinned),
    dismissedAtByKey: normalizeDismissedMap(nextDismissed)
  })
  return willPin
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
  return () => listeners.delete(listener)
}

export function useDesktopRunningWindowsPrefs(): DesktopRunningWindowsPrefs {
  return useSyncExternalStore(subscribe, getDesktopRunningWindowsPrefs, () => DEFAULT_PREFS)
}

export function formatDesktopIdleHideShortLabel(ms: number | null): string {
  return formatDesktopIdleHideShortLabelFromPresets(ms, DESKTOP_IDLE_HIDE_PRESETS)
}
