import { describe, expect, it } from 'vitest'
import type { CodexProjectGroupsState } from '../../../../src/shared/sidebar/codex-project-groups'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import {
  admitWorktreeCatalogResponse,
  readWorktreeCatalogSnapshot
} from '../../worktree/catalog/worktree-catalog-snapshot-client'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { MobileCodexProjectRow, MobileCodexTone } from './mobile-codex-projects'
import {
  buildMobileHostGroupedProjects,
  findMobileProjectGroupId,
  resolveMobileHostProjectGroupConfig
} from './mobile-codex-project-groups'

function makeHost(id: string, name: string, platform: 'win32' | 'darwin'): HostCatalogEntry {
  return {
    id,
    name,
    platform,
    transport: 'relay',
    lastConnectedAt: 1000
  } as unknown as HostCatalogEntry
}

function makeProjectRow(args: {
  host: HostCatalogEntry
  repoId: string
  repo: string
  worktreeId?: string
  statusTone?: MobileCodexTone
  unread?: boolean
  threadCount?: number
}): MobileCodexProjectRow {
  const row = {
    worktreeId: args.worktreeId ?? `wt-${args.repoId}`,
    repoId: args.repoId,
    repo: args.repo,
    branch: 'main',
    displayName: args.repo,
    path: `/tmp/${args.repo}`,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: args.unread ?? false,
    isPinned: false,
    linkedPR: null
  } as Worktree
  const item = {
    key: `${args.host.id}::${row.worktreeId}`,
    host: args.host,
    row,
    active: false,
    working: args.statusTone === 'working',
    unread: args.unread ?? false,
    lastActivityAt: 1000
  }
  return {
    key: `${args.host.id}::${args.repoId}`,
    host: args.host,
    repo: args.repo,
    markIcon: { type: 'letters', text: 'PR' },
    markColor: '#000',
    primaryItem: item,
    items: [item],
    threads: Array.from({ length: args.threadCount ?? 0 }, (_, idx) => ({
      key: `t-${args.repoId}-${idx}`,
      kind: 'agent' as const,
      title: `Thread ${idx}`,
      projectName: args.repo,
      host: args.host,
      worktreeId: row.worktreeId,
      row: null,
      agentRow: null,
      markIcon: { type: 'letters' as const, text: 'PR' },
      markColor: '#000',
      statusTone: args.statusTone ?? 'idle',
      unread: false,
      timestamp: 1000
    })),
    openCount: 0,
    statusTone: args.statusTone ?? 'idle',
    unread: args.unread ?? false,
    lastActivityAt: 1000
  }
}

describe('mobile synced codex project groups', () => {
  const winHost = makeHost('host-win', 'Windows PC', 'win32')
  const macHost = makeHost('host-mac', 'MacBook', 'darwin')

  it('resolves own local groups for Windows and falls back to Windows remote-host groups for Mac', () => {
    const winProjects = [
      makeProjectRow({ host: winHost, repoId: 'r-win-1', repo: 'WinBiz' }),
      makeProjectRow({
        host: winHost,
        repoId: 'folder-workspace:g1',
        repo: 'WinFolder',
        worktreeId: 'folder:f-win-1'
      })
    ]
    const macProjects = [
      makeProjectRow({ host: macHost, repoId: 'r-mac-1', repo: 'MacApp', statusTone: 'working' }),
      makeProjectRow({
        host: macHost,
        repoId: 'folder-workspace:g2',
        repo: 'MacNotes',
        worktreeId: 'folder:f-mac-1',
        unread: true
      }),
      makeProjectRow({ host: macHost, repoId: 'r-mac-free', repo: 'UngroupedMac' })
    ]

    const winSyncedState: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'g-w1', name: '01_Win核心' }],
          projectGroupMap: {
            'repo:r-win-1:local': 'g-w1',
            'folder:f-win-1': 'g-w1'
          }
        },
        'runtime:mac-studio': {
          groups: [
            { id: 'g-m1', name: '01_Mac业务' },
            { id: 'g-m2', name: '02_Mac空组' }
          ],
          projectGroupMap: {
            'repo:r-mac-1:runtime:mac-studio': 'g-m1',
            'folder:f-mac-1': 'g-m1'
          }
        }
      }
    }

    const groupsByDesktopHost: Record<string, CodexProjectGroupsState | undefined> = {
      [winHost.id]: winSyncedState,
      [macHost.id]: { byHost: {} }
    }

    const winConfig = resolveMobileHostProjectGroupConfig({
      hostId: winHost.id,
      projects: winProjects,
      groupsByDesktopHost
    })
    expect(winConfig.groups.map((g) => g.name)).toEqual(['01_Win核心'])
    expect(findMobileProjectGroupId(winConfig, winProjects[0]!)).toBe('g-w1')
    expect(findMobileProjectGroupId(winConfig, winProjects[1]!)).toBe('g-w1')

    const macConfig = resolveMobileHostProjectGroupConfig({
      hostId: macHost.id,
      projects: macProjects,
      groupsByDesktopHost
    })
    expect(macConfig.groups.map((g) => g.name)).toEqual(['01_Mac业务', '02_Mac空组'])

    const groupedAll = buildMobileHostGroupedProjects({
      hostId: macHost.id,
      projects: macProjects,
      config: macConfig,
      onlyActive: false
    })
    expect(groupedAll.groups.map((s) => `${s.group.name}:${s.projectCount}`)).toEqual([
      '01_Mac业务:2',
      '02_Mac空组:0'
    ])
    expect(groupedAll.groups[0]!.statusTone).toBe('working')
    expect(groupedAll.groups[0]!.unread).toBe(true)
    expect(groupedAll.ungroupedProjects.map((p) => p.repo)).toEqual(['UngroupedMac'])

    const groupedOnlyActive = buildMobileHostGroupedProjects({
      hostId: macHost.id,
      projects: macProjects.filter((p) => p.statusTone !== 'idle' || p.unread),
      config: macConfig,
      onlyActive: true
    })
    expect(groupedOnlyActive.groups.map((s) => s.group.name)).toEqual(['01_Mac业务'])
  })

  it('carries codexProjectGroups through full, unchanged, and delta worktree.ps snapshots', async () => {
    const v1: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'g-1', name: '01_核心' }],
          projectGroupMap: { 'repo:r1:local': 'g-1' }
        }
      }
    }
    const v2: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'g-1', name: '01_核心已改名' }],
          projectGroupMap: { 'repo:r1:local': 'g-1' }
        }
      }
    }

    const row: Worktree = {
      worktreeId: 'wt-1',
      repoId: 'r1',
      repo: 'App',
      branch: 'main',
      displayName: 'App',
      path: '/app',
      liveTerminalCount: 0,
      hasAttachedPty: false,
      unread: false,
      isPinned: false,
      linkedPR: null
    }

    const admittedFull = admitWorktreeCatalogResponse(
      { worktrees: [row], snapshotId: 'snap-1', codexProjectGroups: v1 },
      null
    )
    expect(admittedFull).toEqual({
      kind: 'full',
      snapshotId: 'snap-1',
      worktrees: [row],
      codexProjectGroups: v1
    })

    const replies = [
      { ok: true, result: { worktrees: [row], snapshotId: 'snap-1', codexProjectGroups: v1 } },
      { ok: true, result: { unchanged: true, snapshotId: 'snap-1' } },
      {
        ok: true,
        result: {
          snapshotId: 'snap-2',
          baseSnapshotId: 'snap-1',
          rowsFromBase: [0],
          codexProjectGroups: v2
        }
      },
      {
        ok: true,
        result: {
          snapshotId: 'snap-3',
          baseSnapshotId: 'snap-2',
          rowsFromBase: [0],
          codexProjectGroups: { byHost: {} }
        }
      }
    ]
    let callIndex = 0
    const mockClient = {
      sendRequest: async () => replies[callIndex++]!
    } as unknown as RpcClient

    const snap1 = await readWorktreeCatalogSnapshot(mockClient, undefined)
    expect(snap1.codexProjectGroups).toEqual(v1)

    const snap1Unchanged = await readWorktreeCatalogSnapshot(mockClient, snap1)
    expect(snap1Unchanged).toBe(snap1)
    expect(snap1Unchanged.codexProjectGroups).toEqual(v1)

    const snap2 = await readWorktreeCatalogSnapshot(mockClient, snap1Unchanged)
    expect(snap2.worktrees).toEqual([row])
    expect(snap2.codexProjectGroups).toEqual(v2)

    const snap3 = await readWorktreeCatalogSnapshot(mockClient, snap2)
    expect(snap3.codexProjectGroups).toEqual({ byHost: {} })
  })
})
