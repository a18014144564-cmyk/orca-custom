import { botGroupSessionIds } from '../../../../src/shared/bots/bot-group'
import type { HomeBotRow } from '../bots/home-bot-rows'

export type TeamBotFilterContext = Readonly<{
  botSessionIds: ReadonlySet<string>
  teamMemberKeys: ReadonlySet<string>
  /** Maps `${placeKey}::${botId}` (or `remote::${botId}`) to the most recently active owning team row key. */
  owningTeamKeyByBot: ReadonlyMap<string, string>
}>

export function collectTeamBotFilterContext(botRows: readonly HomeBotRow[]): TeamBotFilterContext {
  const botSessionIds = new Set<string>()
  const teamMemberKeys = new Set<string>()
  const owningTeamKeyByBot = new Map<string, string>()
  const owningTeamActivity = new Map<string, number>()
  const recordOwner = (memberKey: string, teamRowKey: string, activityAt: number) => {
    teamMemberKeys.add(memberKey)
    const prev = owningTeamActivity.get(memberKey) ?? -1
    if (activityAt >= prev) {
      owningTeamActivity.set(memberKey, activityAt)
      owningTeamKeyByBot.set(memberKey, teamRowKey)
    }
  }
  for (const row of botRows) {
    if (row.kind === 'group' && row.group) {
      const rooms = [row.group, ...(row.group.threads ?? [])]
      for (const sessionId of botGroupSessionIds(rooms)) {
        if (sessionId) {
          botSessionIds.add(sessionId)
        }
      }
      for (const room of rooms) {
        for (const member of room.members) {
          if (member.botId) {
            recordOwner(`${row.placeKey}::${member.botId}`, row.key, row.activityAt)
          }
        }
      }
      for (const remote of row.group.remoteMembers ?? []) {
        if (remote.botId) {
          recordOwner(`remote::${remote.botId}`, row.key, row.activityAt)
        }
      }
    } else if (row.kind === 'bot' && row.bot?.chatSessionId) {
      botSessionIds.add(row.bot.chatSessionId)
    }
  }
  return { botSessionIds, teamMemberKeys, owningTeamKeyByBot }
}
