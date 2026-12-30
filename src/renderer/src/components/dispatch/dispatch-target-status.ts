import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import {
  resolveDesktopDispatchHost,
  type DispatchPeerIdentity
} from '../../../../shared/dispatch/dispatch-host-route'
import { upgradeDispatchWindowLabel } from '../../../../shared/dispatch/dispatch-session-binding'
import {
  agentTurnEndedUncleanly,
  type AgentMainAgentVerdictSource
} from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { AgentStatusState } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../../shared/agent-session/view/chat-pane-address'
import {
  isDispatchWindowDoneSeen,
  markDispatchWindowDoneSeen
} from '../../../../shared/dispatch/dispatch-seen-windows'
import {
  hasLiveDispatchChildWork,
  resolveDispatchLiveWindowStatus,
  type DispatchChatBotItemState
} from '../../../../shared/dispatch/dispatch-window-sync'
import type { DispatchTask, DispatchWindowRef } from './dispatch-model'
import { extractOrcaSessionId, type DispatchTargetHost } from './dispatch-target-types'

type DesktopLiveStatusLike = {
  state?: string
  stateStartedAt?: number
  updatedAt?: number
  interrupted?: boolean
  sessionBoundary?: boolean
  mainAgent?: AgentMainAgentVerdictSource['mainAgent']
  parentPaneKey?: string | null
  children?: readonly { state?: string }[]
  subagents?: readonly { state?: string }[]
  orchestration?: { parentPaneKey?: string | null }
}

/** Marks a Dispatch sub-window as seen locally and acknowledges its pane in Orca so `done` becomes `idle`. */
export function acknowledgeDesktopDispatchWindow(win: DispatchWindowRef | null | undefined): void {
  if (!win) {
    return
  }
  const paneKeys: string[] = []
  const pushKey = (key: string | null | undefined) => {
    if (key && !paneKeys.includes(key)) {
      paneKeys.push(key)
    }
  }
  pushKey(win.paneKey)
  if (win.orcaSessionId) {
    pushKey(chatPaneKey(win.orcaSessionId))
  }
  if (win.botSessionId) {
    pushKey(chatPaneKey(win.botSessionId))
  }
  const statusMap = useAppStore.getState().agentStatusByPaneKey
  let turnStartedAt = 0
  for (const key of paneKeys) {
    const entry = statusMap.get(key)
    if (entry?.stateStartedAt && entry.stateStartedAt > turnStartedAt) {
      turnStartedAt = entry.stateStartedAt
    }
  }
  markDispatchWindowDoneSeen(win, turnStartedAt)
  if (paneKeys.length > 0) {
    appStoreActions.acknowledgeAgents(paneKeys, undefined, 'explicit')
  }
}

export function collectLiveWindowsByHost(
  hosts: readonly DispatchTargetHost[],
  runtimeEnvironments: readonly {
    id: string
    name: string
    installationId?: string | null
    runtimeId?: string | null
  }[],
  runtimeStatusByEnvironmentId: ReadonlyMap<string, { status?: unknown }>,
  allThreads?: readonly AgentPaneThread[]
) {
  const panesByHost = new Map<string, Set<string>>([[LOCAL_EXECUTION_HOST_ID, new Set()]])
  const sessionsByHost = new Map<string, Set<string>>([[LOCAL_EXECUTION_HOST_ID, new Set()]])
  const titlesByPaneKey = new Map<string, string>()
  const titlesBySessionId = new Map<string, string>()
  const unreadByPaneKey = new Map<string, boolean>()
  const unreadBySessionId = new Map<string, boolean>()
  const peers: DispatchPeerIdentity[] = runtimeEnvironments.map((env) => {
    if (runtimeStatusByEnvironmentId.get(env.id)?.status) {
      panesByHost.set(`runtime:${env.id}`, new Set())
      sessionsByHost.set(`runtime:${env.id}`, new Set())
    }
    return {
      id: env.id,
      name: env.name,
      installationId: env.installationId ?? null,
      runtimeId: env.runtimeId ?? null
    }
  })
  for (const host of hosts) {
    const panes = panesByHost.get(host.id)
    const sessions = sessionsByHost.get(host.id)
    for (const proj of host.projects) {
      for (const wt of proj.worktrees) {
        for (const win of wt.windows) {
          if (win.paneKey) {
            panes?.add(win.paneKey)
            void (win.title && titlesByPaneKey.set(win.paneKey, win.title))
          }
          if (win.orcaSessionId) {
            sessions?.add(win.orcaSessionId)
            void (win.title && titlesBySessionId.set(win.orcaSessionId, win.title))
          }
        }
      }
    }
  }
  for (const thread of allThreads ?? []) {
    const sid =
      extractOrcaSessionId(thread.tab.id, thread.paneEntry ?? undefined) ??
      extractOrcaSessionId(thread.tab.id, thread.currentAgentEntry ?? undefined)
    unreadByPaneKey.set(thread.paneKey, Boolean(thread.unread))
    if (sid) {
      unreadBySessionId.set(sid, Boolean(thread.unread))
    }
    const title = thread.paneTitle?.trim() || thread.tab.title?.trim()
    if (!title) {
      continue
    }
    titlesByPaneKey.set(thread.paneKey, title)
    if (sid) {
      titlesBySessionId.set(sid, title)
    }
  }
  return {
    panesByHost,
    sessionsByHost,
    titlesByPaneKey,
    titlesBySessionId,
    unreadByPaneKey,
    unreadBySessionId,
    peers
  }
}

export function applyLiveStatusesToTasks(args: {
  tasks: DispatchTask[]
  activeTaskId: string | null
  localRuntimeId: string | null
  agentStatusByPaneKey: ReadonlyMap<string, DesktopLiveStatusLike>
  acknowledgedAgentsByPaneKey?: Readonly<Record<string, number>>
  live: ReturnType<typeof collectLiveWindowsByHost>
  botItemStateBySession?: ReadonlyMap<string, DispatchChatBotItemState>
}): DispatchTask[] | null {
  if (args.tasks.length === 0) {
    return null
  }
  const {
    peers,
    panesByHost,
    sessionsByHost,
    titlesByPaneKey,
    titlesBySessionId,
    unreadByPaneKey,
    unreadBySessionId
  } = args.live
  const childRunningByParent = new Set<string>()
  const childWaitingByParent = new Set<string>()
  for (const entry of args.agentStatusByPaneKey.values()) {
    const parent = entry.parentPaneKey || entry.orchestration?.parentPaneKey
    if (!parent) {
      continue
    }
    if (entry.state === 'working' || entry.state === 'monitoring') {
      childRunningByParent.add(parent)
    } else if (
      entry.state === 'waiting' ||
      entry.state === 'blocked' ||
      entry.state === 'permission'
    ) {
      childWaitingByParent.add(parent)
    }
  }
  let changed = false
  const nextTasks = args.tasks.map((task) => {
    let taskChanged = false
    let becameAttention = false
    const nextWindows = task.windows.map((win) => {
      if (!win.paneKey && !win.orcaSessionId) {
        return win
      }
      const resolved = resolveDesktopDispatchHost(
        win.hostRuntimeId,
        args.localRuntimeId,
        peers,
        win.hostLabel
      )
      if (resolved.kind === 'unresolved') {
        return win
      }
      const sid =
        win.orcaSessionId ||
        win.botSessionId ||
        (win.paneKey ? chatPaneKeySessionId(win.paneKey) : null)
      const entry =
        (win.paneKey ? args.agentStatusByPaneKey.get(win.paneKey) : undefined) ??
        (sid ? args.agentStatusByPaneKey.get(chatPaneKey(sid)) : undefined)
      const hostId = resolved.kind === 'local' ? LOCAL_EXECUTION_HOST_ID : resolved.hostId
      const hostPanes = panesByHost.get(hostId)
      const isLive =
        Boolean(entry) ||
        Boolean(win.paneKey && hostPanes?.has(win.paneKey)) ||
        Boolean(win.orcaSessionId && sessionsByHost.get(hostId)?.has(win.orcaSessionId))
      const nextClosed = win.kind === 'project' && Boolean(hostPanes) && !isLive ? true : undefined
      const childWork = hasLiveDispatchChildWork(entry?.children, entry?.subagents)
      const hasRunningWorkers =
        childWork.running || Boolean(win.paneKey && childRunningByParent.has(win.paneKey))
      const hasWaitingWorkers =
        childWork.waiting || Boolean(win.paneKey && childWaitingByParent.has(win.paneKey))
      const botItemState = sid ? args.botItemStateBySession?.get(sid) : undefined
      const unread =
        (win.paneKey ? unreadByPaneKey.get(win.paneKey) : undefined) ??
        (sid ? unreadBySessionId.get(sid) : undefined) ??
        null
      const ackMap = args.acknowledgedAgentsByPaneKey
      const ackAt = Math.max(
        win.paneKey ? (ackMap?.[win.paneKey] ?? 0) : 0,
        sid ? (ackMap?.[chatPaneKey(sid)] ?? 0) : 0
      )
      const turnStartedAt = entry?.stateStartedAt ?? null
      const ackCoversEntry =
        ackAt > 0 &&
        (turnStartedAt
          ? ackAt >= turnStartedAt
          : entry?.updatedAt
            ? ackAt >= entry.updatedAt
            : true)
      const seenDone = isDispatchWindowDoneSeen(win, turnStartedAt) || ackCoversEntry
      const uncleanEnd = Boolean(
        entry &&
        entry.state === 'done' &&
        (entry.interrupted === true ||
          agentTurnEndedUncleanly({
            state: entry.state as AgentStatusState,
            interrupted: entry.interrupted,
            mainAgent: entry.mainAgent
          }))
      )
      const nextStatus =
        entry || hasRunningWorkers || hasWaitingWorkers || botItemState
          ? resolveDispatchLiveWindowStatus({
              rawState: entry?.state,
              hasRunningWorkers,
              hasWaitingWorkers,
              unread: seenDone ? false : unread,
              botItemState,
              uncleanEnd,
              sessionBoundary: entry?.sessionBoundary
            })
          : nextClosed
            ? 'idle'
            : win.status === 'done' && (seenDone || unread === false)
              ? 'idle'
              : win.status
      const liveTitle =
        (win.paneKey ? titlesByPaneKey.get(win.paneKey) : undefined) ??
        (win.orcaSessionId ? titlesBySessionId.get(win.orcaSessionId) : undefined)
      const nextLabel = upgradeDispatchWindowLabel(win, liveTitle)
      if (
        nextStatus === win.status &&
        Boolean(nextClosed) === Boolean(win.closed) &&
        nextLabel === win.label
      ) {
        return win
      }
      taskChanged = true
      if (!nextClosed && (nextStatus === 'waiting' || nextStatus === 'done')) {
        becameAttention = true
      }
      return { ...win, status: nextStatus, closed: nextClosed, label: nextLabel }
    })
    if (!taskChanged) {
      return task
    }
    changed = true
    return {
      ...task,
      windows: nextWindows,
      unread: task.unread || (becameAttention && task.id !== args.activeTaskId)
    }
  })
  return changed ? nextTasks : null
}
