import React from 'react'
import { FolderMinus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'
import { LazyBotCreationDialog, LazyBotGroupMembersDialog } from './create/lazy-bot-dialogs'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'
import type { SidebarBotsSectionProps } from './SidebarBotsSection'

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

export function SidebarBotsNoFolderBanner(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-bot-no-folder=""
      className="sticky bottom-0 z-10 flex h-8 shrink-0 items-center justify-center gap-2 rounded-md border border-dashed border-worktree-sidebar-border bg-worktree-sidebar text-sm text-worktree-sidebar-foreground"
    >
      <FolderMinus className="size-4" />
      {t('bots.folders.none', 'No folder')}
    </div>
  )
}

export function SidebarBotsDialogs({
  creation,
  editingGroup,
  windowScoped,
  bots,
  onOpenBot,
  onSetCreation,
  onCloseGroup
}: {
  creation: 'new' | 'import' | null
  editingGroup: BotGroup | 'new' | null
  windowScoped: boolean
  bots: readonly Bot[]
  onOpenBot: () => void
  onSetCreation: (mode: 'new' | 'import' | null) => void
  onCloseGroup: () => void
}): React.JSX.Element {
  return (
    <>
      {creation ? (
        <LazyBotCreationDialog
          mode={creation}
          onClose={() => onSetCreation(null)}
          onCreated={onOpenBot}
          onImport={() => onSetCreation('import')}
        />
      ) : null}
      {editingGroup ? (
        <LazyBotGroupMembersDialog
          group={editingGroup === 'new' ? undefined : editingGroup}
          availableBots={windowScoped && editingGroup === 'new' ? bots : undefined}
          onClose={onCloseGroup}
        />
      ) : null}
    </>
  )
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
