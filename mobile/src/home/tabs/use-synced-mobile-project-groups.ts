import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  areCodexProjectGroupsStatesEqual,
  sanitizeCodexProjectGroupsState,
  type CodexProjectGroupsState
} from '../../../../src/shared/sidebar/codex-project-groups'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'

const CACHE_STORAGE_KEY = 'orca.custom.mobileCodexProjectGroupsCache.v1'

const cacheListeners = new Set<() => void>()
let cacheHydrated = false
let cachedByHost: Readonly<Record<string, CodexProjectGroupsState>> = {}

function notifyCacheListeners(): void {
  for (const listener of cacheListeners) {
    listener()
  }
}

function hydrateCacheOnce(): void {
  if (cacheHydrated) {
    return
  }
  cacheHydrated = true
  void AsyncStorage.getItem(CACHE_STORAGE_KEY)
    .then((raw) => {
      if (!raw) {
        return
      }
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return
      }
      const next: Record<string, CodexProjectGroupsState> = { ...cachedByHost }
      let changed = false
      for (const [hostId, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!hostId || Object.hasOwn(next, hostId)) {
          continue
        }
        next[hostId] = sanitizeCodexProjectGroupsState(value)
        changed = true
      }
      if (changed) {
        cachedByHost = next
        notifyCacheListeners()
      }
    })
    .catch(() => undefined)
}

function updateCachedProjectGroups(
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
): void {
  let next: Record<string, CodexProjectGroupsState> | null = null
  for (const [hostId, info] of Object.entries(worktreeInfo)) {
    const incoming = info?.codexProjectGroups
    if (!incoming) {
      continue
    }
    const existing = cachedByHost[hostId]
    if (!existing || !areCodexProjectGroupsStatesEqual(existing, incoming)) {
      next ??= { ...cachedByHost }
      next[hostId] = incoming
    }
  }
  if (!next) {
    return
  }
  cachedByHost = next
  notifyCacheListeners()
  void AsyncStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(next)).catch(() => undefined)
}

export function useSyncedMobileProjectGroupsByHost(
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
): Readonly<Record<string, CodexProjectGroupsState | undefined>> {
  const cached = useSyncExternalStore(
    (listener) => {
      hydrateCacheOnce()
      cacheListeners.add(listener)
      return () => {
        cacheListeners.delete(listener)
      }
    },
    () => cachedByHost,
    () => cachedByHost
  )

  useEffect(() => {
    updateCachedProjectGroups(worktreeInfo)
  }, [worktreeInfo])

  return useMemo(() => {
    const merged: Record<string, CodexProjectGroupsState | undefined> = { ...cached }
    for (const [hostId, info] of Object.entries(worktreeInfo)) {
      if (info?.codexProjectGroups) {
        merged[hostId] = info.codexProjectGroups
      }
    }
    return merged
  }, [cached, worktreeInfo])
}
