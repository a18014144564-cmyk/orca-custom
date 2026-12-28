import { useEffect, useRef } from 'react'
import {
  areDispatchSyncPayloadsEqual,
  extractDispatchSyncPayload,
  mergeDispatchSyncPayloads,
  sanitizeDispatchSyncPayload,
  type DispatchSyncPayload
} from '../../../../src/shared/dispatch/dispatch-sync'
import {
  migrateLegacyWindowHostRuntimeId,
  type DispatchPeerIdentity
} from '../../../../src/shared/dispatch/dispatch-host-route'
import { subscribeDispatchSentMarksLocalMutation } from '../../../../src/shared/dispatch/dispatch-sent-marks'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  applyMergedMobileDispatchPayload,
  getCachedMobileHostRuntimeId,
  getMobileDispatchState,
  hydrateMobileDispatchStore,
  notifyMobileDispatchLocalMutation,
  setCachedMobileHostRuntimeId,
  setMobileDispatchSyncError,
  subscribeMobileDispatchLocalMutation,
  updateMobileDispatchState
} from './mobile-dispatch-store'

function migrateMobileDispatchHostIdentities(peers: readonly DispatchPeerIdentity[]): boolean {
  let anyChanged = false
  updateMobileDispatchState((prev) => {
    const nextTasks = prev.tasks.map((task) => {
      let taskChanged = false
      const nextWindows = task.windows.map((win) => {
        const res = migrateLegacyWindowHostRuntimeId(win, null, peers)
        if (res.changed) {
          taskChanged = true
        }
        return res.window
      })
      if (!taskChanged) {
        return task
      }
      anyChanged = true
      return { ...task, windows: nextWindows }
    })
    return anyChanged ? { ...prev, tasks: nextTasks } : prev
  })
  if (anyChanged) {
    notifyMobileDispatchLocalMutation()
  }
  return anyChanged
}

const SYNC_DEBOUNCE_MS = 600
const SYNC_INTERVAL_MS = 30_000

type ClientEntry = { hostId: string; client: RpcClient }

async function ensureHostIdentities(
  entries: readonly ClientEntry[],
  data: MobileHomeData
): Promise<DispatchPeerIdentity[]> {
  await Promise.all(
    entries.map(async ({ hostId, client }) => {
      const profile = data.sortedHostCatalog.find((h) => h.id === hostId)
      if (profile?.lastKnownInstallationId) {
        setCachedMobileHostRuntimeId(hostId, profile.lastKnownInstallationId)
        return
      }
      if (getCachedMobileHostRuntimeId(hostId)) {
        return
      }
      try {
        const res = await client.sendRequest('status.get', {})
        if (res.ok && res.result && typeof res.result === 'object') {
          const desc = 'hostDescriptor' in res.result ? res.result.hostDescriptor : undefined
          const instId =
            desc &&
            typeof desc === 'object' &&
            'installationId' in desc &&
            typeof desc.installationId === 'string'
              ? desc.installationId
              : undefined
          const rtId =
            'runtimeId' in res.result && typeof res.result.runtimeId === 'string'
              ? res.result.runtimeId
              : undefined
          const id = instId || rtId
          if (id) {
            setCachedMobileHostRuntimeId(hostId, id)
          }
        }
      } catch {
        // Ignore transient status.get errors.
      }
    })
  )
  return data.sortedHostCatalog.map((h) => ({
    id: h.id,
    name: h.name,
    installationId: h.lastKnownInstallationId ?? getCachedMobileHostRuntimeId(h.id) ?? null,
    runtimeId: getCachedMobileHostRuntimeId(h.id) ?? null
  }))
}

async function syncClients(entries: readonly ClientEntry[], data: MobileHomeData): Promise<void> {
  if (entries.length === 0) {
    return
  }
  await hydrateMobileDispatchStore()
  const peers = await ensureHostIdentities(entries, data)
  migrateMobileDispatchHostIdentities(peers)

  let merged = extractDispatchSyncPayload(getMobileDispatchState())
  const replies: { client: RpcClient; payload: DispatchSyncPayload }[] = []
  let lastError: string | null = null
  let okCount = 0

  await Promise.all(
    entries.map(async ({ client }) => {
      try {
        const res = await client.sendRequest('dispatch.merge', { state: merged })
        if (res.ok && res.result) {
          okCount += 1
          const payload = sanitizeDispatchSyncPayload(res.result)
          replies.push({ client, payload })
          merged = mergeDispatchSyncPayloads(merged, payload)
        } else if (!res.ok) {
          lastError = res.error?.message || '同步失败'
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : '同步请求失败'
      }
    })
  )

  if (okCount > 0) {
    applyMergedMobileDispatchPayload(merged)
    setMobileDispatchSyncError(lastError && replies.length === 0 ? lastError : null)
  } else if (lastError) {
    setMobileDispatchSyncError(lastError)
  }

  const stale = replies.filter((r) => !areDispatchSyncPayloadsEqual(r.payload, merged))
  await Promise.all(
    stale.map(async ({ client }) => {
      try {
        await client.sendRequest('dispatch.merge', { state: merged })
      } catch (err) {
        setMobileDispatchSyncError(err instanceof Error ? err.message : '同步回写失败')
      }
    })
  )
}

export function useMobileDispatchSync(data: MobileHomeData): void {
  const dataRef = useRef(data)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef(false)
  const dirtyRef = useRef(false)
  const runRef = useRef<(() => void) | null>(null)

  dataRef.current = data
  const clientIdsKey = data.allClients
    .map((entry) => entry.hostId)
    .sort()
    .join('|')

  useEffect(() => {
    if (clientIdsKey) {
      runRef.current?.()
    }
  }, [clientIdsKey])

  useEffect(() => {
    const run = async () => {
      if (inFlightRef.current) {
        dirtyRef.current = true
        return
      }
      inFlightRef.current = true
      try {
        const entries = dataRef.current.allClients.map((entry) => ({
          hostId: entry.hostId,
          client: entry.client
        }))
        await syncClients(entries, dataRef.current)
      } finally {
        inFlightRef.current = false
        if (dirtyRef.current) {
          dirtyRef.current = false
          void run()
        }
      }
    }

    const schedule = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
      timerRef.current = setTimeout(() => {
        void run()
      }, SYNC_DEBOUNCE_MS)
    }

    runRef.current = () => {
      void run()
    }
    void run()
    const unsubscribe = subscribeMobileDispatchLocalMutation(schedule)
    const unsubscribeMarks = subscribeDispatchSentMarksLocalMutation(schedule)
    const interval = setInterval(() => {
      void run()
    }, SYNC_INTERVAL_MS)

    return () => {
      runRef.current = null
      unsubscribe()
      unsubscribeMarks()
      clearInterval(interval)
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])
}
