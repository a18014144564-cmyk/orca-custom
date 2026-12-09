import { useEffect, useSyncExternalStore } from 'react'
import type { BotChatTreeChat } from '../../../../src/shared/bots/bot-chat-tree'
import { isAnyBotGroupMemberSession } from '../../../../src/shared/bots/bot-group'
import type { PhoneBot } from '../../bots/host-bots-operations'
import { botHomeWorktreeId } from '../../bots/host-bots-read'
import { botChatTreeRead } from '../../bots/use-phone-bot-chat-tree'
import { readHostMethodReply } from '../../host-screen/sidebar-feed/host-sidebar-feed-operations'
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
}

const CHAT_TREE_TTL_MS = 30_000
const EMPTY_CHATS: readonly MobileHomeBotChatItem[] = []

const cacheByKey = new Map<string, readonly MobileHomeBotChatItem[]>()
const fetchedAtByKey = new Map<string, number>()
const inFlightKeys = new Set<string>()
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function botChatCacheKey(pairedHostId: string, botId: string): string {
  return `${pairedHostId}::${botId}`
}

function chatPriorityRank(item: MobileHomeBotChatItem): number {
  if (!item.archived) {
    if (item.statusTone === 'attention') {
      return 0
    }
    if (item.statusTone === 'working') {
      return 1
    }
    if (item.unread) {
      return 2
    }
    return 3
  }
  return 4
}

export function selectMobileBotTreeChats(
  chats: readonly BotChatTreeChat[]
): readonly MobileHomeBotChatItem[] {
  const items: MobileHomeBotChatItem[] = []
  const seen = new Set<string>()
  for (const chat of chats) {
    if (
      !chat.chatId ||
      chat.origin === 'home' ||
      isAnyBotGroupMemberSession(chat.chatId) ||
      seen.has(chat.chatId)
    ) {
      continue
    }
    seen.add(chat.chatId)
    const archived = chat.closed || chat.tab === false
    const statusTone: MobileHomeBotChatTone = archived
      ? 'idle'
      : chat.live === 'needs-you'
        ? 'attention'
        : chat.live === 'replying'
          ? 'working'
          : 'active'
    const timestamp = archived
      ? Math.max(chat.closedAt ?? 0, chat.lastActiveAt || 0)
      : chat.lastActiveAt || 0
    items.push({
      chatId: chat.chatId,
      title: chat.title.trim() || chat.chatId,
      statusTone,
      unread: !archived && chat.unread,
      archived,
      timestamp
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

export function invalidateMobileHomeBotChats(pairedHostId: string, botId: string): void {
  fetchedAtByKey.delete(botChatCacheKey(pairedHostId, botId))
}

export function useMobileHomeBotChats(args: {
  client: RpcClient | null
  pairedHostId: string | null
  botId: string | null
  enabled: boolean
}): readonly MobileHomeBotChatItem[] {
  const { client, pairedHostId, botId, enabled } = args
  const cacheKey = pairedHostId && botId ? botChatCacheKey(pairedHostId, botId) : null

  const chats = useSyncExternalStore(
    subscribe,
    () => (cacheKey ? (cacheByKey.get(cacheKey) ?? EMPTY_CHATS) : EMPTY_CHATS),
    () => EMPTY_CHATS
  )

  useEffect(() => {
    if (!enabled || !cacheKey || !botId || !client || client.getState() !== 'connected') {
      return
    }
    const lastFetched = fetchedAtByKey.get(cacheKey) ?? 0
    if (inFlightKeys.has(cacheKey) || Date.now() - lastFetched < CHAT_TREE_TTL_MS) {
      return
    }
    inFlightKeys.add(cacheKey)
    void botChatTreeRead
      .request(client, { botId })
      .then((reply) => {
        const answer = readHostMethodReply(reply, botChatTreeRead.interpret)
        if (answer.kind === 'answered') {
          fetchedAtByKey.set(cacheKey, Date.now())
          cacheByKey.set(cacheKey, selectMobileBotTreeChats(answer.value.chats))
          emitChange()
        }
      })
      .catch(() => undefined)
      .finally(() => {
        inFlightKeys.delete(cacheKey)
      })
  }, [botId, cacheKey, client, enabled])

  return enabled ? chats : EMPTY_CHATS
}

export async function openMobileHomeBotChat(args: {
  client: RpcClient | null
  hostId: string
  bot: PhoneBot
  chatId: string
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
      invalidateMobileHomeBotChats(hostId, bot.id)
      onNavigate(mobileStructuredSessionHref(hostId, result.target))
      return true
    }
  } catch {
    // Fall back to opening the bot home row directly.
  }
  onFallbackBot()
  return false
}
