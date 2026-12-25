import { projectThreadTitle } from './sidebar-project-chats'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SIDEBAR_ZONE_ORDER,
  moveSidebarZoneByOffset,
  moveSidebarZoneInOrder,
  moveSidebarZoneToFirst,
  normalizeSidebarZoneOrder
} from './sidebar-four-zone-model'
import { buildCodexSidebarModel, formatCodexRelativeTime } from './sidebar-codex-model'
import { groupCodexProjectsByHost, resolveCodexZoneHostMeta } from './sidebar-codex-host-groups'
import {
  extractStructuredSessionIdFromKey,
  extractStructuredSessionIdFromTabId,
  mergeArchivedCodexThreads
} from './sidebar-codex-thread-archive'
import {
  ensureCodexExpanded,
  resolveCodexProjectExpanded,
  setCodexAllProjectsExpanded,
  toggleCodexBotHostCollapsed,
  toggleCodexHostCollapsed,
  toggleCodexProjectExpanded
} from './sidebar-codex-collapse-state'
import {
  botOwnChatTree,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from '../../../../../shared/bots/bot-chat-tree'
import { botChatSearchHits } from '../../../../../shared/bots/bot-chat-tree-view'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'

function makeRepo(overrides: Partial<Repo> & { id: string; displayName: string }): Repo {
  return {
    path: `/repos/${overrides.id}`,
    badgeColor: 'auto',
    addedAt: 1000,
    ...overrides
  } as Repo
}

function makeWorktree(overrides: Partial<Worktree> & { id: string; repoId: string }): Worktree {
  return {
    displayName: overrides.id,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1000,
    path: `/wt/${overrides.id}`,
    head: 'abc',
    branch: 'refs/heads/main',
    isBare: false,
    isMainWorktree: true,
    ...overrides
  } as Worktree
}

function makeFolder(
  overrides: Partial<FolderWorkspace> & { id: string; name: string }
): FolderWorkspace {
  return {
    projectGroupId: 'default',
    folderPath: `/folders/${overrides.id}`,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1000,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeThread(args: {
  paneKey: string
  paneTitle: string
  worktree: Worktree
  repo: Repo | null
  state?: AgentPaneThread['currentAgentState']
  latestTimestamp: number
  unread?: boolean
}): AgentPaneThread {
  return {
    paneKey: args.paneKey,
    paneTitle: args.paneTitle,
    worktree: args.worktree,
    repo: args.repo,
    tab: { id: args.paneKey.split(':')[0] } as AgentPaneThread['tab'],
    agentType: 'claude',
    currentAgentState: args.state ?? null,
    currentAgentEntry: null,
    responsePreview: '',
    latestTimestamp: args.latestTimestamp,
    latestEvent: null,
    events: [],
    unread: args.unread ?? false
  }
}

describe('sidebar zone custom ordering', () => {
  it('normalizes partial, duplicate, invalid, or legacy teams orders while preserving every zone', () => {
    expect(normalizeSidebarZoneOrder(['mac', 'win', 'teams', 'mac', 'bogus'])).toEqual([
      'mac',
      'win',
      'bots',
      'dispatch',
      'running',
      'all'
    ])
    expect(DEFAULT_SIDEBAR_ZONE_ORDER).toEqual(['bots', 'dispatch', 'running', 'win', 'mac', 'all'])
    expect(normalizeSidebarZoneOrder(null)).toEqual([...DEFAULT_SIDEBAR_ZONE_ORDER])
  })

  it('supports drag reorder, move-to-first, and single-step moves', () => {
    const start = [...DEFAULT_SIDEBAR_ZONE_ORDER]
    expect(moveSidebarZoneToFirst(start, 'mac')).toEqual([
      'mac',
      'bots',
      'dispatch',
      'running',
      'win',
      'all'
    ])
    expect(moveSidebarZoneInOrder(start, 'win', 'bots')).toEqual([
      'win',
      'bots',
      'dispatch',
      'running',
      'mac',
      'all'
    ])
    expect(moveSidebarZoneByOffset(start, 'dispatch', -1)).toEqual([
      'dispatch',
      'bots',
      'running',
      'win',
      'mac',
      'all'
    ])
    expect(moveSidebarZoneByOffset(start, 'all', 1)).toEqual(start)
  })
})

describe('buildCodexSidebarModel', () => {
  const macHost = 'runtime:mac-1' as ExecutionHostId
  const winHost = 'local' as ExecutionHostId

  it('filters projects and threads by host, excludes bot homes and hidden/archived items, and counts tabs', () => {
    const repoWin = makeRepo({ id: 'r-win', displayName: 'orca-custom', executionHostId: winHost })
    const repoMac = makeRepo({ id: 'r-mac', displayName: 'mac-app', executionHostId: macHost })
    const repoHidden = makeRepo({
      id: 'r-hidden',
      displayName: 'secret',
      executionHostId: winHost,
      hiddenAt: 500
    })

    const wtMain = makeWorktree({
      id: 'wt-main',
      repoId: 'r-win',
      displayName: 'main',
      branch: 'refs/heads/main',
      hostId: winHost,
      lastActivityAt: 3000
    })
    const wtFeat = makeWorktree({
      id: 'wt-feat',
      repoId: 'r-win',
      displayName: 'feat-ui',
      branch: 'refs/heads/feat/ui',
      isMainWorktree: false,
      hostId: winHost,
      lastActivityAt: 5000
    })
    const wtArchived = makeWorktree({
      id: 'wt-archived',
      repoId: 'r-win',
      displayName: 'old',
      isArchived: true,
      hostId: winHost,
      lastActivityAt: 9000
    })
    const wtMac = makeWorktree({
      id: 'wt-mac',
      repoId: 'r-mac',
      displayName: 'mac-main',
      hostId: macHost,
      lastActivityAt: 6000
    })

    const folderUser = makeFolder({
      id: 'f-user',
      name: '桌面整理',
      executionHostId: winHost,
      lastActivityAt: 4000
    })
    const folderBotHome = makeFolder({
      id: 'f-bot',
      name: 'Bot Home',
      executionHostId: winHost,
      lastActivityAt: 8000
    })

    const threadWorking = makeThread({
      paneKey: 'tab-1:leaf-1',
      paneTitle: '优化 Win/Mac 侧边栏',
      worktree: wtFeat,
      repo: repoWin,
      state: 'working',
      latestTimestamp: 7000
    })
    const threadMac = makeThread({
      paneKey: 'tab-2:leaf-1',
      paneTitle: 'Mac 调试',
      worktree: wtMac,
      repo: repoMac,
      state: 'working',
      latestTimestamp: 9500
    })

    const model = buildCodexSidebarModel({
      repos: [repoWin, repoMac, repoHidden],
      worktreesByRepo: {
        'r-win': [wtMain, wtFeat, wtArchived],
        'r-mac': [wtMac],
        'r-hidden': [makeWorktree({ id: 'wt-h', repoId: 'r-hidden', hostId: winHost })]
      },
      folderWorkspaces: [folderUser, folderBotHome],
      botHomeOwners: [{ folderWorkspaceId: 'f-bot', hostId: winHost }],
      allThreads: [threadWorking, threadMac],
      tabsByWorktree: {
        'wt-main': [{}, {}],
        'wt-feat': [{}]
      },
      browserTabsByWorktree: {
        'wt-feat': [{}]
      },
      hostIds: [winHost],
      defaultHostId: winHost,
      activeWorktreeId: 'wt-main',
      selectedPaneKey: null,
      onlyActiveRecent: false
    })

    expect(model.projects.map((p) => p.name)).toEqual(['orca-custom', '桌面整理'])
    expect(model.projects[0].worktrees).toHaveLength(2)
    expect(model.projects[0].openTabCount).toBe(4)
    expect(model.projects[0].primaryWorktree.id).toBe('wt-main')
    expect(model.projects[0].statusTone).toBe('working')

    expect(model.recentItems.map((r) => r.title)).toEqual([
      '优化 Win/Mac 侧边栏',
      '桌面整理',
      'main'
    ])
    expect(model.recentItems[0].statusTone).toBe('working')
  })

  it('filters recent items to active/working/unread when onlyActiveRecent is enabled', () => {
    const repo = makeRepo({ id: 'r1', displayName: 'demo', executionHostId: winHost })
    const wt = makeWorktree({ id: 'w1', repoId: 'r1', hostId: winHost, lastActivityAt: 2000 })
    const activeThread = makeThread({
      paneKey: 't1:l1',
      paneTitle: '运行中任务',
      worktree: wt,
      repo,
      state: 'working',
      latestTimestamp: 3000
    })
    const idleThread = makeThread({
      paneKey: 't2:l1',
      paneTitle: '历史已完成任务',
      worktree: wt,
      repo,
      state: null,
      latestTimestamp: 2500
    })

    const filtered = buildCodexSidebarModel({
      repos: [repo],
      worktreesByRepo: { r1: [wt] },
      folderWorkspaces: [],
      botHomeOwners: [],
      allThreads: [activeThread, idleThread],
      tabsByWorktree: {},
      browserTabsByWorktree: {},
      hostIds: [winHost],
      defaultHostId: winHost,
      activeWorktreeId: null,
      selectedPaneKey: null,
      onlyActiveRecent: true
    })

    expect(filtered.totalRecentCount).toBe(2)
    expect(filtered.recentItems.map((item) => item.title)).toEqual(['运行中任务'])
  })

  it('excludes bot team member chats, orchestration workers, and bot-owned worktrees from Win/Mac zones', () => {
    const repo = makeRepo({ id: 'r-fs', displayName: 'fengshen-github', executionHostId: winHost })
    const wtMain = makeWorktree({
      id: 'wt-main',
      repoId: 'r-fs',
      displayName: 'main',
      hostId: winHost,
      lastActivityAt: 3000
    })
    const wtBotWorker = makeWorktree({
      id: 'wt-explore',
      repoId: 'r-fs',
      displayName: 'fengshen-github-explore',
      isMainWorktree: false,
      hostId: winHost,
      lastActivityAt: 6000
    })

    const userThread = makeThread({
      paneKey: 'tab-user:leaf-1',
      paneTitle: '正常用户对话',
      worktree: wtMain,
      repo,
      state: 'working',
      latestTimestamp: 4000
    })
    const teamMemberThread = makeThread({
      paneKey: 'structured-agent-session-bot-group-member-1:bot-group-member-1',
      paneTitle: '团队群聊成员回复',
      worktree: wtMain,
      repo,
      state: 'working',
      latestTimestamp: 8000
    })
    const workerThread: AgentPaneThread = {
      ...makeThread({
        paneKey: 'tab-worker:leaf-2',
        paneTitle: '你是风神项目的开发 Worker，负责...',
        worktree: wtMain,
        repo,
        state: 'working',
        latestTimestamp: 9000
      }),
      currentAgentEntry: {
        orchestration: { taskId: 't1', dispatchId: 'd1' }
      } as AgentPaneThread['currentAgentEntry']
    }

    const model = buildCodexSidebarModel({
      repos: [repo],
      worktreesByRepo: { 'r-fs': [wtMain, wtBotWorker] },
      folderWorkspaces: [],
      botHomeOwners: [],
      excludedBotSessionIds: new Set(['bot-group-member-1']),
      worktreeLineageById: {
        'wt-explore': {
          worktreeId: 'wt-explore',
          worktreeInstanceId: 'inst-1',
          parentWorktreeId: 'folder:bot-1',
          parentWorktreeInstanceId: 'inst-0',
          origin: 'orchestration',
          capture: { source: 'orchestration-context', confidence: 'explicit' },
          createdAt: 5000
        }
      },
      allThreads: [userThread, teamMemberThread, workerThread],
      tabsByWorktree: {
        'wt-main': [{ id: 'tab-user' }, { id: 'structured-agent-session-bot-group-member-1' }],
        'wt-explore': [{ id: 'tab-worker' }]
      },
      browserTabsByWorktree: {},
      hostIds: [winHost],
      defaultHostId: winHost,
      activeWorktreeId: 'wt-main',
      selectedPaneKey: null,
      onlyActiveRecent: false
    })

    expect(model.projects).toHaveLength(1)
    expect(model.projects[0].worktrees.map((wt) => wt.id)).toEqual(['wt-main'])
    expect(model.projects[0].openTabCount).toBe(1)
    expect(model.recentItems.map((item) => item.title)).toEqual(['正常用户对话'])
  })

  it('keeps Bot Team sessions and their workers strictly out of individual Bot chat tree and search', () => {
    const teamWorker: BotChatTreeWorker = {
      key: 'w-team',
      title: '团队派发 Worker',
      state: 'running',
      startedAt: 2000,
      paneKey: 'tab:leaf',
      worktreeId: 'wt-1',
      dispatchId: 'd-1'
    }
    const homeChat: BotChatTreeChat = {
      chatId: 'bot-home-1',
      title: 'Home Chat',
      origin: 'home',
      closed: false,
      live: 'idle',
      unread: false,
      lastActiveAt: 1000,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const teamRoomChat: BotChatTreeChat = {
      ...homeChat,
      chatId: 'bot-group-member-42',
      title: 'Team Room',
      origin: 'side',
      running: [teamWorker],
      runningTotal: 1
    }

    const own = botOwnChatTree({
      chats: [homeChat, teamRoomChat],
      workspaceChats: { 'wt-1': 'bot-group-member-42', 'wt-home': 'bot-home-1' }
    })
    expect(own.chats).toHaveLength(1)
    expect(own.chats[0].chatId).toBe('bot-home-1')
    expect(own.chats[0].running).toEqual([])
    expect(own.chats[0].runningTotal).toBe(0)
    expect(own.workspaceChats).toEqual({ 'wt-home': 'bot-home-1' })

    const searchHits = botChatSearchHits(
      {
        chats: [homeChat, teamRoomChat],
        matches: [{ chatId: 'bot-group-member-42', workerKeys: ['w-team'] }],
        more: 0
      },
      homeChat
    )
    expect(searchHits).toEqual([])
  })

  it('separates local Mac and remote Mac projects into distinct host sections', () => {
    const localMac = 'local' as ExecutionHostId
    const remoteMac = 'runtime:mac-mini' as ExecutionHostId
    const hostMeta = resolveCodexZoneHostMeta(
      [
        { id: localMac, label: 'This Mac', kind: 'local', health: 'local' },
        { id: remoteMac, label: 'Mac Mini 远程', kind: 'runtime', health: 'available' }
      ],
      [localMac, remoteMac]
    )
    expect(hostMeta.multiHost).toBe(true)
    expect(hostMeta.hosts.map((h) => `${h.label}:${h.tag}`)).toEqual([
      'This Mac:本地',
      'Mac Mini 远程:远程'
    ])

    const repoLocal = makeRepo({
      id: 'r-local',
      displayName: '手机专区',
      executionHostId: localMac
    })
    const repoRemote = makeRepo({
      id: 'r-remote',
      displayName: '复盘专项',
      executionHostId: remoteMac
    })
    const model = buildCodexSidebarModel({
      repos: [repoLocal, repoRemote],
      worktreesByRepo: {
        'r-local': [
          makeWorktree({ id: 'wt-l', repoId: 'r-local', hostId: localMac, lastActivityAt: 1000 })
        ],
        'r-remote': [
          makeWorktree({ id: 'wt-r', repoId: 'r-remote', hostId: remoteMac, lastActivityAt: 2000 })
        ]
      },
      folderWorkspaces: [],
      botHomeOwners: [],
      canonicalHostById: hostMeta.canonicalHostById,
      allThreads: [],
      tabsByWorktree: {},
      browserTabsByWorktree: {},
      hostIds: [localMac, remoteMac],
      defaultHostId: localMac,
      activeWorktreeId: null,
      selectedPaneKey: null,
      onlyActiveRecent: false
    })

    const sections = groupCodexProjectsByHost(model.projects, hostMeta)
    expect(sections.map((s) => s.host.tag)).toEqual(['本地', '远程'])
    expect(sections[0].projects.map((p) => p.name)).toEqual(['手机专区'])
    expect(sections[1].projects.map((p) => p.name)).toEqual(['复盘专项'])
  })

  it('formats concise Chinese/short relative timestamps', () => {
    const now = 1_700_000_000_000
    expect(formatCodexRelativeTime(now - 10_000, now)).toBe('刚刚')
    expect(formatCodexRelativeTime(now - 5 * 60_000, now)).toBe('5m')
    expect(formatCodexRelativeTime(now - 3 * 3600_000, now)).toBe('3h')
    expect(formatCodexRelativeTime(now - 4 * 86400_000, now)).toBe('4d')
  })

  it('extracts structured session IDs from legacy/host keys and backfills archived rows with null sessionId', () => {
    expect(
      extractStructuredSessionIdFromKey(
        'thread:structured-agent-session-sess-abc-123:01234567-89ab-4cde-a012-3456789abcde'
      )
    ).toBe('sess-abc-123')
    expect(extractStructuredSessionIdFromKey('thread:agent-session:sess-xyz-789:leaf-1')).toBe(
      'sess-xyz-789'
    )
    expect(extractStructuredSessionIdFromTabId('structured-agent-session-sess-1')).toBe('sess-1')
    expect(extractStructuredSessionIdFromTabId('agent-session:sess-2')).toBe('sess-2')

    const localHost = 'local' as ExecutionHostId
    const repo = makeRepo({ id: 'r1', displayName: '手机专区', executionHostId: localHost })
    const wt = makeWorktree({ id: 'wt-1', repoId: 'r1', hostId: localHost, lastActivityAt: 1000 })
    const model = buildCodexSidebarModel({
      repos: [repo],
      worktreesByRepo: { r1: [wt] },
      folderWorkspaces: [],
      botHomeOwners: [],
      allThreads: [],
      tabsByWorktree: {},
      browserTabsByWorktree: {},
      hostIds: [localHost],
      defaultHostId: localHost,
      activeWorktreeId: null,
      selectedPaneKey: null,
      onlyActiveRecent: false
    })
    mergeArchivedCodexThreads({
      projects: model.projects,
      liveRows: model.recentItems,
      archivedThreads: [
        {
          key: 'thread:structured-agent-session-sess-recover:aaaaaaaa-bbbb-4ccc-addd-eeeeeeeeeeee',
          title: '关于桌面的，我新换了一个',
          projectName: '手机专区',
          worktreeId: 'wt-1',
          hostId: localHost,
          sessionId: null,
          agentType: 'antigravity',
          timestamp: 2000
        }
      ],
      hostIdSet: new Set([localHost]),
      botHomeWorktreeIds: new Set(),
      activeWorktreeId: null,
      selectedPaneKey: null
    })
    expect(model.projects[0].threads).toHaveLength(1)
    expect(model.projects[0].threads[0].archivedSessionId).toBe('sess-recover')
  })

  it('defaults to expanding only projects with running tasks and sorts running-task windows first', () => {
    const localHost = 'local' as ExecutionHostId
    const repoIdle = makeRepo({ id: 'r-idle', displayName: '空闲项目', executionHostId: localHost })
    const repoBusy = makeRepo({ id: 'r-busy', displayName: '运行项目', executionHostId: localHost })
    const wtIdle = makeWorktree({
      id: 'wt-idle',
      repoId: 'r-idle',
      hostId: localHost,
      lastActivityAt: 9000
    })
    const wtBusy = makeWorktree({
      id: 'wt-busy',
      repoId: 'r-busy',
      hostId: localHost,
      lastActivityAt: 1000
    })
    const threadNewerIdle = makeThread({
      paneKey: 't-idle:l1',
      paneTitle: '已完成对话',
      worktree: wtBusy,
      repo: repoBusy,
      state: null,
      latestTimestamp: 8000
    })
    const threadRunning = makeThread({
      paneKey: 't-run:l1',
      paneTitle: '当前跑任务的窗口',
      worktree: wtBusy,
      repo: repoBusy,
      state: 'working',
      latestTimestamp: 2000
    })
    const model = buildCodexSidebarModel({
      repos: [repoIdle, repoBusy],
      worktreesByRepo: { 'r-idle': [wtIdle], 'r-busy': [wtBusy] },
      folderWorkspaces: [],
      botHomeOwners: [],
      allThreads: [threadNewerIdle, threadRunning],
      tabsByWorktree: {},
      browserTabsByWorktree: {},
      hostIds: [localHost],
      defaultHostId: localHost,
      activeWorktreeId: null,
      selectedPaneKey: null,
      onlyActiveRecent: false
    })
    // Running-task project bubbles to top and auto-expands; idle project stays collapsed by default.
    expect(model.projects.map((p) => p.name)).toEqual(['运行项目', '空闲项目'])
    expect(resolveCodexProjectExpanded(model.projects[0], {})).toBe(true)
    expect(resolveCodexProjectExpanded(model.projects[1], {})).toBe(false)
    // Inside the expanded project, the running-task window sorts above newer idle conversations.
    expect(model.projects[0].threads.map((t) => t.title)).toEqual([
      '当前跑任务的窗口',
      '已完成对话'
    ])
    // Manual override beats smart default.
    expect(resolveCodexProjectExpanded(model.projects[0], { [model.projects[0].key]: false })).toBe(
      false
    )
    expect(resolveCodexProjectExpanded(model.projects[1], { [model.projects[1].key]: true })).toBe(
      true
    )

    toggleCodexHostCollapsed('runtime:mac-1')
    toggleCodexProjectExpanded('repo:r1:local', false)
    toggleCodexBotHostCollapsed('runtime:win-1')
    setCodexAllProjectsExpanded(['repo:r2:local'], false)
    ensureCodexExpanded('runtime:mac-1', 'repo:r1:local')
    toggleCodexBotHostCollapsed('runtime:win-1')
  })
})

it('retains unseen project chats across activity eviction without duplicating archived or foreign sessions', () => {
  const hostId = 'runtime:mac'
  const repo = makeRepo({ id: 'repo', displayName: 'Daily', executionHostId: hostId })
  const wt = makeWorktree({ id: 'w', repoId: repo.id, hostId })
  const tab: Tab = {
    id: 'slot',
    entityId: 'one',
    contentType: 'agent-session',
    label: 'Chat',
    customLabel: null,
    worktreeId: wt.id,
    executionHostId: hostId,
    groupId: 'g',
    color: null,
    sortOrder: 0,
    createdAt: 10
  }
  const model = buildCodexSidebarModel({
    repos: [repo],
    worktreesByRepo: { repo: [wt] },
    folderWorkspaces: [],
    botHomeOwners: [],
    hostIds: [hostId, 'local'],
    defaultHostId: 'local',
    activeWorktreeId: null,
    selectedPaneKey: null,
    onlyActiveRecent: false,
    allThreads: [],
    chatNames: new Map([
      [tab, { owner: hostId, sessionId: 'one', savedName: 'Daily collection' }],
      [
        { ...tab, id: 'slot2', entityId: 'two' },
        { owner: hostId, sessionId: 'two', savedName: 'Daily collection', userNamed: true }
      ],
      [
        { ...tab, id: 'slot3', entityId: 'three', executionHostId: 'local' },
        { owner: 'local', sessionId: 'three', savedName: 'Foreign' }
      ]
    ]),
    archivedThreads: ['one', 'two'].map((sessionId) => ({
      key: sessionId,
      hostId,
      sessionId,
      title: 'Chat',
      openingLabel: '收集本周任务进度',
      worktreeId: wt.id,
      projectName: 'Daily',
      timestamp: 2,
      agentType: 'codex'
    }))
  })
  const rows = model.projects[0].threads
  expect(rows.map((row) => row.archivedSessionId)).toEqual(['one', 'two'])
  expect(rows.map((row) => projectThreadTitle(row, 'zh-CN'))).toEqual([
    'Daily collection',
    'Daily collection'
  ])
  expect(projectThreadTitle(rows[0], 'en')).toBe('Daily collection')
})
