import { useAppStore } from '@/store'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import type { AppState } from '@/store/types'
import { getStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner'
import { findStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner-registry'
import { createStructuredSessionRetryNow } from '@/components/native-chat/session/structured/read/use-structured-agent-session-read'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../../../shared/agent-session/view/chat-pane-address'
import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'

const MAX_CONCURRENT_COMPLETED_PREWARMS = 2
const MAX_RETAINED_COMPLETED_OWNERS = 4
const COMPLETED_PREWARM_TIMEOUT_MS = 3_000
const COMPLETED_RETAIN_TTL_MS = 45_000
const INTENT_RETAIN_TTL_MS = 2_000
const INTENT_COOLDOWN_MS = 1_500

type PrewarmMode = 'completed' | 'intent'

type ActivePrewarm = {
  mode: PrewarmMode
  stop: () => void
}

type RetainedEntry = {
  release: () => void
  timer: ReturnType<typeof setTimeout>
}

const activePrewarms = new Map<string, ActivePrewarm>()
const retainedOwners = new Map<string, RetainedEntry>()
const lastPrewarmStamp = new Map<string, number>()

function resolveStructuredTarget(
  item: DesktopRunningWindowItem
): { key: string; sessionId: string; target: RuntimeClientTarget } | null {
  let sessionId: string | null = null
  let hostId = item.hostId
  if (item.thread) {
    sessionId = chatPaneKeySessionId(item.thread.paneKey)
    hostId = getWorktreeExecutionHostId(
      item.thread.worktree,
      item.thread.repo ?? undefined,
      LOCAL_EXECUTION_HOST_ID
    )
  } else if (item.bot?.chatSessionId) {
    sessionId = item.bot.chatSessionId
    hostId = item.bot.hostId
  }
  if (!sessionId) {
    return null
  }
  const target = structuredAgentSessionTargetForHost(hostId)
  if (!target) {
    return null
  }
  const key =
    target.kind === 'local' ? `local:${sessionId}` : `env:${target.environmentId}:${sessionId}`
  return { key, sessionId, target }
}

function releaseRetained(key: string): void {
  const entry = retainedOwners.get(key)
  if (!entry) {
    return
  }
  clearTimeout(entry.timer)
  retainedOwners.delete(key)
  entry.release()
}

function holdRetained(key: string, release: () => void, ttlMs: number): void {
  releaseRetained(key)
  while (retainedOwners.size >= MAX_RETAINED_COMPLETED_OWNERS) {
    const oldestKey = retainedOwners.keys().next().value
    if (!oldestKey) {
      break
    }
    releaseRetained(oldestKey)
  }
  const timer = setTimeout(() => releaseRetained(key), ttlMs)
  retainedOwners.set(key, { release, timer })
}

function activeCompletedCount(): number {
  let count = 0
  for (const entry of activePrewarms.values()) {
    if (entry.mode === 'completed') {
      count += 1
    }
  }
  return count
}

/**
 * Quietly catches up a background chat's read owner as soon as it finishes (`运行成功`) or
 * when the user starts pressing its card, so switching into it paints the latest reply immediately
 * instead of waiting for a cold/stale catch-up after the click.
 */
export function prewarmDesktopRunningItem(item: DesktopRunningWindowItem, mode: PrewarmMode): void {
  const resolved = resolveStructuredTarget(item)
  if (!resolved) {
    return
  }
  const { key, sessionId, target } = resolved
  if (activePrewarms.has(key)) {
    return
  }
  const now = Date.now()
  if (mode === 'intent') {
    const last = lastPrewarmStamp.get(key)
    if (last !== undefined && now - last < INTENT_COOLDOWN_MS) {
      return
    }
    lastPrewarmStamp.set(key, now)
  } else {
    if (activeCompletedCount() >= MAX_CONCURRENT_COMPLETED_PREWARMS) {
      return
    }
    if (lastPrewarmStamp.get(key) === item.lastActivityAt && item.lastActivityAt > 0) {
      return
    }
    lastPrewarmStamp.set(key, item.lastActivityAt || now)
  }

  const existing = findStructuredAgentSessionReadOwner(sessionId, target)
  if (existing?.getSnapshot().current) {
    return
  }

  const owner = existing ?? getStructuredAgentSessionReadOwner(sessionId, target)
  const retainRelease = owner.retain()
  holdRetained(
    key,
    retainRelease,
    mode === 'completed' ? COMPLETED_RETAIN_TTL_MS : INTENT_RETAIN_TTL_MS
  )

  let stopped = false
  let deactivate: (() => void) | null = null
  let unsubscribe: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const stop = (): void => {
    if (stopped) {
      return
    }
    stopped = true
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    unsubscribe?.()
    unsubscribe = null
    deactivate?.()
    deactivate = null
    activePrewarms.delete(key)
  }

  activePrewarms.set(key, { mode, stop })
  timer = setTimeout(stop, COMPLETED_PREWARM_TIMEOUT_MS)
  unsubscribe = owner.subscribe(() => {
    if (owner.getSnapshot().current) {
      stop()
    }
  })
  deactivate = owner.activate({
    getState: useAppStore.getState,
    showsReplyText: false,
    subscribeRetryNow: createStructuredSessionRetryNow(sessionId, target)
  })
  if (owner.getSnapshot().current) {
    stop()
  }
}

export function prewarmDesktopRunningItems(
  items: readonly DesktopRunningWindowItem[],
  mode: PrewarmMode
): void {
  for (const item of items) {
    prewarmDesktopRunningItem(item, mode)
  }
}

export function selectActiveRunningFrontPaneKey(
  state: Pick<
    AppState,
    | 'activeView'
    | 'activeWorkspaceKey'
    | 'activeWorktreeId'
    | 'activeGroupIdByWorktree'
    | 'groupsByWorktree'
    | 'unifiedTabsByWorktree'
  >
): string | null {
  const tab = selectFrontTab(state)
  if (!tab) {
    return null
  }
  return tab.contentType === 'agent-session' && tab.entityId ? chatPaneKey(tab.entityId) : tab.id
}

export function isDesktopRunningItemSelected(
  item: DesktopRunningWindowItem,
  selection: {
    activeGroupId: string | null
    activeFrontPaneKey: string | null
    activeWorktreeId: string | null
  }
): boolean {
  if (item.kind === 'team' && item.group) {
    return selection.activeGroupId === item.group.id
  }
  if (item.thread) {
    return (
      selection.activeGroupId === null &&
      (selection.activeFrontPaneKey !== null
        ? selection.activeFrontPaneKey === item.thread.paneKey ||
          selection.activeFrontPaneKey === item.thread.tab.id
        : selection.activeWorktreeId === item.thread.worktree.id && item.kind === 'project')
    )
  }
  return (
    item.kind === 'bot' &&
    Boolean(item.bot) &&
    selection.activeGroupId === null &&
    selection.activeWorktreeId === folderWorkspaceKey(item.bot!.folderWorkspaceId)
  )
}

export function formatDesktopRunningSummaryText(
  activeCount: number,
  idleCount: number,
  timeoutLabel: string
): string {
  if (activeCount > 0 && idleCount > 0) {
    return `${activeCount} 个运行中 · ${idleCount} 个最近活跃`
  }
  if (activeCount > 0) {
    return `${activeCount} 个窗口正在运行`
  }
  if (idleCount > 0) {
    return `${idleCount} 个最近聊过（${timeoutLabel === '常驻' ? '常驻' : `${timeoutLabel}后自动消失`}）`
  }
  return '全部设备当前均空闲'
}

export function resetDesktopRunningPrefetchForTests(): void {
  for (const entry of activePrewarms.values()) {
    entry.stop()
  }
  activePrewarms.clear()
  for (const key of retainedOwners.keys()) {
    releaseRetained(key)
  }
  lastPrewarmStamp.clear()
}
