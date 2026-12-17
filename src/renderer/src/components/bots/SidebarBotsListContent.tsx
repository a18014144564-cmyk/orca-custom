import React from 'react'
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { WorktreeSidebarDropIndicator } from '@/components/sidebar/worktree-list/drag/WorktreeSidebarDropIndicator'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotGroupRow } from './BotGroupRow'
import { BotSidebarDragFrame, BotSidebarEntry, type BotSidebarEntryDrag } from './BotSidebarEntry'
import { BotSidebarHostGroups } from './BotSidebarHostGroups'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'
import { BotWindowUnresolvedBotRow } from './BotWindowOfflineRows'
import type { getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'
import type { collectUnresolvedBotWindowClaims } from './bot-window-scope'
import type { useBotSidebarSelection } from './use-bot-sidebar-selection'

type SidebarEntry = ReturnType<typeof getHostKeyedBotSidebarEntries>[number]
const EMPTY_UNRESOLVED_CLAIMS: ReturnType<typeof collectUnresolvedBotWindowClaims> = []

export function SidebarBotGroupsEmptyCard({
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

export function SidebarBotsListContent({
  entries,
  bots,
  allBots,
  standalone,
  tabScoped = false,
  singleBotExpanded = false,
  draggable,
  windowDrag = false,
  activeGroupId,
  activeWorkspaceId,
  keyboardPreviewEntryKey,
  isActiveHome,
  pendingRenameKey,
  revealEntryKey,
  dragState,
  dragOffsets,
  selectionForEntry,
  unresolvedClaims = EMPTY_UNRESOLVED_CLAIMS,
  onShortcutWorkersChange,
  onDragPointerDown,
  onOpenBot,
  onManageGroup,
  onDeleteGroup,
  onConsumeRename
}: {
  entries: readonly SidebarEntry[]
  bots: readonly Bot[]
  allBots?: readonly Bot[]
  standalone: boolean
  tabScoped?: boolean
  singleBotExpanded?: boolean
  draggable: boolean
  windowDrag?: boolean
  activeGroupId: string | null | undefined
  activeWorkspaceId: string | null
  keyboardPreviewEntryKey?: string
  isActiveHome?: (bot: Bot, homeId: string) => boolean
  pendingRenameKey: string | null
  revealEntryKey: string | undefined
  dragState: {
    draggingGroupId: string | null
    previewOffsetsById?: ReadonlyMap<string, number> | null
    dropIndicatorY: number | null
  }
  dragOffsets?: ReadonlyMap<string, number> | null
  selectionForEntry?: ReturnType<typeof useBotSidebarSelection>
  unresolvedClaims?: ReturnType<typeof collectUnresolvedBotWindowClaims>
  onShortcutWorkersChange?: React.ComponentProps<typeof BotSidebarEntry>['onShortcutWorkersChange']
  onDragPointerDown: (event: React.PointerEvent<HTMLElement>, id: string) => void
  onOpenBot: () => void
  onManageGroup: (group: BotGroup) => void
  onDeleteGroup: (group: BotGroup) => void
  onConsumeRename: (id: string) => void
}): React.JSX.Element {
  const renderEntry = (entry: SidebarEntry, index: number) => {
    const entryDrag: BotSidebarEntryDrag | undefined =
      draggable || (windowDrag && entry.kind === 'bot')
        ? {
            index,
            dragging: dragState.draggingGroupId === entry.id,
            settling: dragState.draggingGroupId !== null,
            offset: (dragOffsets ?? dragState.previewOffsetsById)?.get(entry.id) ?? 0,
            onPointerDown: (event) => onDragPointerDown(event, entry.id)
          }
        : undefined
    const entrySelection = selectionForEntry?.(entry)
    const rename = {
      beginRename: pendingRenameKey === entry.id,
      onBeginRenameConsumed: () => onConsumeRename(entry.id)
    }
    return entry.kind === 'group' ? (
      <BotSidebarDragFrame id={entry.id} drag={entryDrag}>
        <BotGroupRow
          group={entry.group}
          home={entry.home}
          members={botGroupMemberBots(entry.group, tabScoped && allBots ? allBots : bots)}
          isActive={!keyboardPreviewEntryKey && activeGroupId === entry.group.id}
          onOpen={onOpenBot}
          onManageMembers={() => onManageGroup(entry.group)}
          onDelete={() => onDeleteGroup(entry.group)}
          dragHandle={draggable}
          {...rename}
          selection={entrySelection}
        />
      </BotSidebarDragFrame>
    ) : (
      <BotSidebarEntry
        bot={entry.bot}
        home={entry.home}
        isActive={
          isActiveHome
            ? isActiveHome(entry.bot, entry.home.id)
            : activeWorkspaceId === folderWorkspaceKey(entry.home.id)
        }
        onOpen={onOpenBot}
        drag={entryDrag}
        alwaysExpanded={singleBotExpanded}
        ignoreSleepingWorkers={tabScoped}
        onShortcutWorkersChange={onShortcutWorkersChange}
        {...rename}
        selection={entrySelection}
      />
    )
  }
  const distinctHosts = new Set(
    entries.map((entry) => (entry.kind === 'bot' ? entry.bot.hostId : entry.group.hostId))
  )
  if (standalone && distinctHosts.size > 1) {
    return <BotSidebarHostGroups entries={entries} renderEntry={renderEntry} />
  }
  return (
    <>
      {entries.length > 0 ? (
        <BotSidebarVirtualRows
          entries={entries}
          draggingId={dragState.draggingGroupId}
          revealId={pendingRenameKey ?? revealEntryKey}
          previewId={keyboardPreviewEntryKey}
          renderEntry={renderEntry}
        />
      ) : null}
      {unresolvedClaims.map(({ claim, bot }) => (
        <BotWindowUnresolvedBotRow key={`${claim.hostId}|${claim.botId}`} claim={claim} bot={bot} />
      ))}
      {dragState.draggingGroupId !== null && dragState.dropIndicatorY !== null ? (
        <WorktreeSidebarDropIndicator y={dragState.dropIndicatorY} />
      ) : null}
    </>
  )
}
