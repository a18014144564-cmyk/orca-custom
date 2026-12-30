import { useEffect, useMemo, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItemsListRead } from '../../../../shared/bots/bot-item-schema'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import { useDispatchSeenWindowsVersion } from '../../../../shared/dispatch/dispatch-seen-windows'
import {
  classifyDispatchBotItemsBySession,
  type DispatchChatBotItemState
} from '../../../../shared/dispatch/dispatch-window-sync'
import { useDispatchState, updateDispatchState } from './dispatch-model'
import { applyLiveStatusesToTasks, collectLiveWindowsByHost } from './dispatch-target-status'
import type { DispatchTargetHost } from './dispatch-target-types'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'

/** Tracks open BotItem states per bound Dispatch chat session on Desktop so unfinished Bot work never shows `done`. */
export function useDispatchBotItemStates(
  bots: readonly Bot[]
): ReadonlyMap<string, DispatchChatBotItemState> {
  const { tasks } = useDispatchState()
  const [stateBySession, setStateBySession] = useState<
    ReadonlyMap<string, DispatchChatBotItemState>
  >(() => new Map())

  const boundScopes = useMemo(() => {
    const byBotId = new Map<string, Set<string>>()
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
        const set = byBotId.get(win.botId) ?? new Set<string>()
        set.add(sid)
        byBotId.set(win.botId, set)
      }
    }
    return bots
      .filter((bot) => byBotId.has(bot.id))
      .map((bot) => ({ bot, chatIds: Array.from(byBotId.get(bot.id) ?? []).sort() }))
  }, [bots, tasks])

  const scopeSig = useMemo(
    () => boundScopes.map((s) => `${s.bot.hostId}:${s.bot.id}:${s.chatIds.join(',')}`).join('|'),
    [boundScopes]
  )

  useEffect(() => {
    if (boundScopes.length === 0) {
      setStateBySession((prev) => (prev.size === 0 ? prev : new Map()))
      return undefined
    }
    let disposed = false
    const refresh = async () => {
      const merged = new Map<string, DispatchChatBotItemState>()
      await Promise.all(
        boundScopes.map(async ({ bot, chatIds }) => {
          try {
            const read = await callBotRpc<BotItemsListRead>(bot, 'bots.items.owner.list', {
              botId: bot.id,
              chatIds,
              summary: true
            })
            const partial = classifyDispatchBotItemsBySession(read?.items ?? [])
            for (const [sid, status] of partial.entries()) {
              merged.set(sid, status)
            }
          } catch {
            // Ignore transient host disconnect.
          }
        })
      )
      if (!disposed) {
        setStateBySession(merged)
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 8000)
    const stops = boundScopes.map(({ bot }) =>
      onBotsChanged(() => void refresh(), bot.hostId, {
        botId: bot.id,
        kinds: ['items', 'workers']
      })
    )
    return () => {
      disposed = true
      clearInterval(timer)
      stops.forEach((stop) => stop())
    }
  }, [boundScopes, scopeSig])

  return stateBySession
}

export function useSyncDesktopDispatchStatuses(args: {
  bots: readonly Bot[]
  hosts: readonly DispatchTargetHost[]
  runtimeEnvironments: Parameters<typeof collectLiveWindowsByHost>[1]
  runtimeStatusByEnvironmentId: Parameters<typeof collectLiveWindowsByHost>[2]
  allThreads: readonly AgentPaneThread[]
  localRuntimeId: string | null
  agentStatusByPaneKey: Parameters<typeof applyLiveStatusesToTasks>[0]['agentStatusByPaneKey']
}): void {
  const {
    bots,
    hosts,
    runtimeEnvironments,
    runtimeStatusByEnvironmentId,
    allThreads,
    localRuntimeId,
    agentStatusByPaneKey
  } = args
  const botItemStateBySession = useDispatchBotItemStates(bots)
  const acknowledgedAgentsByPaneKey = useAppStoreKey('acknowledgedAgentsByPaneKey')
  const seenWindowsVersion = useDispatchSeenWindowsVersion()
  const live = useMemo(
    () =>
      collectLiveWindowsByHost(
        hosts,
        runtimeEnvironments,
        runtimeStatusByEnvironmentId,
        allThreads
      ),
    [allThreads, hosts, runtimeEnvironments, runtimeStatusByEnvironmentId]
  )
  useEffect(() => {
    void seenWindowsVersion
    updateDispatchState((prev) => {
      const next = applyLiveStatusesToTasks({
        tasks: prev.tasks,
        activeTaskId: prev.activeTaskId,
        localRuntimeId,
        agentStatusByPaneKey,
        acknowledgedAgentsByPaneKey,
        live,
        botItemStateBySession
      })
      return next ? { ...prev, tasks: next } : prev
    })
  }, [
    acknowledgedAgentsByPaneKey,
    agentStatusByPaneKey,
    botItemStateBySession,
    live,
    localRuntimeId,
    seenWindowsVersion
  ])
}
