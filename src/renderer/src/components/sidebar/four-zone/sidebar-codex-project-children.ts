import type { CodexProjectRow } from './sidebar-codex-types'
import { isLiveCodexThread } from './sidebar-codex-project-groups'
export function codexProjectChildren(project: CodexProjectRow, onlyActive: boolean) {
  const filteredThreads = onlyActive ? project.threads.filter(isLiveCodexThread) : project.threads
  const threadWorktreeIds = new Set(filteredThreads.map((t) => t.worktreeId))
  const extraWorktrees =
    project.worktrees.length > 1
      ? project.worktrees.filter(
          (wt) =>
            !threadWorktreeIds.has(wt.id) &&
            (!onlyActive || wt.statusTone !== 'idle' || wt.isActive)
        )
      : []

  return { filteredThreads, extraWorktrees }
}
