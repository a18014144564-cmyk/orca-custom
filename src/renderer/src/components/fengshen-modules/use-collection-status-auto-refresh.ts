import { useEffect, useRef } from 'react'
import type { UiCollectionStatus } from './fengshen-rpc-client'
import { refreshGlobalCollectionStatus, useCollectionStatusStore } from './collection-status-store'

export const COLLECTING_POLL_INTERVAL_MS = 8_000
export const MAX_COLLECTING_POLL_ATTEMPTS = 45
export const VISIBILITY_REFRESH_STALE_MS = 60_000

type OverallStatus = UiCollectionStatus['overallStatus'] | null
type RefreshCounters = {
  lastRefreshAt: number
  pollAttempts: number
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function startCollectionStatusAutoRefresh(
  overallStatus: OverallStatus,
  counters: RefreshCounters
): () => void {
  if (overallStatus !== 'collecting') {
    counters.pollAttempts = 0
  }

  let disposed = false
  let inFlight = false
  let timerId: number | null = null

  const clearTimer = (): void => {
    if (timerId !== null) {
      window.clearTimeout(timerId)
      timerId = null
    }
  }

  const scheduleNextPoll = (): void => {
    if (
      disposed ||
      overallStatus !== 'collecting' ||
      isDocumentHidden() ||
      counters.pollAttempts >= MAX_COLLECTING_POLL_ATTEMPTS
    ) {
      return
    }
    clearTimer()
    timerId = window.setTimeout(() => {
      timerId = null
      if (disposed || isDocumentHidden()) {
        return
      }
      counters.pollAttempts += 1
      runRefresh(true)
    }, COLLECTING_POLL_INTERVAL_MS)
  }

  const runRefresh = (continuePolling: boolean): void => {
    if (disposed || inFlight) {
      return
    }
    inFlight = true
    counters.lastRefreshAt = Date.now()
    let shouldContinue = continuePolling
    void Promise.resolve(refreshGlobalCollectionStatus())
      .then((latest) => {
        if (latest && latest.overallStatus !== 'collecting') {
          shouldContinue = false
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlight = false
        if (!disposed && shouldContinue) {
          scheduleNextPoll()
        }
      })
  }

  if (overallStatus === 'collecting') {
    scheduleNextPoll()
  }

  const handleVisibilityChange = (): void => {
    if (disposed) {
      return
    }
    if (isDocumentHidden()) {
      clearTimer()
      return
    }
    if (overallStatus === 'collecting') {
      counters.pollAttempts = 0
      clearTimer()
      runRefresh(true)
      return
    }
    const staleMs =
      overallStatus === null ? COLLECTING_POLL_INTERVAL_MS : VISIBILITY_REFRESH_STALE_MS
    if (Date.now() - counters.lastRefreshAt >= staleMs) {
      runRefresh(false)
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  return () => {
    disposed = true
    clearTimer()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }
}

/**
 * Keeps the global collection status badge in sync without idle polling:
 * - Fetches once on mount.
 * - Polls every 8s (capped) only while `overallStatus === 'collecting'` and the tab is visible.
 * - Refreshes on tab return when collecting or when the last check is stale.
 */
export function useCollectionStatusAutoRefresh(): void {
  const overallStatus = useCollectionStatusStore((state) => state.status?.overallStatus ?? null)
  const countersRef = useRef<RefreshCounters>({ lastRefreshAt: 0, pollAttempts: 0 })

  useEffect(() => {
    countersRef.current.lastRefreshAt = Date.now()
    void Promise.resolve(refreshGlobalCollectionStatus())
  }, [])

  useEffect(
    () => startCollectionStatusAutoRefresh(overallStatus, countersRef.current),
    [overallStatus]
  )
}
