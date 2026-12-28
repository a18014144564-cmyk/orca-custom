import { useEffect, useMemo, useState } from 'react'
import { chatPaneKeySessionId } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import type { DispatchTask } from '../../../../src/shared/dispatch/dispatch-model'
import {
  classifyDispatchBotItemsBySession,
  type DispatchChatBotItemState
} from '../../../../src/shared/dispatch/dispatch-window-sync'
import { readBotItems } from '../../bots/items/bot-item-operations'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers } from './mobile-dispatch-actions'
import { enrichMobileDispatchTasksWithLiveAgents } from './mobile-dispatch-picker-options'
import {
  enrichTasksWithGeminiLiveState,
  useDispatchGeminiLiveVersion
} from '../../../../src/shared/dispatch/dispatch-gemini-live-state'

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
  return useMemo(
    () =>
      enrichTasksWithGeminiLiveState(
        enrichMobileDispatchTasksWithLiveAgents(
          tasks,
          data.worktreeInfo,
          data.hostStates,
          readMobileDispatchPeers(data),
          data.runningBotRows,
          botItemStateBySession
        ),
        geminiLiveVersion
      ),
    [botItemStateBySession, data, geminiLiveVersion, tasks]
  )
}
