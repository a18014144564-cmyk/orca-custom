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

const storage = vi.hoisted(() => ({ read: Promise.withResolvers<string>() }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => storage.read.promise, setItem: async () => {} }
}))

it('retains older chats and a stable snapshot when replaying more than 200 live rows', async () => {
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
      taskTitle: null,
      conversationName: `Chat ${i}`,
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
    expect(snapshot).toHaveLength(201)
    await act(async () =>
      storage.read.resolve(
        JSON.stringify({
          threads: [
            {
              key: 'archived:desktop:0',
              hostId: 'other-desktop',
              sessionId: '0',
              worktreeId: 'folder:demo',
              title: 'Other host chat',
              timestamp: 1
            }
          ]
        })
      )
    )
    const first = snapshot
    expect(first).toHaveLength(202)
    expect(first.slice(-2).map((item) => [item.hostId, item.title])).toEqual([
      ['desktop', 'Chat 0'],
      ['other-desktop', 'Other host chat']
    ])
    await act(async () => rememberLiveMobileCodexThreads(rows))
    expect(snapshot).toBe(first)
  } finally {
    await act(async () => renderer?.unmount())
  }
})
