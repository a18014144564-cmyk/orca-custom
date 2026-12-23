import { describe, expect, it } from 'vitest'
import {
  classifySidebarHostsByPlatform,
  inferPlatformBucketFromLabel,
  resolveZoneForWorkspaceHost,
  resolveZoneHostIdsOverride
} from './sidebar-four-zone-model'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { SshConnectionState } from '../../../../../shared/remote-runtime/ssh/ssh-types'

function makeRuntimeStatus(hostPlatform: NodeJS.Platform | null): RuntimeEnvironmentStatus {
  return {
    environmentId: 'env-1',
    status: hostPlatform
      ? ({
          hostPlatform
        } as unknown as RuntimeEnvironmentStatus['status'])
      : null
  } as unknown as RuntimeEnvironmentStatus
}

describe('sidebar-four-zone', () => {
  it('classifies local Windows host, WSL host, paired Mac runtime host, and SSH Linux host', () => {
    const runtimeStatuses = new Map<string, RuntimeEnvironmentStatus>([
      ['mac-env', makeRuntimeStatus('darwin')],
      ['win-remote', makeRuntimeStatus('win32')]
    ])
    const sshStates = new Map<string, SshConnectionState>([
      ['linux-box', { remotePlatform: 'linux' } as unknown as SshConnectionState]
    ])

    const result = classifySidebarHostsByPlatform({
      localPlatform: 'win32',
      runtimeStatusByEnvironmentId: runtimeStatuses,
      sshConnectionStates: sshStates,
      hostOptions: [
        { id: 'local', kind: 'local', label: 'This computer' },
        {
          id: 'runtime:wsl-ubuntu' as ExecutionHostId,
          kind: 'runtime',
          label: 'Ubuntu',
          wslDistro: 'Ubuntu'
        },
        {
          id: 'runtime:mac-env' as ExecutionHostId,
          kind: 'runtime',
          label: 'MacBook Pro',
          aliasHostIds: ['ssh:mac-alias' as ExecutionHostId]
        },
        {
          id: 'runtime:win-remote' as ExecutionHostId,
          kind: 'runtime',
          label: 'Office PC'
        },
        {
          id: 'ssh:linux-box' as ExecutionHostId,
          kind: 'ssh',
          label: 'Prod Server'
        }
      ]
    })

    expect(result.winHostIds).toEqual(['local', 'runtime:wsl-ubuntu', 'runtime:win-remote'])
    expect(result.winHostCount).toBe(3)
    expect(result.macHostIds).toEqual(['runtime:mac-env', 'ssh:mac-alias'])
    expect(result.macHostCount).toBe(1)
    expect(result.otherHostIds).toEqual(['ssh:linux-box'])
    expect(result.hostPlatformById.get('ssh:mac-alias' as ExecutionHostId)).toBe('mac')
  })

  it('classifies local Mac host and offline Windows host via label fallback', () => {
    const result = classifySidebarHostsByPlatform({
      localPlatform: 'darwin',
      hostOptions: [
        { id: 'local', kind: 'local', label: 'This Mac' },
        { id: 'runtime:offline-win' as ExecutionHostId, kind: 'runtime', label: 'Win11 Desktop' },
        { id: 'runtime:offline-mac' as ExecutionHostId, kind: 'runtime', label: 'macos' }
      ]
    })

    expect(result.macHostIds).toEqual(['local', 'runtime:offline-mac'])
    expect(result.winHostIds).toEqual(['runtime:offline-win'])
  })

  it('intersects zone host IDs with user-selected visible hosts when present', () => {
    const classified = {
      winHostIds: ['local', 'runtime:win-2'] as ExecutionHostId[],
      macHostIds: ['runtime:mac-1'] as ExecutionHostId[]
    }

    expect(resolveZoneHostIdsOverride('all', classified, null)).toBeNull()
    expect(resolveZoneHostIdsOverride('teams', classified, null)).toBeNull()
    expect(resolveZoneHostIdsOverride('win', classified, null)).toEqual(['local', 'runtime:win-2'])
    expect(resolveZoneHostIdsOverride('win', classified, ['local'])).toEqual(['local'])
    expect(resolveZoneHostIdsOverride('mac', classified, ['local'])).toEqual([])
  })

  it('redirects reveal requests to the matching OS zone or classic view', () => {
    const map = new Map<ExecutionHostId, 'win' | 'mac' | 'other'>([
      ['local', 'win'],
      ['runtime:mac-1' as ExecutionHostId, 'mac'],
      ['ssh:linux-1' as ExecutionHostId, 'other']
    ])

    expect(resolveZoneForWorkspaceHost('all', 'local', map)).toBe('all')
    expect(resolveZoneForWorkspaceHost('teams', 'local', map)).toBe('win')
    expect(resolveZoneForWorkspaceHost('win', 'runtime:mac-1' as ExecutionHostId, map)).toBe('mac')
    expect(resolveZoneForWorkspaceHost('bots', 'ssh:linux-1' as ExecutionHostId, map)).toBe('all')
  })

  it('infers platform bucket from common Win/Mac host names', () => {
    expect(inferPlatformBucketFromLabel('macos')).toBe('mac')
    expect(inferPlatformBucketFromLabel('MacBook-Pro')).toBe('mac')
    expect(inferPlatformBucketFromLabel('win')).toBe('win')
    expect(inferPlatformBucketFromLabel('Windows-Desktop')).toBe('win')
    expect(inferPlatformBucketFromLabel('ubuntu-prod')).toBeNull()
  })

  it('updates and notifies subscribers via sidebar-zone-store', async () => {
    const { getSidebarZoneMode, setSidebarZoneMode } = await import('./sidebar-zone-store')
    setSidebarZoneMode('mac')
    expect(getSidebarZoneMode()).toBe('mac')
    setSidebarZoneMode('win')
    expect(getSidebarZoneMode()).toBe('win')
    setSidebarZoneMode('teams')
    expect(getSidebarZoneMode()).toBe('teams')
  })

  it('partitions AppRail destinations cleanly when 5 leading zone/classic buttons are present', async () => {
    const { partitionAppRail } = await import('../../app-rail/app-rail-overflow')
    expect(partitionAppRail(5, 12, 5)).toEqual({ shownDestinations: 5, more: false })
    expect(partitionAppRail(5, 10, 5)).toEqual({ shownDestinations: 3, more: true })
    expect(partitionAppRail(5, 7, 5)).toEqual({ shownDestinations: 0, more: true })
  })

  it('includes active Bot side chats under the Bot section even when the Bot Home Chat is idle', async () => {
    const { buildDesktopRunningWindows } = await import('./sidebar-running-windows')
    const now = 50_000_000
    const bot = {
      id: 'bot-dmb',
      name: '大明白',
      folderWorkspaceId: 'ws-dmb',
      chatSessionId: 'session-home',
      hostId: 'local' as ExecutionHostId,
      paused: false
    }
    const homeFolder = {
      id: 'ws-dmb',
      name: '大明白',
      path: 'C:/bots/dmb',
      executionHostId: 'local' as ExecutionHostId,
      lastActivityAt: 0
    }
    const model = buildDesktopRunningWindows({
      allThreads: [
        {
          paneKey: 'structured-agent-session-session-home:session-home',
          paneTitle: '主聊天',
          currentAgentState: 'idle',
          latestTimestamp: now - 6 * 60_000,
          unread: false,
          events: [],
          tab: { id: 'structured-agent-session-session-home' },
          worktree: {
            id: 'folder:ws-dmb',
            repoId: '',
            displayName: '大明白',
            hostId: 'local',
            lastActivityAt: now - 60_000
          }
        },
        {
          paneKey: 'structured-agent-session-side-1:side-1',
          paneTitle: '首次打开 进去加载好慢',
          currentAgentState: 'working',
          currentAgentEntry: {
            prompt: '──── From: 大明白 (handoff) ────\n排查首屏加载',
            orchestration: { runId: 'run-1', taskId: 'task-1' }
          },
          latestTimestamp: now - 5_000,
          unread: false,
          events: [],
          tab: { id: 'structured-agent-session-side-1' },
          worktree: {
            id: 'folder:ws-dmb',
            repoId: '',
            displayName: '大明白',
            hostId: 'local',
            lastActivityAt: now - 60_000
          }
        },
        {
          paneKey: 'structured-agent-session-side-2:side-2',
          paneTitle: '全国标准考核方案挂入数据更新菜单',
          currentAgentState: 'working',
          latestTimestamp: now - 3_000,
          unread: false,
          events: [],
          tab: { id: 'structured-agent-session-side-2' },
          worktree: {
            id: 'folder:ws-dmb',
            repoId: '',
            displayName: '大明白',
            hostId: 'local',
            lastActivityAt: now - 60_000
          }
        },
        {
          paneKey: 'structured-agent-session-side-old:side-old',
          paneTitle: '三天前的旧子窗口',
          currentAgentState: 'idle',
          latestTimestamp: now - 72 * 60 * 60_000,
          unread: false,
          events: [],
          tab: { id: 'structured-agent-session-side-old' },
          worktree: {
            id: 'folder:ws-dmb',
            repoId: '',
            displayName: '大明白',
            hostId: 'local',
            lastActivityAt: now - 60_000
          }
        },
        {
          paneKey: 'proj-tab-1:leaf-1',
          paneTitle: 'Orca自用版',
          currentAgentState: 'working',
          latestTimestamp: now - 2_000,
          unread: false,
          events: [],
          tab: { id: 'proj-tab-1' },
          worktree: {
            id: 'wt-self',
            repoId: 'repo-self',
            displayName: '自用版本',
            hostId: 'local',
            lastActivityAt: now - 2_000
          }
        },
        {
          paneKey: 'proj-tab-2:leaf-2',
          paneTitle: '排查手机端思考回弹',
          currentAgentState: 'idle',
          latestTimestamp: now - 4_000,
          unread: false,
          events: [],
          tab: { id: 'proj-tab-2' },
          worktree: {
            id: 'wt-self',
            repoId: 'repo-self',
            displayName: '自用版本',
            hostId: 'local',
            lastActivityAt: now - 2_000
          }
        }
      ] as unknown as Parameters<typeof buildDesktopRunningWindows>[0]['allThreads'],
      repos: [
        { id: 'repo-self', displayName: '自用版本', hostId: 'local' }
      ] as unknown as Parameters<typeof buildDesktopRunningWindows>[0]['repos'],
      folderWorkspaces: [homeFolder] as unknown as Parameters<
        typeof buildDesktopRunningWindows
      >[0]['folderWorkspaces'],
      bots: [bot] as unknown as Parameters<typeof buildDesktopRunningWindows>[0]['bots'],
      botGroups: [],
      botOwnedWorktreeIdentities: new Set(),
      excludedBotSessionIds: new Set(['session-home']),
      agentStatusByPaneKey: new Map(),
      folderActivityStamps: { table: { byKey: new Map(), keysById: new Map() } },
      hostPlatformById: new Map([['local' as ExecutionHostId, 'win']]),
      hostLabelById: new Map([['local' as ExecutionHostId, 'Win主机']]),
      defaultHostId: 'local',
      prefs: { idleHideMs: 15 * 60_000, groupByDevice: true, dismissedAtByKey: {} },
      now
    })

    expect(model.activeCount).toBe(3)
    expect(model.groupedByDevice.map((g) => g.bucket)).toEqual(['win', 'bot'])
    const winTrees = model.groupedByDevice[0]?.trees ?? []
    const botTrees = model.groupedByDevice[1]?.trees ?? []
    const botTree = botTrees.find((t) => t.parent.bot?.name === '大明白')
    expect(botTree?.parent.title).toBe('全国标准考核方案挂入数据更新菜单')
    expect(botTree?.parent.status).toBe('working')
    expect(botTree?.activeChildCount).toBe(1)
    expect(botTree?.children.map((c) => c.title)).toEqual(['首次打开 进去加载好慢', '大明白'])
    const winTree = winTrees.find((t) => t.parent.title === 'Orca自用版')
    expect(winTree?.children.map((c) => c.title)).toEqual(['排查手机端思考回弹'])
  })
})
