import { useAppStoreFieldsWhen } from '@/store/use-app-store-keys'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import type { Worktree } from '../../../../shared/worktree/types'

const NO_CHILDREN: ReadonlyMap<string, readonly Worktree[]> = new Map()

export function useSidebarWorktreeChildren(enabled: boolean) {
  const statuses = useRuntimeStatusByEnvironmentId()
  return useAppStoreFieldsWhen(
    enabled,
    [
      'worktreesByRepo',
      'worktreeLineageById',
      'crossStoreLineageByStoreKey',
      'ownLineageInstallationId',
      'pendingSidebarParents',
      'removedRuntimeEnvironmentIds',
      'workspaceLineageByChildKey',
      'folderWorkspaces'
    ],
    (state) => selectSidebarChildrenByParentIdentity(state, statuses),
    NO_CHILDREN
  )
}
