import { useEffect, useMemo, useState } from 'react'
import { AppState } from 'react-native'
import {
  BOT_WORK_KINDS,
  botChangeConcerns,
  readBotChangeScope
} from '../../../../src/shared/bots/bot-change-scope'
import { chatRunningCount, chatWaitingCount } from '../../../../src/shared/bots/bot-chat-tree'
import {
  startBotChatTreeReads,
  type HostBotChatTrees,
  type WantedBotChatTree
} from '../../bots/chat-tree/bot-chat-tree-reads'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { HomeBotRow } from './home-bot-rows'

export type ChatWorkers = { count: number; waiting: boolean }

export function useRunningBotWorkers(
  rows: readonly HomeBotRow[],
  hosts: readonly { hostId: string; client: RpcClient | null }[],
  focused: boolean
) {
  const [trees, setTrees] = useState<HostBotChatTrees>(new Map())
  const [reads] = useState(() => startBotChatTreeReads(setTrees))
  useEffect(() => () => reads.stop(), [reads])
  useEffect(() => {
    if (!focused) {
      reads.stop()
      return
    }
    const wanted = new Map<string, WantedBotChatTree>()
    const clients = new Map(hosts.map((h) => [h.hostId, h.client]))
    for (const row of rows) {
      if (row.kind !== 'bot' || row.offline) {
        continue
      }
      const client = clients.get(row.pairedHostId)
      if (!client || client.getState() !== 'connected') {
        continue
      }
      const hostId = row.executionHost
      wanted.set(row.key, {
        hostId,
        botId: row.bot.id,
        client: hostId === 'local' ? client : scopeRpcClientToExecutionHost(client, hostId)
      })
    }
    reads.want(wanted)
    const subscriptions = hosts.flatMap(({ client }) => {
      if (!client) {
        return []
      }
      return [
        subscribeSharedClientEvents(client, (event) => {
          if (AppState.currentState !== 'active') {
            return
          }
          if (event.type !== 'botsChanged' && event.type !== 'ready') {
            return
          }
          const scope = event.type === 'botsChanged' ? readBotChangeScope(event) : null
          reads.readWhere((bot) => {
            const target =
              bot.hostId === 'local' ? client : scopeRpcClientToExecutionHost(client, bot.hostId)
            return (
              bot.client === target &&
              (!scope || botChangeConcerns(scope, { botId: bot.botId, kinds: BOT_WORK_KINDS }))
            )
          })
        })
      ]
    })
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        reads.readWhere(() => true)
      }
    })
    return () => {
      foreground.remove()
      subscriptions.forEach((stop) => stop())
    }
  }, [rows, hosts, focused, reads])
  return useMemo(
    () =>
      rows.map((row) => {
        const tree = trees.get(row.key)
        if (row.kind !== 'bot' || row.offline || !tree || tree === 'loading') {
          return row
        }
        const workers = new Map<string, ChatWorkers>()
        for (const chat of tree.chats) {
          const waiting = chatWaitingCount(chat)
          const count =
            waiting +
            chatRunningCount(chat) +
            chat.running.filter(
              (w) => w.state === 'asking-bot' || (w.state === 'running' && w.waitsOnBackground)
            ).length
          if (!count) {
            continue
          }
          const activity = { count, waiting: waiting > 0 }
          workers.set(chat.liveSessionId || chat.chatId, activity)
          if (chat.origin === 'home' && row.bot.chatSessionId) {
            workers.set(row.bot.chatSessionId, activity)
          }
        }
        return workers.size ? { ...row, chatWorkers: workers } : row
      }),
    [rows, trees]
  )
}
