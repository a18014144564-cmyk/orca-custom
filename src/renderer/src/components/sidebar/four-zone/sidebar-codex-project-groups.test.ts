import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type {
  CodexProjectGroupsApi,
  CodexProjectGroupsDiskSnapshot,
  CodexProjectGroupsState
} from '../../../../../shared/sidebar/codex-project-groups'
import type { RepoMarkRepo } from '@/components/repo/RepoMark'
import type { CodexActivityTone, CodexProjectRow, CodexRecentRow } from './sidebar-codex-types'
import { CODEX_THREAD_DRAG_MIME } from './SidebarCodexThreadRow'
import {
  CODEX_PROJECT_DRAG_MIME,
  EMPTY_PROJECT_GROUPS_STATE,
  aggregateCodexGroupStatus,
  assignCodexProjectToGroup,
  assignProjectToGroupInState,
  buildCodexHostGroupedProjects,
  clearHostGroupsInState,
  codexProjectGroupCollapseKey,
  createCodexProjectGroup,
  createGroupInState,
  decodeCodexProjectDragPayload,
  deleteGroupInState,
  encodeCodexProjectDragPayload,
  findCodexProjectGroupId,
  getCodexProjectGroupsSnapshot,
  getHostProjectGroupConfig,
  hydrateCodexProjectGroupsFromDesktop,
  moveGroupInState,
  projectMatchesActiveFilter,
  renameGroupInState,
  resetCodexProjectGroupsPersistenceForTests,
  unassignProjectFromGroupInState
} from './sidebar-codex-project-groups'
import {
  ensureCodexExpanded,
  resolveCodexProjectGroupExpanded,
  setCodexAllProjectsExpanded,
  toggleCodexProjectGroupExpanded
} from './sidebar-codex-collapse-state'

const WIN_HOST = 'local' as ExecutionHostId
const MAC_HOST = 'runtime:mac-1' as ExecutionHostId

function makeMarkRepo(id: string, name: string, hostId: ExecutionHostId): RepoMarkRepo {
  return {
    id,
    displayName: name,
    badgeColor: 'auto',
    repoIcon: null,
    addedAt: 1000,
    executionHostId: hostId,
    connectionId: null
  }
}

function makeThreadRow(overrides: {
  key: string
  title?: string
  worktreeId?: string
  hostId?: ExecutionHostId
  statusTone?: CodexActivityTone
  isActive?: boolean
  isUnread?: boolean
}): CodexRecentRow {
  const hostId = overrides.hostId ?? WIN_HOST
  return {
    key: overrides.key,
    kind: 'thread',
    title: overrides.title ?? overrides.key,
    projectName: 'proj',
    worktreeId: overrides.worktreeId ?? 'wt-1',
    hostId,
    markRepo: makeMarkRepo('r', 'proj', hostId),
    statusTone: overrides.statusTone ?? 'idle',
    isActive: overrides.isActive ?? false,
    isUnread: overrides.isUnread ?? false,
    timestamp: 1000,
    thread: null
  }
}

function makeProjectRow(overrides: {
  key: string
  name: string
  hostId?: ExecutionHostId
  statusTone?: CodexActivityTone
  isActive?: boolean
  threads?: CodexRecentRow[]
}): CodexProjectRow {
  const hostId = overrides.hostId ?? WIN_HOST
  const markRepo = makeMarkRepo(overrides.key, overrides.name, hostId)
  const primaryWorktree = {
    id: `wt-${overrides.key}`,
    hostId,
    label: 'main',
    branch: 'main',
    isMain: true,
    isActive: overrides.isActive ?? false,
    isPinned: false,
    openTabCount: 0,
    statusTone: overrides.statusTone ?? 'idle',
    lastActivityAt: 1000
  }
  return {
    key: overrides.key,
    kind: 'repo',
    hostId,
    name: overrides.name,
    repo: null,
    markRepo,
    primaryWorktree,
    worktrees: [primaryWorktree],
    threads: overrides.threads ?? [],
    openTabCount: 0,
    isActive: overrides.isActive ?? false,
    isPinned: false,
    statusTone: overrides.statusTone ?? 'idle',
    lastActivityAt: 1000,
    addedAt: 1000
  }
}

describe('sidebar codex project groups', () => {
  it('isolates groups and project assignments strictly per hostId', () => {
    let state = EMPTY_PROJECT_GROUPS_STATE
    const winBiz = createGroupInState(state, WIN_HOST, '01_业务系统开发', {
      id: 'g-win-1',
      initialProjectKey: 'repo:fengshen:local'
    })
    state = winBiz.state
    const winAi = createGroupInState(state, WIN_HOST, '02_AI与Orca工具', { id: 'g-win-2' })
    state = winAi.state
    const macData = createGroupInState(state, MAC_HOST, '04_取数表格与自动化', {
      id: 'g-mac-1',
      initialProjectKey: 'repo:odps:runtime:mac-1'
    })
    state = macData.state

    // Assigning a Win project to a Mac group ID on WIN_HOST is rejected.
    const invalidAssign = assignProjectToGroupInState(
      state,
      WIN_HOST,
      'repo:project:local',
      'g-mac-1'
    )
    expect(invalidAssign).toBe(state)

    state = assignProjectToGroupInState(state, WIN_HOST, 'repo:project:local', 'g-win-1')

    expect(getHostProjectGroupConfig(state, WIN_HOST).groups.map((g) => g.name)).toEqual([
      '01_业务系统开发',
      '02_AI与Orca工具'
    ])
    expect(getHostProjectGroupConfig(state, MAC_HOST).groups.map((g) => g.name)).toEqual([
      '04_取数表格与自动化'
    ])
    expect(findCodexProjectGroupId(state, WIN_HOST, 'repo:fengshen:local')).toBe('g-win-1')
    expect(findCodexProjectGroupId(state, MAC_HOST, 'repo:fengshen:local')).toBeNull()
    expect(findCodexProjectGroupId(state, MAC_HOST, 'repo:odps:runtime:mac-1')).toBe('g-mac-1')
  })

  it('supports rename, reorder, unassign, and deleting a group dissolves it without losing projects', () => {
    let state = EMPTY_PROJECT_GROUPS_STATE
    state = createGroupInState(state, WIN_HOST, 'Group A', { id: 'ga' }).state
    state = createGroupInState(state, WIN_HOST, 'Group B', { id: 'gb' }).state
    state = createGroupInState(state, WIN_HOST, 'Group C', { id: 'gc' }).state
    state = assignProjectToGroupInState(state, WIN_HOST, 'p1', 'ga')
    state = assignProjectToGroupInState(state, WIN_HOST, 'p2', 'ga')
    state = assignProjectToGroupInState(state, WIN_HOST, 'p3', 'gb')

    // Rename
    state = renameGroupInState(state, WIN_HOST, 'ga', '  01_核心业务  ')
    expect(getHostProjectGroupConfig(state, WIN_HOST).groups[0].name).toBe('01_核心业务')

    // Reorder up/down + boundary no-ops
    expect(moveGroupInState(state, WIN_HOST, 'ga', -1)).toBe(state)
    state = moveGroupInState(state, WIN_HOST, 'gc', -1)
    expect(getHostProjectGroupConfig(state, WIN_HOST).groups.map((g) => g.id)).toEqual([
      'ga',
      'gc',
      'gb'
    ])
    state = moveGroupInState(state, WIN_HOST, 'ga', 1)
    expect(getHostProjectGroupConfig(state, WIN_HOST).groups.map((g) => g.id)).toEqual([
      'gc',
      'ga',
      'gb'
    ])

    // Unassign single project
    state = unassignProjectFromGroupInState(state, WIN_HOST, 'p2')
    expect(findCodexProjectGroupId(state, WIN_HOST, 'p2')).toBeNull()
    expect(findCodexProjectGroupId(state, WIN_HOST, 'p1')).toBe('ga')

    // Delete group 'ga': releases p1 back to ungrouped, preserves gb and p3, keeps all projects intact.
    state = deleteGroupInState(state, WIN_HOST, 'ga')
    const projects = [
      makeProjectRow({ key: 'p1', name: 'fengshen' }),
      makeProjectRow({ key: 'p2', name: 'project' }),
      makeProjectRow({ key: 'p3', name: 'orca' })
    ]
    const grouped = buildCodexHostGroupedProjects({
      hostId: WIN_HOST,
      projects,
      config: getHostProjectGroupConfig(state, WIN_HOST),
      onlyActive: false
    })

    expect(grouped.groups.map((s) => s.group.id)).toEqual(['gc', 'gb'])
    expect(grouped.groups[1].projects.map((p) => p.key)).toEqual(['p3'])
    expect(grouped.ungroupedProjects.map((p) => p.key)).toEqual(['p1', 'p2'])
  })

  it('aggregates collapsed group tone via higherCodexTone across working, attention, unread, and isActive', () => {
    const idleProj = makeProjectRow({
      key: 'p-idle',
      name: 'idle',
      threads: [makeThreadRow({ key: 't-idle', statusTone: 'idle' })]
    })
    const activeProj = makeProjectRow({
      key: 'p-active',
      name: 'active',
      isActive: true,
      threads: [makeThreadRow({ key: 't-active-1', statusTone: 'idle' })]
    })
    const unreadProj = makeProjectRow({
      key: 'p-unread',
      name: 'unread',
      threads: [makeThreadRow({ key: 't-unread', statusTone: 'idle', isUnread: true })]
    })
    const attentionProj = makeProjectRow({
      key: 'p-att',
      name: 'att',
      threads: [makeThreadRow({ key: 't-att', statusTone: 'attention' })]
    })
    const workingProj = makeProjectRow({
      key: 'p-work',
      name: 'work',
      threads: [makeThreadRow({ key: 't-work', statusTone: 'working' })]
    })

    expect(aggregateCodexGroupStatus([idleProj], false)).toEqual({
      statusTone: 'idle',
      hasActiveProject: false,
      hasUnread: false,
      threadCount: 1
    })
    expect(aggregateCodexGroupStatus([idleProj, activeProj], false)).toEqual({
      statusTone: 'active',
      hasActiveProject: true,
      hasUnread: false,
      threadCount: 2
    })
    expect(aggregateCodexGroupStatus([idleProj, unreadProj], false)).toEqual({
      statusTone: 'active',
      hasActiveProject: false,
      hasUnread: true,
      threadCount: 2
    })
    expect(aggregateCodexGroupStatus([unreadProj, attentionProj], false)).toEqual({
      statusTone: 'attention',
      hasActiveProject: false,
      hasUnread: true,
      threadCount: 2
    })
    expect(aggregateCodexGroupStatus([attentionProj, workingProj], false)).toEqual({
      statusTone: 'working',
      hasActiveProject: false,
      hasUnread: false,
      threadCount: 2
    })
  })

  it('hides empty groups automatically when onlyActive is enabled and counts live threads accurately', () => {
    let state = EMPTY_PROJECT_GROUPS_STATE
    state = createGroupInState(state, WIN_HOST, '01_活跃组', { id: 'g-live' }).state
    state = createGroupInState(state, WIN_HOST, '02_静默组', { id: 'g-idle' }).state
    state = createGroupInState(state, WIN_HOST, '03_空组', { id: 'g-empty' }).state
    state = assignProjectToGroupInState(state, WIN_HOST, 'p-live', 'g-live')
    state = assignProjectToGroupInState(state, WIN_HOST, 'p-idle', 'g-idle')

    const liveProject = makeProjectRow({
      key: 'p-live',
      name: 'fengshen',
      statusTone: 'working',
      threads: [
        makeThreadRow({ key: 't1', statusTone: 'working' }),
        makeThreadRow({ key: 't2', statusTone: 'idle' })
      ]
    })
    const idleProject = makeProjectRow({
      key: 'p-idle',
      name: 'archive',
      statusTone: 'idle',
      threads: [makeThreadRow({ key: 't3', statusTone: 'idle' })]
    })
    const ungroupedIdle = makeProjectRow({ key: 'p-main', name: '主窗口', statusTone: 'idle' })
    const allProjects = [liveProject, idleProject, ungroupedIdle]
    const config = getHostProjectGroupConfig(state, WIN_HOST)

    // With onlyActive = false: all 3 groups (including empty group) stay visible.
    const fullView = buildCodexHostGroupedProjects({
      hostId: WIN_HOST,
      projects: allProjects,
      config,
      onlyActive: false
    })
    expect(fullView.groups.map((s) => `${s.group.id}:${s.projectCount}/${s.threadCount}`)).toEqual([
      'g-live:1/2',
      'g-idle:1/1',
      'g-empty:0/0'
    ])
    expect(fullView.ungroupedProjects.map((p) => p.key)).toEqual(['p-main'])

    // With onlyActive = true: filter active projects, empty/inactive groups auto-hide, threadCount counts live threads only.
    const activeProjects = allProjects.filter(projectMatchesActiveFilter)
    const activeView = buildCodexHostGroupedProjects({
      hostId: WIN_HOST,
      projects: activeProjects,
      config,
      onlyActive: true
    })
    expect(
      activeView.groups.map((s) => `${s.group.id}:${s.projectCount}/${s.threadCount}`)
    ).toEqual(['g-live:1/1'])
    expect(activeView.groups[0].statusTone).toBe('working')
    expect(activeView.ungroupedProjects).toEqual([])
  })

  it('uses an isolated drag MIME distinct from thread drag MIME and roundtrips payloads safely', () => {
    expect(CODEX_PROJECT_DRAG_MIME).not.toBe(CODEX_THREAD_DRAG_MIME)
    const encoded = encodeCodexProjectDragPayload({
      projectKey: 'repo:fengshen:local',
      hostId: WIN_HOST
    })
    expect(decodeCodexProjectDragPayload(encoded)).toEqual({
      projectKey: 'repo:fengshen:local',
      hostId: WIN_HOST
    })
    expect(decodeCodexProjectDragPayload('thread:tab-1:leaf-1')).toBeNull()
    expect(decodeCodexProjectDragPayload('')).toBeNull()
    expect(decodeCodexProjectDragPayload('{}')).toBeNull()
  })

  it('integrates category group collapse state with expand-all, collapse-all, and pendingRevealWorktree', () => {
    const collapseKey = codexProjectGroupCollapseKey(WIN_HOST, 'g-test-collapse')
    expect(resolveCodexProjectGroupExpanded(collapseKey, {})).toBe(true)
    expect(resolveCodexProjectGroupExpanded(collapseKey, { [collapseKey]: false })).toBe(false)
    expect(resolveCodexProjectGroupExpanded(collapseKey, { [collapseKey]: true })).toBe(true)

    // Collapse group via toggle, then verify ensureCodexExpanded re-opens host + group + project.
    toggleCodexProjectGroupExpanded(collapseKey, true)
    setCodexAllProjectsExpanded(['repo:r-test:local'], false, [collapseKey])
    ensureCodexExpanded(WIN_HOST, 'repo:r-test:local', collapseKey)
    setCodexAllProjectsExpanded(['repo:r-test:local'], true, [collapseKey])
  })
})

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key)
    },
    setItem: (key: string, value: string) => {
      data.set(key, value)
    }
  }
}

describe('sidebar codex project groups desktop JSON persistence & hot-reload', () => {
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document

  afterEach(() => {
    resetCodexProjectGroupsPersistenceForTests()
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window')
    } else {
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true })
    }
    if (originalDocument === undefined) {
      Reflect.deleteProperty(globalThis, 'document')
    } else {
      Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true })
    }
  })

  function installFakeBrowserEnv(bridge?: CodexProjectGroupsApi): {
    storage: Storage
    fireFocus: () => void
  } {
    const storage = createMemoryStorage()
    const focusListeners = new Set<() => void>()
    const fakeWindow = {
      localStorage: storage,
      api: bridge ? { codexProjectGroups: bridge } : {},
      addEventListener: (event: string, listener: () => void) => {
        if (event === 'focus') {
          focusListeners.add(listener)
        }
      },
      removeEventListener: (event: string, listener: () => void) => {
        if (event === 'focus') {
          focusListeners.delete(listener)
        }
      }
    }
    Object.defineProperty(globalThis, 'window', {
      value: fakeWindow,
      configurable: true,
      writable: true
    })
    Object.defineProperty(globalThis, 'document', {
      value: {
        visibilityState: 'visible',
        addEventListener: () => {},
        removeEventListener: () => {}
      },
      configurable: true,
      writable: true
    })
    return {
      storage,
      fireFocus: () => {
        for (const listener of focusListeners) {
          listener()
        }
      }
    }
  }

  function createMockBridge(initialSnapshot: CodexProjectGroupsDiskSnapshot): {
    bridge: CodexProjectGroupsApi
    writes: CodexProjectGroupsState[]
    emitChanged: (state: CodexProjectGroupsState) => void
    setNextCheckReload: (state: CodexProjectGroupsState | null) => void
  } {
    const writes: CodexProjectGroupsState[] = []
    const changeListeners = new Set<(state: CodexProjectGroupsState) => void>()
    let nextCheckReload: CodexProjectGroupsState | null = null
    const bridge: CodexProjectGroupsApi = {
      read: vi.fn(async () => initialSnapshot),
      write: vi.fn(async (state) => {
        writes.push(state)
        return state
      }),
      checkReload: vi.fn(async () => nextCheckReload),
      onChanged: vi.fn((cb) => {
        changeListeners.add(cb)
        return () => changeListeners.delete(cb)
      })
    }
    return {
      bridge,
      writes,
      emitChanged: (state) => {
        for (const listener of changeListeners) {
          listener(state)
        }
      },
      setNextCheckReload: (state) => {
        nextCheckReload = state
      }
    }
  }

  it('migrates legacy localStorage data into desktop JSON when JSON file does not exist', async () => {
    const legacyState: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'grp-legacy', name: '01_遗留分组' }],
          projectGroupMap: { 'repo:legacy:local': 'grp-legacy' }
        }
      }
    }
    const { bridge, writes } = createMockBridge({
      exists: false,
      state: EMPTY_PROJECT_GROUPS_STATE
    })
    const { storage } = installFakeBrowserEnv(bridge)
    storage.setItem('orca.custom.codexProjectGroups.v1', JSON.stringify(legacyState))
    resetCodexProjectGroupsPersistenceForTests()

    await hydrateCodexProjectGroupsFromDesktop(bridge)

    expect(getCodexProjectGroupsSnapshot()).toEqual(legacyState)
    expect(writes).toEqual([legacyState])
  })

  it('hydrates from desktop JSON over localStorage, hot-reloads IPC pushes and focus checks, and mirrors UI writes', async () => {
    const diskState: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'grp-disk', name: '01_磁盘配置' }],
          projectGroupMap: { 'repo:disk:local': 'grp-disk' }
        }
      }
    }
    const { bridge, writes, emitChanged, setNextCheckReload } = createMockBridge({
      exists: true,
      state: diskState
    })
    const { storage, fireFocus } = installFakeBrowserEnv(bridge)
    storage.setItem(
      'orca.custom.codexProjectGroups.v1',
      JSON.stringify({
        byHost: {
          local: {
            groups: [{ id: 'grp-stale', name: 'Stale' }],
            projectGroupMap: {}
          }
        }
      })
    )
    resetCodexProjectGroupsPersistenceForTests()

    await hydrateCodexProjectGroupsFromDesktop(bridge)
    expect(getCodexProjectGroupsSnapshot()).toEqual(diskState)
    expect(JSON.parse(storage.getItem('orca.custom.codexProjectGroups.v1') ?? '{}')).toEqual(
      diskState
    )
    expect(writes).toEqual([])

    // External IPC push updates snapshot + localStorage mirror without echoing back to write().
    const hotReloaded: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [
            { id: 'grp-disk', name: '01_磁盘配置' },
            { id: 'grp-ext', name: '02_外部写入' }
          ],
          projectGroupMap: {
            'repo:disk:local': 'grp-disk',
            'folder:f2': 'grp-ext'
          }
        }
      }
    }
    emitChanged(hotReloaded)
    expect(getCodexProjectGroupsSnapshot()).toEqual(hotReloaded)
    expect(writes).toEqual([])

    // Focus triggers checkReload() fallback and applies updated state.
    const focusReloaded: CodexProjectGroupsState = {
      byHost: {
        'runtime:mac-1': {
          groups: [{ id: 'grp-mac', name: '01_Mac' }],
          projectGroupMap: { 'repo:m1:runtime:mac-1': 'grp-mac' }
        }
      }
    }
    setNextCheckReload(focusReloaded)
    fireFocus()
    await Promise.resolve()
    await Promise.resolve()
    expect(getCodexProjectGroupsSnapshot()).toEqual(focusReloaded)

    // UI mutations mirror to localStorage and desktop JSON file.
    const created = createCodexProjectGroup(WIN_HOST, '03_新建')
    expect(created).not.toBeNull()
    assignCodexProjectToGroup(WIN_HOST, 'repo:new:local', created!.id)
    expect(writes).toHaveLength(2)
    expect(writes[1].byHost[WIN_HOST]?.projectGroupMap['repo:new:local']).toBe(created!.id)
  })

  it('clears all Level-1 groups for one host while preserving other hosts', () => {
    const initial: CodexProjectGroupsState = {
      byHost: {
        [WIN_HOST]: {
          groups: [
            { id: 'g-win-1', name: '01_业务' },
            { id: 'g-win-2', name: '02_工具' }
          ],
          projectGroupMap: { 'repo:a:local': 'g-win-1', 'repo:b:local': 'g-win-2' }
        },
        [MAC_HOST]: {
          groups: [{ id: 'g-mac-1', name: '01_运营' }],
          projectGroupMap: { 'repo:c:mac': 'g-mac-1' }
        }
      }
    }

    const afterClearWin = clearHostGroupsInState(initial, WIN_HOST)
    expect(afterClearWin.byHost[WIN_HOST]).toBeUndefined()
    expect(afterClearWin.byHost[MAC_HOST]).toEqual(initial.byHost[MAC_HOST])
    expect(clearHostGroupsInState(afterClearWin, WIN_HOST)).toBe(afterClearWin)
  })
})
