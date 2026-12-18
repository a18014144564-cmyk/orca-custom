import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isBotGroupMemberSession } from '../../../../../shared/bots/bot-group'
import { localStructuredSessionGeneration } from '@/runtime/local-structured-session-tabs-sync/inventory-generation-fence'
import { readLocalWorktreeTabs } from '@/runtime/local-structured-session-tabs-sync/inventory-refresh'
import { findStructuredAgentSessionTab } from '../structured-agent-session-tab-activation'
import { useAppStore } from '@/store/index'
import { historyOpenConnectionFence } from './chat-open-still-wanted'
import {
  historyTabsDrawnByFrames,
  refreshPairedStructuredSessionTab,
  structuredSessionPartyRequest
} from './structured-session-restore'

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
