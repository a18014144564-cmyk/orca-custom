import { useEffect, useMemo, useRef } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  areDispatchSyncPayloadsEqual,
  extractDispatchSyncPayload,
  mergeDispatchSyncPayloads,
  type DispatchSyncPayload
} from '../../../../shared/dispatch/dispatch-sync'
import { subscribeDispatchSentMarksLocalMutation } from '../../../../shared/dispatch/dispatch-sent-marks'
import {
  applyMergedDispatchPayload,
  getDispatchState,
  migrateDispatchHostIdentities,
  setDispatchSyncError,
  subscribeDispatchLocalMutation
} from './dispatch-model'
import { ensureLocalDispatchHostId, readDesktopDispatchPeers } from './dispatch-host-identity'

const SYNC_DEBOUNCE_MS = 600
const SYNC_INTERVAL_MS = 30_000

async function syncOnce(targets: readonly RuntimeClientTarget[]): Promise<void> {
  if (targets.length === 0) {
    return
  }
  const localId = await ensureLocalDispatchHostId()
  migrateDispatchHostIdentities(localId, readDesktopDispatchPeers())

  let merged = extractDispatchSyncPayload(getDispatchState())
  const replies: { target: RuntimeClientTarget; payload: DispatchSyncPayload }[] = []
  let lastError: string | null = null
  let okCount = 0

  await Promise.all(
    targets.map(async (target) => {
      try {
        const reply = await callRuntimeRpc<DispatchSyncPayload>(
          target,
          'dispatch.merge',
          { state: merged },
          { background: true }
        )
        okCount += 1
        replies.push({ target, payload: reply })
        merged = mergeDispatchSyncPayloads(merged, reply)
      } catch (err) {
        lastError = err instanceof Error ? err.message : '同步请求失败'
      }
    })
  )

  if (okCount > 0) {
    applyMergedDispatchPayload(merged)
    setDispatchSyncError(lastError && replies.length === 0 ? lastError : null)
  } else if (lastError) {
    setDispatchSyncError(lastError)
  }

  // Push the converged state back to any host whose reply was behind another peer.
  const pushTargets = replies.filter((r) => !areDispatchSyncPayloadsEqual(r.payload, merged))
  await Promise.all(
    pushTargets.map(async ({ target }) => {
      try {
        await callRuntimeRpc<DispatchSyncPayload>(
          target,
          'dispatch.merge',
          { state: merged },
          { background: true }
        )
      } catch (err) {
        setDispatchSyncError(err instanceof Error ? err.message : '同步回写失败')
      }
    })
  )
}

export function useDispatchSync(): void {
  const runtimeEnvironments = useAppStoreKey('runtimeEnvironments')
  const runtimeStatusByEnvironmentId = useRuntimeStatusByEnvironmentId()
  const targetsRef = useRef<RuntimeClientTarget[]>([{ kind: 'local' }])
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef(false)
  const dirtyRef = useRef(false)
  const runRef = useRef<(() => void) | null>(null)

  const syncTargetsKey = useMemo(
    () =>
      runtimeEnvironments
        .map((env) => {
          const entry = runtimeStatusByEnvironmentId.get(env.id)
          const ready = entry?.status ? '1' : '0'
          const gen = entry?.connectionGeneration ?? 0
          const epoch = entry?.hostContactEpoch ?? 0
          return `${env.id}:${ready}:${gen}:${epoch}`
        })
        .sort()
        .join('|'),
    [runtimeEnvironments, runtimeStatusByEnvironmentId]
  )

  useEffect(() => {
    targetsRef.current = [
      { kind: 'local' },
      ...runtimeEnvironments.map((env) => ({ kind: 'environment' as const, environmentId: env.id }))
    ]
  }, [runtimeEnvironments])

  useEffect(() => {
    if (syncTargetsKey) {
      runRef.current?.()
    }
  }, [syncTargetsKey])

  useEffect(() => {
    let disposed = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null

    const clearPoll = () => {
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = null
      }
    }

    const scheduleNextPoll = () => {
      if (pollTimer) {
        clearTimeout(pollTimer)
      }
      if (disposed || document.visibilityState === 'hidden') {
        pollTimer = null
        return
      }
      pollTimer = setTimeout(() => {
        void run()
      }, SYNC_INTERVAL_MS)
    }

    const finishRun = () => {
      inFlightRef.current = false
      if (dirtyRef.current && !disposed) {
        dirtyRef.current = false
        void run()
      } else {
        scheduleNextPoll()
      }
    }

    const run = async () => {
      if (disposed) {
        return
      }
      if (inFlightRef.current) {
        dirtyRef.current = true
        return
      }
      inFlightRef.current = true
      await syncOnce(targetsRef.current).catch((err) => {
        setDispatchSyncError(err instanceof Error ? err.message : '同步失败')
      })
      finishRun()
    }

    const schedule = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
      timerRef.current = setTimeout(() => {
        void run()
      }, SYNC_DEBOUNCE_MS)
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearPoll()
      } else {
        void run()
      }
    }

    runRef.current = () => {
      void run()
    }
    void run()
    const unsubscribe = subscribeDispatchLocalMutation(schedule)
    const unsubscribeMarks = subscribeDispatchSentMarksLocalMutation(schedule)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      disposed = true
      runRef.current = null
      unsubscribe()
      unsubscribeMarks()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = null
      }
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])
}
