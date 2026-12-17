import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { getFolderWorkspaceWorktreeHostId } from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { isBotOrOrchestrationWorktree } from './sidebar-codex-bot-filter'
import { applyCodexThreadProjectOverrides } from './sidebar-codex-thread-moves'
import { mergeArchivedCodexThreads } from './sidebar-codex-thread-archive'
import {
  CODEX_TONE_PRIORITY,
  buildFolderRepoMark,
  codexProjectTaskPriority,
  codexTaskPriority,
  compareCodexThreadsByTask,
  higherCodexTone,
  makeCodexFallbackRecentRow,
  type CodexActivityTone,
  type CodexProjectRow,
  type CodexProjectWorktreeItem,
  type CodexSidebarModel
} from './sidebar-codex-types'
import {
  indexCodexThreads,
  countOpenTabs,
  type CodexSidebarInputs
} from './sidebar-codex-thread-index'
export * from './sidebar-codex-types'
export function buildCodexSidebarModel(args: CodexSidebarInputs): CodexSidebarModel {
  const index = indexCodexThreads(args)
  if (!index) {
    return { projects: [], recentItems: [], totalRecentCount: 0 }
  }
  const {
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
  } = index
  const projects: CodexProjectRow[] = []

  for (const repo of args.repos) {
    if (repo.hiddenAt || repo.orcadRetained) {
      continue
    }
    const matchingWorktrees = (selectWorktreesByRepo(args)[repo.id] ?? []).filter((wt) => {
      if (wt.isArchived) {
        return false
      }
      const hostId = getWorktreeExecutionHostId(wt, repo, args.defaultHostId)
      return (
        hostIdSet.has(hostId) &&
        !isBotOrOrchestrationWorktree(
          wt,
          hostId,
          botOwnedWorktreeIdentities,
          args.worktreeLineageById
        )
      )
    })
    if (matchingWorktrees.length === 0) {
      continue
    }

    const worktreesByHost = new Map<ExecutionHostId, CodexProjectWorktreeItem[]>()
    for (const wt of matchingWorktrees) {
      const hostId = getWorktreeExecutionHostId(wt, repo, args.defaultHostId)
      const canonicalHostId = args.canonicalHostById?.get(hostId) ?? hostId
      const openTabCount = countOpenTabs(
        wt.id,
        args.tabsByWorktree ?? {},
        args.browserTabsByWorktree ?? {},
        excludedBotSessionIds
      )
      const threadTone = toneByWorktreeId.get(wt.id) ?? 'idle'
      const branch = (wt.branch || '').replace(/^refs\/heads\//, '')
      const item: CodexProjectWorktreeItem = {
        id: wt.id,
        hostId,
        label: wt.displayName.trim() || branch || repo.displayName,
        branch,
        isMain: wt.isMainWorktree,
        isActive: args.activeWorktreeId === wt.id,
        isPinned: wt.isPinned,
        openTabCount,
        statusTone: threadTone !== 'idle' ? threadTone : wt.isUnread ? 'active' : 'idle',
        lastActivityAt: Math.max(wt.lastActivityAt ?? 0, latestThreadAtByWorktreeId.get(wt.id) ?? 0)
      }
      const list = worktreesByHost.get(canonicalHostId)
      if (list) {
        list.push(item)
      } else {
        worktreesByHost.set(canonicalHostId, [item])
      }
    }

    for (const [canonicalHostId, worktreeItems] of worktreesByHost) {
      worktreeItems.sort(
        (a, b) =>
          Number(b.isPinned) - Number(a.isPinned) ||
          b.lastActivityAt - a.lastActivityAt ||
          Number(b.isMain) - Number(a.isMain) ||
          a.label.localeCompare(b.label)
      )
      const primaryWorktree = worktreeItems.find((item) => item.isActive) ?? worktreeItems[0]
      const projectThreads = worktreeItems
        .flatMap((item) =>
          (threadsByWorktreeId.get(item.id) ?? []).filter((row) => row.hostId === item.hostId)
        )
        .sort((a, b) => b.timestamp - a.timestamp || a.title.localeCompare(b.title))
      projects.push({
        key: `repo:${repo.id}:${canonicalHostId}`,
        kind: 'repo',
        hostId: canonicalHostId,
        name: repo.displayName,
        repo,
        markRepo: repo,
        primaryWorktree,
        worktrees: worktreeItems,
        threads: projectThreads,
        openTabCount: worktreeItems.reduce((sum, item) => sum + item.openTabCount, 0),
        isActive: worktreeItems.some((item) => item.isActive),
        isPinned: worktreeItems.some((item) => item.isPinned),
        statusTone: worktreeItems.reduce<CodexActivityTone>(
          (acc, item) => higherCodexTone(acc, item.statusTone),
          'idle'
        ),
        lastActivityAt: worktreeItems.reduce((max, item) => Math.max(max, item.lastActivityAt), 0),
        addedAt: repo.addedAt
      })

      for (const item of worktreeItems) {
        if (
          worktreeIdsWithThread.has(item.id) ||
          (item.openTabCount === 0 && item.lastActivityAt <= 0 && !item.isActive)
        ) {
          continue
        }
        allRecentRows.push(
          makeCodexFallbackRecentRow({
            title:
              item.label === repo.displayName && item.branch
                ? `${repo.displayName} · ${item.branch}`
                : item.label,
            projectName: repo.displayName,
            worktreeId: item.id,
            hostId: item.hostId,
            markRepo: repo,
            statusTone: item.statusTone,
            isActive: item.isActive,
            isUnread: item.statusTone === 'active',
            timestamp: item.lastActivityAt
          })
        )
      }
    }
  }

  for (const folder of visibleFolders) {
    const wtId = folderWorkspaceKey(folder.id)
    const hostId = getFolderWorkspaceWorktreeHostId(folder)
    const canonicalHostId = args.canonicalHostById?.get(hostId) ?? hostId
    const markRepo = folderMarkByWorktreeId.get(wtId) ?? buildFolderRepoMark(folder)
    const openTabCount = countOpenTabs(
      wtId,
      args.tabsByWorktree ?? {},
      args.browserTabsByWorktree ?? {},
      excludedBotSessionIds
    )
    const threadTone = toneByWorktreeId.get(wtId) ?? 'idle'
    const statusTone = threadTone !== 'idle' ? threadTone : folder.isUnread ? 'active' : 'idle'
    const lastActivityAt = Math.max(
      folder.lastActivityAt ?? 0,
      latestThreadAtByWorktreeId.get(wtId) ?? 0
    )
    const isActive = args.activeWorktreeId === wtId
    const item: CodexProjectWorktreeItem = {
      id: wtId,
      hostId,
      label: folder.name,
      branch: '',
      isMain: true,
      isActive,
      isPinned: folder.isPinned,
      openTabCount,
      statusTone,
      lastActivityAt
    }
    const folderThreads = (threadsByWorktreeId.get(wtId) ?? [])
      .filter((row) => row.hostId === hostId)
      .sort(compareCodexThreadsByTask)
    projects.push({
      key: `folder:${folder.id}`,
      kind: 'folder',
      hostId: canonicalHostId,
      name: folder.name,
      repo: null,
      folderId: folder.id,
      markRepo,
      primaryWorktree: item,
      worktrees: [item],
      threads: folderThreads,
      openTabCount,
      isActive,
      isPinned: folder.isPinned,
      statusTone,
      lastActivityAt,
      addedAt: folder.createdAt
    })
    if (!worktreeIdsWithThread.has(wtId) && (openTabCount > 0 || lastActivityAt > 0 || isActive)) {
      allRecentRows.push(
        makeCodexFallbackRecentRow({
          title: folder.name,
          projectName: folder.name,
          worktreeId: wtId,
          hostId,
          markRepo,
          statusTone,
          isActive,
          isUnread: folder.isUnread,
          timestamp: lastActivityAt
        })
      )
    }
  }

  mergeArchivedCodexThreads({
    projects,
    liveRows: allRecentRows,
    archivedThreads: args.archivedThreads,
    chatNames: args.chatNames,
    excludedBotSessionIds,
    hostIdSet,
    botHomeWorktreeIds,
    activeWorktreeId: args.activeWorktreeId,
    selectedPaneKey: args.selectedPaneKey
  })
  applyCodexThreadProjectOverrides(projects, args.threadProjectOverrides)

  // Always bubble running-task windows to the top inside each expanded project, and running-task projects to the top of each host.
  for (const project of projects) {
    project.threads.sort(compareCodexThreadsByTask)
  }
  projects.sort(
    (a, b) =>
      codexProjectTaskPriority(b) - codexProjectTaskPriority(a) ||
      Number(b.isPinned) - Number(a.isPinned) ||
      b.lastActivityAt - a.lastActivityAt ||
      b.addedAt - a.addedAt ||
      a.name.localeCompare(b.name)
  )
  allRecentRows.sort(
    (a, b) =>
      codexTaskPriority(b.statusTone) - codexTaskPriority(a.statusTone) ||
      b.timestamp - a.timestamp ||
      CODEX_TONE_PRIORITY[b.statusTone] - CODEX_TONE_PRIORITY[a.statusTone] ||
      a.title.localeCompare(b.title)
  )

  const recentItems = args.onlyActiveRecent
    ? allRecentRows.filter(
        (r) =>
          r.statusTone === 'working' || r.statusTone === 'attention' || r.isUnread || r.isActive
      )
    : allRecentRows
  return { projects, recentItems, totalRecentCount: allRecentRows.length }
}
