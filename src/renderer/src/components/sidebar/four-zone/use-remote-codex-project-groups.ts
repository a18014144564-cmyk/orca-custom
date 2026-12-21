import { useEffect, useEffectEvent } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  getCodexProjectGroupsSnapshot,
  restoreRemoteCodexProjectGroups
} from './sidebar-codex-project-groups'

export function useRemoteCodexProjectGroups(hostIds: readonly ExecutionHostId[]): void {
  const readHostIds = useEffectEvent(() => hostIds)
  const hostIdsKey = hostIds.join('\u0000')
  useEffect(() => {
    const targets = readHostIds()
    const controller = new AbortController()
    const pending = new Set<string>()
    const refresh = (): void => {
      for (const hostId of targets) {
        if (
          !hostId.startsWith('runtime:') ||
          pending.has(hostId) ||
          getCodexProjectGroupsSnapshot().byHost[hostId]
        ) {
          continue
        }
        pending.add(hostId)
        void callRuntimeRpc<{ codexProjectGroups?: unknown }>(
          { kind: 'environment', environmentId: hostId.slice('runtime:'.length) },
          'worktree.ps',
          { limit: 1, afterSnapshotId: null },
          { background: true, signal: controller.signal }
        )
          .then((result) => {
            if (!controller.signal.aborted && result.codexProjectGroups !== undefined) {
              return restoreRemoteCodexProjectGroups(hostId, result.codexProjectGroups)
            }
            return undefined
          })
          .catch(() => undefined)
          .finally(() => pending.delete(hostId))
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [hostIdsKey])
}
