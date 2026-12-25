import { chatReadKey, recordViewedChat, useChatReadMarks } from '../../bots/mobile-chat-read-marks'
import { useCallback, useMemo, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import type { BotChatTreeChat } from '../../../../src/shared/bots/bot-chat-tree'
import { isAnyBotGroupMemberSession } from '../../../../src/shared/bots/bot-group'
import type { PhoneBot } from '../../bots/core/host-bots-operations'
import { botHomeWorktreeId } from '../../bots/core/host-bots-read'
import { AppState } from 'react-native'
import {
  BOT_WORK_KINDS,
  botChangeConcerns,
  readBotChangeScope
} from '../../../../src/shared/bots/bot-change-scope'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import {
  startBotChatTreeReads,
  type HostBotChatTrees
} from '../../bots/chat-tree/bot-chat-tree-reads'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import {
  mobileStructuredSessionHref,
  openMobileStructuredSession
} from '../../session/native-chat/agent-session/open-mobile-structured-session'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

export type MobileHomeBotChatTone = 'attention' | 'working' | 'active' | 'idle'

export type MobileHomeBotChatItem = {
  chatId: string
  title: string
  statusTone: MobileHomeBotChatTone
  unread: boolean
  archived: boolean
  timestamp: number
  turnAt: number
}

const EMPTY_CHATS: readonly MobileHomeBotChatItem[] = []
const EMPTY_TREES: HostBotChatTrees = new Map()

function chatPriorityRank(item: MobileHomeBotChatItem): number {
  if (item.statusTone === 'attention') {
    return 0
  }
  return item.statusTone === 'working' ? 1 : 2
}

export function selectMobileBotTreeChats(
  chats: readonly BotChatTreeChat[]
): readonly MobileHomeBotChatItem[] {
  const items: MobileHomeBotChatItem[] = []
  const seen = new Set<string>()
  for (const chat of chats) {
    if (
      !chat.chatId ||
      !chat.unread ||
      chat.closed ||
      chat.tab === false ||
      chat.origin === 'home' ||
      isAnyBotGroupMemberSession(chat.chatId) ||
      seen.has(chat.chatId)
    ) {
      continue
    }
    seen.add(chat.chatId)
    const statusTone =
      chat.live === 'needs-you' ? 'attention' : chat.live === 'replying' ? 'working' : 'active'
    items.push({
      chatId: chat.chatId,
      title: chat.title.trim() || chat.chatId,
      statusTone,
      unread: chat.unread,
      archived: false,
      turnAt: chat.turnDone?.at ?? chat.lastActiveAt,
      timestamp: chat.lastActiveAt || 0
    })
  }
  items.sort(
    (a, b) =>
      chatPriorityRank(a) - chatPriorityRank(b) ||
      b.timestamp - a.timestamp ||
      a.title.localeCompare(b.title)
  )
  return items
}

export function useMobileHomeBotChats(args: {
  client: RpcClient | null
  pairedHostId: string | null
  botId: string | null
  enabled: boolean
}): readonly MobileHomeBotChatItem[] {
  const { client, pairedHostId, botId, enabled } = args
  const key = JSON.stringify([pairedHostId, botId])
  const [trees, setTrees] = useState(EMPTY_TREES)
  useFocusEffect(
    useCallback(() => {
      if (!enabled || !pairedHostId || !botId || !client) {
        return
      }
      const reads = startBotChatTreeReads(setTrees)
      reads.want(new Map([[key, { hostId: LOCAL_EXECUTION_HOST_ID, botId, client }]]))
      const refresh = () => reads.readWhere(() => true)
      const foreground = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          refresh()
        }
      })
      const unsubscribe = subscribeSharedClientEvents(client, (event) => {
        if (AppState.currentState !== 'active') {
          return
        }
        if (event.type === 'ready' && 'replayed' in event) {
          refresh()
        } else if (
          event.type === 'botsChanged' &&
          botChangeConcerns(readBotChangeScope(event), { botId, kinds: BOT_WORK_KINDS })
        ) {
          refresh()
        }
      })
      return () => {
        reads.stop()
        foreground.remove()
        unsubscribe()
        setTrees(EMPTY_TREES)
      }
    }, [enabled, pairedHostId, botId, client, key])
  )
  const tree = trees.get(key)
  const marks = useChatReadMarks()
  return useMemo(() => {
    if (!enabled || !pairedHostId || !tree || tree === 'loading') {
      return EMPTY_CHATS
    }
    return selectMobileBotTreeChats(
      tree.chats.filter((chat) => {
        const seen = marks.get(chatReadKey(pairedHostId, chat.chatId)) ?? 0
        const liveSeen = chat.liveSessionId
          ? (marks.get(chatReadKey(pairedHostId, chat.liveSessionId)) ?? 0)
          : 0
        return (chat.turnDone?.at ?? chat.lastActiveAt) > Math.max(seen, liveSeen)
      })
    )
  }, [enabled, pairedHostId, tree, marks])
}

export async function openMobileHomeBotChat(args: {
  client: RpcClient | null
  hostId: string
  bot: PhoneBot
  chatId: string
  turnAt: number
  onNavigate: (href: string) => void
  onFallbackBot: () => void
}): Promise<boolean> {
  const { client, hostId, bot, chatId, onNavigate, onFallbackBot } = args
  if (!client || client.getState() !== 'connected') {
    onFallbackBot()
    return false
  }
  try {
    const result = await openMobileStructuredSession({
      client,
      source: {
        kind: 'history',
        structuredSession: { sessionId: chatId, workspaceId: botHomeWorktreeId(bot) },
        agent: bot.agent || undefined
      },
      current: () => client.getState() === 'connected'
    })
    if (result.kind === 'opened') {
      onNavigate(mobileStructuredSessionHref(hostId, result.target))
      recordViewedChat(hostId, chatId, args.turnAt)
      return true
    }
  } catch {
    // Fall back to opening the bot home row directly.
  }
  onFallbackBot()
  return false
}
