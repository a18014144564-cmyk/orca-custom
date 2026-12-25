import React from 'react'
import { Check, Folder, FolderInput, FolderMinus, FolderPlus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { CodexProjectRow } from './sidebar-codex-types'
import type { CodexProjectGroup } from './sidebar-codex-project-groups'

/** Project grouping is desktop housekeeping; hosted customers keep their preset layout. */
export const CodexProjectGroupMenu = React.memo(function CodexProjectGroupMenu({
  project,
  hostGroups,
  currentGroupId,
  onAssignToGroup,
  onUnassignFromGroup,
  onRequestCreateGroupForProject
}: {
  project: CodexProjectRow
  hostGroups: readonly CodexProjectGroup[]
  currentGroupId: string | null
  onAssignToGroup: (hostId: ExecutionHostId, projectKey: string, groupId: string) => void
  onUnassignFromGroup: (hostId: ExecutionHostId, projectKey: string) => void
  onRequestCreateGroupForProject: (hostId: ExecutionHostId, projectKey: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (isManagedWebClient()) {
    return null
  }

  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <FolderInput className="mr-2 size-3.5" />
          {t('sidebar.codexProjectGroups.moveToGroup', 'Move to group')}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="scrollbar-sleek max-h-64 w-48 overflow-y-auto">
          {hostGroups.map((group) => {
            const isCurrent = currentGroupId === group.id
            return (
              <ContextMenuItem
                key={group.id}
                disabled={isCurrent}
                onSelect={() => onAssignToGroup(project.hostId, project.key, group.id)}
              >
                {isCurrent ? (
                  <Check className="mr-2 size-3.5 shrink-0 text-primary" />
                ) : (
                  <Folder className="mr-2 size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{group.name}</span>
              </ContextMenuItem>
            )
          })}
          {hostGroups.length > 0 ? <ContextMenuSeparator /> : null}
          <ContextMenuItem
            onSelect={() =>
              setTimeout(() => onRequestCreateGroupForProject(project.hostId, project.key), 0)
            }
          >
            <FolderPlus className="mr-2 size-3.5 shrink-0" />
            {t('sidebar.codexProjectGroups.newGroupAndMove', 'New group…')}
          </ContextMenuItem>
          {currentGroupId ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onUnassignFromGroup(project.hostId, project.key)}>
                <FolderMinus className="mr-2 size-3.5 shrink-0" />
                {t('sidebar.codexProjectGroups.removeFromGroup', 'Remove from group')}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  )
})
