import { useEffect, useMemo, useState } from 'react'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../../src/shared/agent-session/view/chat-pane-address'
import type { ExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import type {
  DispatchTask,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  classifyDispatchBotItemsBySession,
  type DispatchChatBotItemState
} from '../../../../src/shared/dispatch/dispatch-window-sync'
import {
  markDispatchWindowDoneSeen,
  useDispatchSeenWindowsVersion
} from '../../../../src/shared/dispatch/dispatch-seen-windows'
import { sendAgentActivity } from '../../agents/use-agent-activity-writes'
import { readBotItems } from '../../bots/items/bot-item-operations'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers } from './mobile-dispatch-actions'
import { enrichMobileDispatchTasksWithLiveAgents } from './mobile-dispatch-picker-options'
import {
  clearDispatchGeminiReplyReady,
  enrichTasksWithGeminiLiveState,
  useDispatchGeminiLiveVersion
} from '../../../../src/shared/dispatch/dispatch-gemini-live-state'
import {
  getMobileDispatchState,
  selectMobileDispatchTask,
  updateMobileDispatchTask
} from './mobile-dispatch-store'

export function selectMobileTaskWithRead(args: {
  data: MobileHomeData
  taskId: string
  wideLayout?: boolean
  phonePane: 'gemini' | 'chat'
  windowIndex?: number
}): void {
  selectMobileDispatchTask(args.taskId)
  const target = getMobileDispatchState().tasks.find((item) => item.id === args.taskId)
  if (args.windowIndex !== undefined) {
    acknowledgeMobileDispatchWindow(args.data, target?.windows[args.windowIndex] ?? null)
    if (args.wideLayout) {
      clearDispatchGeminiReplyReady(args.taskId)
    }
    updateMobileDispatchTask(args.taskId, (prev) => ({
      ...prev,
      activeWindowIndex: args.windowIndex!
    }))
    return
  }
  const activeWin = target
    ? (target.windows[target.activeWindowIndex] ?? target.windows[0] ?? null)
    : null
  if (args.wideLayout || args.phonePane === 'gemini') {
    clearDispatchGeminiReplyReady(args.taskId)
  }
  if (args.wideLayout || args.phonePane === 'chat') {
    acknowledgeMobileDispatchWindow(args.data, activeWin)
  }
}

/** Marks a Mobile Dispatch window as seen locally and sends `agentActivity.setRead` to its host. */
export function acknowledgeMobileDispatchWindow(
  data: MobileHomeData,
  win: DispatchWindowRef | null | undefined
): void {
  if (!win) {
    return
  }
  const sid =
    win.orcaSessionId ||
    win.botSessionId ||
    (win.paneKey ? chatPaneKeySessionId(win.paneKey) : null)
  let matchedHostId: string | null = null
  let matchedPaneKey: string | null = win.paneKey ?? (sid ? chatPaneKey(sid) : null)
  let matchedExecHostId: ExecutionHostId | undefined
  let stateStartedAt = 0
  for (const [hostId, info] of Object.entries(data.worktreeInfo)) {
    for (const entry of info.agents ?? []) {
      const entrySid = entry.agent.orcaSessionId || chatPaneKeySessionId(entry.agent.paneKey)
      if ((win.paneKey && entry.agent.paneKey === win.paneKey) || (sid && entrySid === sid)) {
        matchedHostId = hostId
        matchedPaneKey = entry.agent.paneKey
        matchedExecHostId = entry.executionHost?.id
        stateStartedAt =
          typeof entry.agent.stateStartedAt === 'number' ? entry.agent.stateStartedAt : 0
        break
      }
    }
    if (matchedHostId) {
      break
    }
  }
  markDispatchWindowDoneSeen(win, stateStartedAt)
  if (!matchedPaneKey) {
    return
  }
  const targetHostId =
    matchedHostId ??
    (() => {
      const resolved = resolveMobileDispatchHost(
        win.hostRuntimeId,
        readMobileDispatchPeers(data),
        win.hostLabel
      )
      return resolved.kind === 'peer' ? resolved.hostId : null
    })()
  const client = targetHostId
    ? data.allClients.find((c) => c.hostId === targetHostId)?.client
    : undefined
  if (!client) {
    return
  }
  const scoped = matchedExecHostId
    ? scopeRpcClientToExecutionHost(client, matchedExecHostId)
    : client
  const upToTimestamp = Math.max(Date.now(), stateStartedAt)
  void sendAgentActivity(scoped, [matchedPaneKey], { unread: false }, { upToTimestamp }).catch(
    () => undefined
  )
}

/** Tracks open BotItem states per bound Dispatch chat session on Mobile so unfinished Bot work never shows `done`. */
export function useMobileDispatchBotItemStates(
  data: MobileHomeData,
  tasks: readonly DispatchTask[],
  active: boolean
): ReadonlyMap<string, DispatchChatBotItemState> {
  const [stateBySession, setStateBySession] = useState<
    ReadonlyMap<string, DispatchChatBotItemState>
  >(() => new Map())

  const scopes = useMemo(() => {
    const peers = readMobileDispatchPeers(data)
    const grouped = new Map<string, { hostId: string; botId: string; chatIds: Set<string> }>()
    for (const task of tasks) {
      for (const win of task.windows) {
        if (win.closed || win.kind !== 'bot' || !win.botId) {
          continue
        }
        const sid =
          win.orcaSessionId ||
          win.botSessionId ||
          (win.paneKey ? chatPaneKeySessionId(win.paneKey) : null)
        if (!sid) {
          continue
        }
        const resolved = resolveMobileDispatchHost(win.hostRuntimeId, peers, win.hostLabel)
        if (resolved.kind === 'unresolved') {
          continue
        }
        const key = `${resolved.hostId}:${win.botId}`
        const entry = grouped.get(key) ?? {
          hostId: resolved.hostId,
          botId: win.botId,
          chatIds: new Set<string>()
        }
        entry.chatIds.add(sid)
        grouped.set(key, entry)
      }
    }
    return Array.from(grouped.values()).map((g) => ({
      hostId: g.hostId,
      botId: g.botId,
      chatIds: Array.from(g.chatIds).sort()
    }))
  }, [data, tasks])

  const scopeSig = useMemo(
    () => scopes.map((s) => `${s.hostId}:${s.botId}:${s.chatIds.join(',')}`).join('|'),
    [scopes]
  )

  useEffect(() => {
    if (!active || scopes.length === 0) {
      return undefined
    }
    let disposed = false
    const refresh = async () => {
      const merged = new Map<string, DispatchChatBotItemState>()
      await Promise.all(
        scopes.map(async ({ hostId, botId, chatIds }) => {
          const client = data.allClients.find((c) => c.hostId === hostId)?.client
          if (!client) {
            return
          }
          const res = await readBotItems(client, botId, { chatIds })
          if (res.kind !== 'read') {
            return
          }
          const partial = classifyDispatchBotItemsBySession(res.value.items)
          for (const [sid, status] of partial.entries()) {
            merged.set(sid, status)
          }
        })
      )
      if (!disposed) {
        setStateBySession(merged)
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 8000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [active, data.allClients, scopeSig, scopes])

  return stateBySession
}

export function useMobileDispatchLiveTasks(
  data: MobileHomeData,
  tasks: readonly DispatchTask[],
  active: boolean
): DispatchTask[] {
  const botItemStateBySession = useMobileDispatchBotItemStates(data, tasks, active)
  const geminiLiveVersion = useDispatchGeminiLiveVersion()
  const seenWindowsVersion = useDispatchSeenWindowsVersion()
  return useMemo(() => {
    void seenWindowsVersion
    return enrichTasksWithGeminiLiveState(
      enrichMobileDispatchTasksWithLiveAgents(
        tasks,
        data.worktreeInfo,
        data.hostStates,
        readMobileDispatchPeers(data),
        data.runningBotRows,
        botItemStateBySession
      ),
      geminiLiveVersion
    )
  }, [botItemStateBySession, data, geminiLiveVersion, seenWindowsVersion, tasks])
}
