import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { WorktreeLineage } from '../../../../../shared/worktree/lineage-types'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../../../shared/repository/appearance/repo-badge-color'
import { isHome, type BotHomeOwner } from '../../../../../shared/bots/bot-homes'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { getFolderWorkspaceWorktreeHostId } from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { RepoMarkRepo } from '@/components/repo/RepoMark'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import { isExcludedBotOrTeamThread, isExcludedBotSessionTabId } from './sidebar-codex-bot-filter'
import type { ArchivedCodexThread } from './sidebar-codex-thread-archive'
import {
  buildFolderRepoMark,
  higherCodexTone,
  mapAgentStateToCodexTone,
  type CodexActivityTone,
  type CodexRecentRow,
  type CodexTabLike
} from './sidebar-codex-types'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

export function countOpenTabs(
  worktreeId: string,
  tabsByWorktree: Readonly<Record<string, readonly CodexTabLike[] | undefined>>,
  browserTabsByWorktree: Readonly<Record<string, readonly unknown[] | undefined>>,
  excludedBotSessionIds: ReadonlySet<string>
): number {
  const terminalTabs = (tabsByWorktree[worktreeId] ?? []).filter(
    (tab) => !isExcludedBotSessionTabId(tab?.id, excludedBotSessionIds)
  ).length
  return terminalTabs + (browserTabsByWorktree[worktreeId]?.length ?? 0)
}

export type CodexSidebarInputs = {
  repos: readonly Repo[]
  worktreesByRepo: Readonly<Record<string, readonly Worktree[] | undefined>>
  folderWorkspaces: readonly FolderWorkspace[]
  botHomeOwners: readonly BotHomeOwner[]
  botOwnedWorktreeIdentities?: ReadonlySet<string>
  excludedBotSessionIds?: ReadonlySet<string>
  worktreeLineageById?: Readonly<Record<string, WorktreeLineage | undefined>>
  canonicalHostById?: ReadonlyMap<ExecutionHostId, ExecutionHostId>
  chatNames?: StructuredChatTabNames
  allThreads: readonly AgentPaneThread[]
  tabsByWorktree?: Readonly<Record<string, readonly CodexTabLike[] | undefined>>
  browserTabsByWorktree?: Readonly<Record<string, readonly unknown[] | undefined>>
  hostIds: readonly ExecutionHostId[]
  defaultHostId: ExecutionHostId
  activeWorktreeId: string | null
  selectedPaneKey: string | null
  onlyActiveRecent: boolean
  threadProjectOverrides?: Readonly<Record<string, string>>
  archivedThreads?: readonly ArchivedCodexThread[]
}
export function indexCodexThreads(args: CodexSidebarInputs) {
  const botOwnedWorktreeIdentities = args.botOwnedWorktreeIdentities ?? EMPTY_STRING_SET
  const excludedBotSessionIds = args.excludedBotSessionIds ?? EMPTY_STRING_SET
  const hostIdSet = new Set<ExecutionHostId>(args.hostIds)
  if (hostIdSet.size === 0) {
    return null
  }

  const botHomeWorktreeIds = new Set<string>()
  const visibleFolders: FolderWorkspace[] = []
  const folderMarkByWorktreeId = new Map<string, RepoMarkRepo>()
  for (const folder of selectFolderWorkspaces(args)) {
    if (isHome(folder, args.botHomeOwners)) {
      botHomeWorktreeIds.add(
        JSON.stringify([getFolderWorkspaceWorktreeHostId(folder), folderWorkspaceKey(folder.id)])
      )
      continue
    }
    if (
      folder.isArchived ||
      folder.orcadRetained ||
      !hostIdSet.has(getFolderWorkspaceWorktreeHostId(folder))
    ) {
      continue
    }
    visibleFolders.push(folder)
    folderMarkByWorktreeId.set(folderWorkspaceKey(folder.id), buildFolderRepoMark(folder))
  }

  const repoById = new Map<string, Repo>(args.repos.map((repo) => [repo.id, repo]))
  const toneByWorktreeId = new Map<string, CodexActivityTone>()
  const latestThreadAtByWorktreeId = new Map<string, number>()
  const worktreeIdsWithThread = new Set<string>()
  const threadsByWorktreeId = new Map<string, CodexRecentRow[]>()
  const allRecentRows: CodexRecentRow[] = []

  for (const thread of args.allThreads) {
    const wtId = thread.worktree.id
    if (wtId === FLOATING_TERMINAL_WORKTREE_ID) {
      continue
    }
    const repo = thread.repo ?? repoById.get(thread.worktree.repoId) ?? null
    if (repo?.hiddenAt || repo?.orcadRetained) {
      continue
    }
    const hostId = getWorktreeExecutionHostId(
      thread.worktree,
      repo ?? undefined,
      args.defaultHostId
    )
    if (
      !hostIdSet.has(hostId) ||
      isExcludedBotOrTeamThread(thread, hostId, {
        botHomeWorktreeIds,
        botOwnedWorktreeIdentities,
        excludedBotSessionIds,
        worktreeLineageById: args.worktreeLineageById
      })
    ) {
      continue
    }

    const tone = mapAgentStateToCodexTone(thread.currentAgentState, thread.unread)
    toneByWorktreeId.set(wtId, higherCodexTone(toneByWorktreeId.get(wtId) ?? 'idle', tone))
    const ts = thread.latestTimestamp || thread.worktree.lastActivityAt || 0
    latestThreadAtByWorktreeId.set(wtId, Math.max(latestThreadAtByWorktreeId.get(wtId) ?? 0, ts))
    worktreeIdsWithThread.add(wtId)

    const markRepo: RepoMarkRepo = repo ??
      folderMarkByWorktreeId.get(wtId) ?? {
        id: wtId,
        displayName: thread.worktree.displayName || 'Workspace',
        badgeColor: DEFAULT_REPO_BADGE_COLOR,
        repoIcon: null,
        addedAt: thread.worktree.createdAt ?? 0,
        executionHostId: hostId,
        connectionId: null
      }
    const row: CodexRecentRow = {
      key: `thread:${thread.paneKey}`,
      kind: 'thread',
      title: thread.paneTitle.trim() || thread.worktree.displayName.trim() || markRepo.displayName,
      projectName: markRepo.displayName,
      worktreeId: wtId,
      hostId,
      markRepo,
      statusTone: tone,
      isActive:
        args.selectedPaneKey !== null
          ? args.selectedPaneKey === thread.paneKey
          : args.activeWorktreeId === wtId,
      isUnread: thread.unread,
      timestamp: ts,
      thread
    }
    allRecentRows.push(row)
    const wtThreads = threadsByWorktreeId.get(wtId)
    if (wtThreads) {
      wtThreads.push(row)
    } else {
      threadsByWorktreeId.set(wtId, [row])
    }
  }

  return {
    botOwnedWorktreeIdentities,
    excludedBotSessionIds,
    hostIdSet,
    botHomeWorktreeIds,
    visibleFolders,
    folderMarkByWorktreeId,
    toneByWorktreeId,
    latestThreadAtByWorktreeId,
    worktreeIdsWithThread,
    threadsByWorktreeId,
    allRecentRows
  }
}
