import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useCallback, useEffect, useRef } from 'react'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { ensureCodexExpanded } from './sidebar-codex-collapse-state'
import type { CodexProjectRow } from './sidebar-codex-model'
import {
  assignCodexProjectToGroup,
  codexProjectGroupCollapseKey
} from './sidebar-codex-project-groups'

/** Opens the Add Project dialog targeting a Level-1 directory and auto-assigns any newly added project into it. */
export function useCodexAddProjectToGroup(projects: readonly CodexProjectRow[]) {
  const activeModal = useAppStoreKey('activeModal')
  const openModal = appStoreActions.openModal
  const pendingRef = useRef<{
    hostId: ExecutionHostId
    groupId: string
    existingKeys: Set<string>
  } | null>(null)

  const handleAddProjectToGroup = useCallback(
    (hostId: ExecutionHostId, groupId: string) => {
      pendingRef.current = {
        hostId,
        groupId,
        existingKeys: new Set(
          projects.filter((project) => project.hostId === hostId).map((project) => project.key)
        )
      }
      ensureCodexExpanded(hostId, undefined, codexProjectGroupCollapseKey(hostId, groupId))
      const parsed = parseExecutionHostId(hostId)
      if (parsed?.kind === 'runtime') {
        openModal('add-repo', {
          entryRequest: { id: Date.now(), kind: 'browse-runtime', hostId }
        })
      } else {
        openModal('add-repo', {})
      }
    },
    [openModal, projects]
  )

  useEffect(() => {
    const pending = pendingRef.current
    if (!pending) {
      return
    }
    const added = projects.filter(
      (project) => project.hostId === pending.hostId && !pending.existingKeys.has(project.key)
    )
    if (added.length === 0) {
      return
    }
    for (const project of added) {
      pending.existingKeys.add(project.key)
      assignCodexProjectToGroup(pending.hostId, project.key, pending.groupId)
      ensureCodexExpanded(
        pending.hostId,
        project.key,
        codexProjectGroupCollapseKey(pending.hostId, pending.groupId)
      )
    }
  }, [projects])

  useEffect(() => {
    if (activeModal === 'add-repo' || !pendingRef.current) {
      return
    }
    const timer = setTimeout(() => {
      pendingRef.current = null
    }, 2500)
    return () => clearTimeout(timer)
  }, [activeModal])

  return handleAddProjectToGroup
}
