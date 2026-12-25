import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { DispatchPeerIdentity } from '../../../../shared/dispatch/dispatch-host-route'

let cachedLocalRuntimeId: string | null = null
let pendingFetch: Promise<string | null> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function getCachedLocalDispatchHostId(): string | null {
  return cachedLocalRuntimeId
}

export function useLocalDispatchHostId(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getCachedLocalDispatchHostId,
    getCachedLocalDispatchHostId
  )
}

type StatusGetIdentityReply = {
  runtimeId?: string
  hostDescriptor?: { installationId?: string }
}

/** Fetches this desktop's persistent installationId (falling back to runtimeId) once. */
export function ensureLocalDispatchHostId(): Promise<string | null> {
  if (cachedLocalRuntimeId) {
    return Promise.resolve(cachedLocalRuntimeId)
  }
  pendingFetch ??= callRuntimeRpc<StatusGetIdentityReply>(
    { kind: 'local' },
    'status.get',
    {},
    { background: true }
  )
    .then((reply) => {
      const id = reply.hostDescriptor?.installationId || reply.runtimeId || null
      if (id) {
        cachedLocalRuntimeId = id
        emit()
      }
      return id
    })
    .catch(() => null)
    .finally(() => {
      pendingFetch = null
    })
  return pendingFetch
}

export function readDesktopDispatchPeers(): DispatchPeerIdentity[] {
  const state = useAppStore.getState()
  return state.runtimeEnvironments.map((env) => ({
    id: env.id,
    name: env.name,
    installationId: env.installationId ?? null,
    runtimeId: env.runtimeId ?? null
  }))
}
