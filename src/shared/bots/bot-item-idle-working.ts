import { botItemActivityAt, botItemHasLiveWake, isBotItemSnoozed, type BotItem } from './bot-items'

/** In progress with no live worker or active wake-up for this long surfaces an interruption warning. */
export const BOT_ITEM_IDLE_WORKING_ALERT_MS = 15 * 60_000

/** True when an unsnoozed In progress item has been quiet with no live worker or wake-up linked. */
export function isBotItemIdleWorking(
  item: Pick<BotItem, 'status' | 'lastActivityAt' | 'snoozedUntil' | 'links'>,
  now: number,
  thresholdMs = BOT_ITEM_IDLE_WORKING_ALERT_MS
): boolean {
  return (
    item.status === 'working' &&
    !isBotItemSnoozed(item, now) &&
    !botItemHasLiveWake(item) &&
    now - botItemActivityAt(item, now) >= thresholdMs
  )
}
