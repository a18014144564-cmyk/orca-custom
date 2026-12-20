import React from 'react'
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'
import type { SidebarBotsSectionProps } from './SidebarBotsSection'

import type { useBotSidebarReorder } from './use-bot-sidebar-reorder'
import type { BotSidebarEntryDrag } from './BotSidebarDragFrame'

type SidebarEntry = ReturnType<typeof getHostKeyedBotSidebarEntries>[number]
type Filter = SidebarBotsSectionProps['entryFilter']

export function filterBotEntries(entries: SidebarEntry[], filter: Filter) {
  return !filter || filter === 'all'
    ? entries
    : entries.filter((entry) => entry.kind === (filter === 'groups' ? 'group' : 'bot'))
}

function SidebarBotGroupsEmptyCard({
  disabled,
  onNewGroup
}: {
  disabled: boolean
  onNewGroup: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mx-2 rounded-[10px] bg-foreground/[0.03] p-3 text-xs text-muted-foreground ring-1 ring-foreground/[0.06] ring-inset">
      <div className="font-medium text-foreground">
        {t('fourZone.noBotTeamsYet', 'No bot teams yet')}
      </div>
      <p className="mt-1 leading-relaxed">
        {t(
          'fourZone.createAGroupChatWithAtLeastTwo',
          'Create a group chat with at least two bots to coordinate their work.'
        )}
      </p>
      <Button type="button" size="xs" className="mt-2.5" disabled={disabled} onClick={onNewGroup}>
        <Users className="size-3.5" />
        {t('bots.groups.newGroup', 'New group')}
      </Button>
    </div>
  )
}

export function sidebarEntryDrag(
  drag: ReturnType<typeof useBotSidebarReorder>,
  entry: SidebarEntry,
  index: number,
  enabled: boolean
): BotSidebarEntryDrag | undefined {
  return enabled
    ? {
        index,
        dragging: drag.state.draggingGroupId === entry.id,
        settling: drag.state.draggingGroupId !== null,
        offset: drag.offsets?.get(entry.id) ?? 0,
        onPointerDown: (event) => drag.onHandlePointerDown(event, entry.id)
      }
    : undefined
}

export function SidebarBotsListEmpty({
  groups,
  knownNoBot,
  disabled,
  onNewGroup,
  onNewBot
}: {
  groups: boolean
  knownNoBot: boolean
  disabled: boolean
  onNewGroup: () => void
  onNewBot: () => void
}) {
  return groups ? (
    <SidebarBotGroupsEmptyCard {...{ disabled, onNewGroup }} />
  ) : knownNoBot ? (
    <SidebarBotsEmptyState onNewBot={onNewBot} />
  ) : null
}
