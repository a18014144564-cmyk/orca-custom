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
import type { getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'

type SidebarEntry = ReturnType<typeof getHostKeyedBotSidebarEntries>[number]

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
      <div className="font-medium text-foreground">暂无 Bot 团队</div>
      <p className="mt-1 leading-relaxed">将至少 2 个 Bot 组成团队群聊，统一分工协作。</p>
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
  standalone,
  draggable,
  activeGroupId,
  activeWorkspaceId,
  keyboardPreviewEntryKey,
  isActiveHome,
  pendingRenameKey,
  revealEntryKey,
  dragState,
  onDragPointerDown,
  onOpenBot,
  onManageGroup,
  onDeleteGroup,
  onConsumeRename
}: {
  entries: readonly SidebarEntry[]
  bots: readonly Bot[]
  standalone: boolean
  draggable: boolean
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
  onDragPointerDown: (event: React.PointerEvent<HTMLElement>, id: string) => void
  onOpenBot: () => void
  onManageGroup: (group: BotGroup) => void
  onDeleteGroup: (group: BotGroup) => void
  onConsumeRename: (id: string) => void
}): React.JSX.Element {
  const renderEntry = (entry: SidebarEntry, index: number) => {
    const entryDrag: BotSidebarEntryDrag | undefined = draggable
      ? {
          index,
          dragging: dragState.draggingGroupId === entry.id,
          settling: dragState.draggingGroupId !== null,
          offset: dragState.previewOffsetsById?.get(entry.id) ?? 0,
          onPointerDown: (event) => onDragPointerDown(event, entry.id)
        }
      : undefined
    return entry.kind === 'group' ? (
      <BotSidebarDragFrame id={entry.id} drag={entryDrag}>
        <BotGroupRow
          group={entry.group}
          home={entry.home}
          members={botGroupMemberBots(entry.group, bots)}
          isActive={!keyboardPreviewEntryKey && activeGroupId === entry.group.id}
          onOpen={onOpenBot}
          onManageMembers={() => onManageGroup(entry.group)}
          onDelete={() => onDeleteGroup(entry.group)}
          dragHandle={draggable}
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
        beginRename={pendingRenameKey === entry.id}
        onBeginRenameConsumed={() => onConsumeRename(entry.id)}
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
      <BotSidebarVirtualRows
        entries={entries}
        draggingId={dragState.draggingGroupId}
        revealId={pendingRenameKey ?? revealEntryKey}
        previewId={keyboardPreviewEntryKey}
        renderEntry={renderEntry}
      />
      {dragState.draggingGroupId !== null && dragState.dropIndicatorY !== null ? (
        <WorktreeSidebarDropIndicator y={dragState.dropIndicatorY} />
      ) : null}
    </>
  )
}
