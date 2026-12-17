import { useTranslate } from '@/i18n/use-translate'
import React from 'react'
import { History } from 'lucide-react'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isAnyBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { openBotSession } from './bot-session-open'

export const INITIAL_BOT_SIDEBAR_CHATS = 3

export function selectClosedBotSidebarChats(
  chats: readonly BotChatTreeChat[],
  openIds: ReadonlySet<string>
): BotChatTreeChat[] {
  const closed: BotChatTreeChat[] = []
  const seen = new Set<string>()
  for (const chat of chats) {
    if (
      !chat.chatId ||
      chat.origin === 'home' ||
      openIds.has(chat.chatId) ||
      seen.has(chat.chatId) ||
      isAnyBotGroupMemberSession(chat.chatId)
    ) {
      continue
    }
    if (!chat.closed && chat.tab !== false) {
      continue
    }
    seen.add(chat.chatId)
    closed.push(chat)
  }
  closed.sort(
    (a, b) =>
      Math.max(b.closedAt ?? 0, b.lastActiveAt || 0) -
        Math.max(a.closedAt ?? 0, a.lastActiveAt || 0) || a.title.localeCompare(b.title)
  )
  return closed
}

export function BotSidebarClosedChatRow({
  bot,
  chat,
  onOpen
}: {
  bot: Bot
  chat: BotChatTreeChat
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const intlLocale = useIntlLocale()
  const at = Math.max(chat.closedAt ?? 0, chat.lastActiveAt || 0)
  const trailing = at > 0 ? formatUiShortTimeAgo(at, intlLocale) : null
  const title = chat.title.trim() || chat.chatId
  const pressRow = (): void => {
    openBotSession(bot, chat.chatId)
    onOpen()
  }

  return (
    <button
      type="button"
      data-bot-sidebar-closed-chat={chat.chatId}
      aria-label={[title, trailing].filter(Boolean).join(' · ')}
      title={t('fourZone.valueClosedClickToReopen', '{{title}} (closed, click to reopen)', {
        title
      })}
      className="group/bot-chat flex h-6 min-w-0 w-full cursor-pointer items-center gap-1.5 rounded-md pr-1.5 pl-1 text-left text-xs text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={pressRow}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground/70">
        <History className="size-3" />
      </span>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {trailing ? (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">
          {trailing}
        </span>
      ) : null}
    </button>
  )
}

export function BotSidebarChatExpandToggle({
  total,
  hiddenCount,
  open,
  onToggle
}: {
  total: number
  hiddenCount: number
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex min-w-0 items-center pr-2 pl-1 text-2xs text-muted-foreground">
      <button
        type="button"
        data-bot-sidebar-older-toggle=""
        aria-expanded={open}
        className="cursor-pointer rounded-sm py-0.5 whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={onToggle}
      >
        {open
          ? t('fourZone.collapseHistory', 'Collapse history')
          : t(
              'fourZone.showAllValueTotalValueMore',
              'Show all ({{total}} total, {{hiddenCount}} more)',
              { total, hiddenCount }
            )}
      </button>
    </div>
  )
}
