import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  StructuredSessionOpenSource,
  StructuredSessionOpenTarget
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import { isBotGroupMemberSession } from '../../../../../shared/bots/bot-group'
import { delayUnlessAborted } from '../../../../../shared/concurrency/abort-aware-delay'
import { localStructuredSessionGeneration } from '@/runtime/local-structured-session-tabs-sync/inventory-generation-fence'
import { readLocalWorktreeTabs } from '@/runtime/local-structured-session-tabs-sync/inventory-refresh'
import { nextReceivedSessionTabsFrame } from '@/runtime/web-session-tabs-sync/state'
import { framesDrawWorkspace } from '@/runtime/workspace-layout/frames/workspace-layout-frame-drawn-workspaces'
import { isServerFrameDrawnWorkspace } from '@/runtime/web-session-tabs-sync/frame-drawn/frame-drawn-server-workspace-set'
import { findStructuredAgentSessionTab } from '../structured-agent-session-tab-activation'
import { useAppStore } from '@/store/index'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { historyOpenConnectionFence } from './chat-open-still-wanted'
import type { StructuredSessionOpenAdapterDeps } from './open-existing-structured-session'
import {
  refreshPairedStructuredSessionTab,
  STRUCTURED_SESSION_RESTORE_TIMEOUT_MS,
  structuredSessionPartyRequest
} from './structured-session-restore'

export function historyTabsDrawnByFrames(owner: RuntimeClientTarget, worktreeId: string): boolean {
  return owner.kind === 'local'
    ? framesDrawWorkspace(useAppStore.getState())(worktreeId)
    : isServerFrameDrawnWorkspace(owner.environmentId, worktreeId)
}

export async function refreshSessionInventory(
  deps: StructuredSessionOpenAdapterDeps,
  target: StructuredSessionOpenTarget,
  owner: RuntimeClientTarget,
  kind: StructuredSessionOpenSource['kind'],
  minimumReceivedFrame?: number
): Promise<void> {
  const read = { current: deps.current, signal: deps.signal, minimumReceivedFrame }
  const hasTab = () => deps.tabs(target, owner).some((tab) => tab.sessionId === target.sessionId)
  if (kind === 'history' && hasTab()) {
    return
  }
  const drawn = () => historyTabsDrawnByFrames(owner, target.worktreeId)
  if (kind !== 'history' || (owner.kind === 'local' && !drawn())) {
    await deps.refresh(target, owner, read)
    return
  }
  const arrived = new AbortController()
  const signal = deps.signal ? AbortSignal.any([deps.signal, arrived.signal]) : arrived.signal
  const deadline = Date.now() + STRUCTURED_SESSION_RESTORE_TIMEOUT_MS
  const wantsTab = () => !signal.aborted && deps.current?.() !== false && !hasTab()
  let frame = minimumReceivedFrame
  const unsubscribe = subscribeAppStoreKeys(['unifiedTabsByWorktree'], () => {
    if (!wantsTab()) {
      arrived.abort()
    }
  })
  try {
    if (frame === undefined) {
      if (wantsTab() && !drawn()) {
        await deps.refresh(target, owner, { ...read, signal })
      }
      return
    }
    while (wantsTab() && Date.now() < deadline) {
      if (!drawn()) {
        try {
          await deps.refresh(target, owner, {
            ...read,
            signal,
            minimumReceivedFrame: frame,
            timeoutMs: Math.min(1_250, deadline - Date.now())
          })
        } catch {
          if (!wantsTab()) {
            return
          }
        }
        frame = nextReceivedSessionTabsFrame()
      }
      if (wantsTab()) {
        await delayUnlessAborted(Math.max(0, Math.min(120, deadline - Date.now())), signal)
      }
    }
  } finally {
    unsubscribe()
  }
}

type PendingRead = {
  matches: (owner: RuntimeClientTarget, workspaceId: string, sessionId: string) => boolean
  location?: ReturnType<ReturnType<typeof structuredSessionPartyRequest>>
  localTabs?: ReturnType<typeof readLocalWorktreeTabs>
}

let pending: PendingRead | undefined

/** A press can turn into a drag. Share only in-flight reads and never reveal or apply tabs here. */
export function preloadHistoryChat(
  owner: RuntimeClientTarget,
  workspaceId: string,
  sessionId: string
): void {
  const address = `orca_session_id:${sessionId}`
  if (
    isBotGroupMemberSession(sessionId) ||
    pending?.matches(owner, workspaceId, sessionId) ||
    findStructuredAgentSessionTab(useAppStore.getState().unifiedTabsByWorktree, {
      workspaceId,
      sessionId,
      target: owner
    })
  ) {
    return
  }
  const drawn = historyTabsDrawnByFrames(owner, workspaceId)
  const generation = localStructuredSessionGeneration()
  const connected = historyOpenConnectionFence(
    { kind: 'history', structuredSession: { sessionId, workspaceId } },
    owner
  )
  const lookup = structuredSessionPartyRequest(owner, 'orchestration.partyLocation')
  const read: PendingRead = {
    matches: (target, workspace, id) =>
      workspace === workspaceId &&
      id === sessionId &&
      (owner.kind === 'local'
        ? target.kind === 'local' && generation === localStructuredSessionGeneration()
        : target.kind === 'environment' &&
          owner.environmentId === target.environmentId &&
          connected()),
    location: lookup(address, []),
    localTabs: owner.kind === 'local' && !drawn ? readLocalWorktreeTabs(workspaceId) : undefined
  }
  pending = read
  const finished = (field: 'location' | 'localTabs') => () => {
    if (pending !== read) {
      return
    }
    delete read[field]
    if (!read.location && !read.localTabs) {
      pending = undefined
    }
  }
  void read.location?.then(finished('location'), finished('location'))
  void read.localTabs?.then(finished('localTabs'), finished('localTabs'))
  if (owner.kind === 'environment' && !drawn) {
    void refreshPairedStructuredSessionTab(owner.environmentId, workspaceId, sessionId, {
      prefetchOnly: true,
      current: connected
    }).catch(() => undefined)
  }
}

export function takeHistoryChatRead(
  owner: RuntimeClientTarget,
  workspaceId: string,
  sessionId: string
) {
  if (!pending?.matches(owner, workspaceId, sessionId)) {
    return undefined
  }
  const read = pending
  pending = undefined
  return read
}
