import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (v: number) => v }
}))

import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { buildMobileCodexProjectsModel } from './mobile-codex-projects'
import { partitionProjectAttentionRows } from './mobile-project-attention'

describe('mobile-project-attention', () => {
  it('excludes bot/worker attention rows from project badges and pins attention projects above working', () => {
    const winHost = { id: 'win-1', name: 'Win PC' } as HostCatalogEntry
    const macHost = { id: 'mac-1', name: 'Mac Studio' } as HostCatalogEntry
    const now = 2_000_000
    const worktreeInfo: Record<string, HostWorktreeInfo> = {
      'win-1': {
        hostId: 'win-1',
        totalWorktrees: 2,
        activeCount: 2,
        rows: [
          {
            worktreeId: 'wt-working',
            repoId: 'r-w',
            repo: 'alpha-working',
            displayName: 'main',
            branch: 'refs/heads/main',
            status: 'working',
            liveTerminalCount: 1,
            lastActivityAt: now - 1_000,
            createdAt: 100
          },
          {
            worktreeId: 'wt-attention',
            repoId: 'r-a',
            repo: 'zeta-attention',
            displayName: 'main',
            branch: 'refs/heads/main',
            status: 'permission',
            liveTerminalCount: 1,
            lastActivityAt: now - 50_000,
            createdAt: 100
          }
        ] as unknown as Worktree[],
        agents: []
      },
      'mac-1': {
        hostId: 'mac-1',
        totalWorktrees: 1,
        activeCount: 1,
        rows: [
          {
            worktreeId: 'wt-mac-proj',
            repoId: 'r-m',
            repo: 'mac-proj',
            displayName: 'main',
            branch: 'refs/heads/main',
            status: 'permission',
            liveTerminalCount: 1,
            lastActivityAt: now - 2_000,
            createdAt: 100
          }
        ] as unknown as Worktree[],
        agents: []
      }
    }

    const agentsNeedingYou = [
      {
        key: 'win-1:p-bot',
        hostId: 'win-1',
        title: 'Bot needs you',
        entry: { worktreeId: 'folder:bot-1', bot: 'bot-1' }
      },
      {
        key: 'mac-1:p-mac',
        hostId: 'mac-1',
        title: 'Mac approval',
        entry: { worktreeId: 'wt-mac-proj' }
      }
    ] as unknown as AgentListRow[]

    const partitioned = partitionProjectAttentionRows({
      agentsNeedingYou,
      worktreeInfo,
      botHomeWorktreeIds: new Set(['folder:bot-1']),
      winHosts: [winHost],
      macHosts: [macHost]
    })
    expect(partitioned.win).toEqual([])
    expect(partitioned.mac.map((r) => r.title)).toEqual(['Mac approval'])

    const model = buildMobileCodexProjectsModel({
      hosts: [winHost],
      worktreeInfo,
      hostStates: { 'win-1': 'connected' },
      botHomeWorktreeIds: new Set(),
      onlyActiveRecent: false,
      now
    })
    expect(model.projects.map((p) => `${p.repo}:${p.statusTone}`)).toEqual([
      'zeta-attention:attention',
      'alpha-working:working'
    ])
  })
})
