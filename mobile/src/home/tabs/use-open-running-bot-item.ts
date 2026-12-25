import { useCallback, useRef } from 'react'
import { useFocusEffect } from 'expo-router'
import { botItemPaneKey } from '../../../../src/shared/bots/bot-notification-pane-keys'
import { BOT_ITEMS_OPEN_PANE_KEY } from '../../bots/items/bot-items-page-host'
import { botHomeWorktreeId } from '../../bots/core/host-bots-read'
import { readBotItems } from '../../bots/items/bot-item-operations'
import { botPlaceClient } from '../../bots/chats/use-open-bot-home'
import { useOpenMobileSession } from '../../session/use-open-mobile-session'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { MobileHomeData } from '../use-mobile-home-data'

export function useOpenRunningBotItem(clients: MobileHomeData['allClients']) {
  const navigate = useOpenMobileSession()
  const sequence = useRef(0)
  const cancel = useCallback(() => {
    sequence.current++
  }, [])
  useFocusEffect(useCallback(() => cancel, [cancel]))
  const open = useCallback(
    async (row: Extract<HomeBotRow, { kind: 'bot' }>) => {
      const current = ++sequence.current
      const client = clients.find((entry) => entry.hostId === row.pairedHostId)?.client
      let paneKey = BOT_ITEMS_OPEN_PANE_KEY
      if (client && row.pendingItemCount === 1) {
        const result = await readBotItems(botPlaceClient(client, row), row.bot.id)
        if (current !== sequence.current) {
          return
        }
        if (result.kind === 'read') {
          const pending = result.value.items.filter((item) => item.status === 'needs_you')
          if (pending.length === 1) {
            paneKey = botItemPaneKey(pending[0]!.uid)
          }
        }
      }
      navigate({
        hostId: row.pairedHostId,
        worktreeId: botHomeWorktreeId(row.bot),
        name: row.bot.name,
        standalone: true,
        paneKey,
        ...(row.executionHost === 'local' ? {} : { executionHost: row.executionHost })
      })
    },
    [clients, navigate]
  )
  return { open, cancel }
}
