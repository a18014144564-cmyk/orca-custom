import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import type { HomeAgentEntry } from '../../worktree/catalog/home-worktree-info'
import { buildMobileCodexProjectsModel } from './mobile-codex-projects'
import {
  rememberLiveMobileCodexThreads,
  useMobileArchivedCodexThreads,
  type MobileArchivedCodexThread
} from './mobile-codex-thread-archive'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {} }
}))

it('keeps the same archive snapshot when replaying live rows beyond the retention limit', async () => {
  const agents: HomeAgentEntry[] = Array.from({ length: 201 }, (_, i) => ({
    worktreeId: 'folder:demo',
    repo: 'Demo',
    workspaceName: 'Demo',
    branch: '',
    agent: {
      paneKey: `pane-${i}`,
      orcaSessionId: String(i),
      parentPaneKey: null,
      state: 'done',
      agentType: null,
      prompt: '',
      taskTitle: `Chat ${i}`,
      displayName: null,
      lastAssistantMessage: null,
      toolName: null,
      toolInput: null,
      interrupted: false,
      stateStartedAt: 1000 + i,
      updatedAt: 1000 + i
    }
  }))
  const { recentItems: rows } = buildMobileCodexProjectsModel({
    hosts: [
      {
        id: 'desktop',
        name: 'Desktop',
        credentialStatus: 'ready',
        profile: null,
        endpoint: '',
        publicKeyB64: '',
        lastConnected: 0
      }
    ],
    hostStates: { desktop: 'connected' },
    worktreeInfo: { desktop: { hostId: 'desktop', totalWorktrees: 1, activeCount: 0, agents } },
    onlyActiveRecent: false,
    botHomeWorktreeIds: new Set()
  })
  let snapshot: readonly MobileArchivedCodexThread[] = []
  function Subscriber() {
    snapshot = useMobileArchivedCodexThreads()
    return null
  }
  let renderer: ReactTestRenderer | undefined
  try {
    await act(async () => {
      renderer = create(createElement(Subscriber))
    })
    await act(async () => rememberLiveMobileCodexThreads(rows))
    const first = snapshot
    expect(first).toHaveLength(200)
    expect(first[199]?.title).toBe('Chat 1')
    await act(async () => rememberLiveMobileCodexThreads(rows))
    expect(snapshot).toBe(first)
  } finally {
    await act(async () => renderer?.unmount())
  }
})
