import { expect, it } from 'vitest'
import { BLANK_BROWSER_TAB_STATE } from '../workspace-layout/persistence/workspace-layout-beside'
import { loadWorkspaceLayout } from '../workspace-layout/persistence/workspace-layout-load'
import {
  addWorkspace,
  emptySession,
  FOLDER_KEY,
  leaf
} from '../workspace-layout/persistence/workspace-layout-session.test-fixture'
import { applyLayoutCommand } from '../workspace-layout/workspace-layout-commands'
import { dedupeWorkspaceSessionBrowserWorkspaces } from './workspace-session-browser-dedupe'

it('does not restore a discarded browser shell beside a new chat or a split HTML preview', () => {
  const workspace = FOLDER_KEY
  const session = addWorkspace(emptySession(), workspace, [
    {
      id: 'left',
      tabs: [{ id: 'chat', kind: 'agent-session', entry: { agentSessionAgent: 'codex' } }]
    },
    { id: 'other', tabs: [{ id: 'intentional', kind: 'browser' }] }
  ])
  const blank = { ...BLANK_BROWSER_TAB_STATE, worktreeId: workspace, createdAt: 1 }
  session.browserTabsByWorktree = {
    [workspace]: [
      { ...blank, id: 'stale', pageIds: ['removed'] },
      { ...blank, id: 'intentional', pageIds: ['kept'] }
    ]
  }
  session.activeGroupIdByWorktree = { [workspace]: 'left' }
  const context = { mintId: () => 'minted', mintLeafId: () => leaf(3), now: () => 2 }
  const { layout } = loadWorkspaceLayout(
    'local',
    dedupeWorkspaceSessionBrowserWorkspaces(session),
    context
  )
  const chat = applyLayoutCommand(
    layout,
    {
      type: 'openAgentSessionTab',
      workspace,
      groupId: 'left',
      tabId: 'second',
      agent: 'codex',
      sessionId: 'session-2'
    },
    context
  )
  if (!chat.ok) {
    throw new Error(chat.code)
  }
  const preview = applyLayoutCommand(
    chat.model,
    {
      type: 'openBrowserTab',
      workspace,
      groupId: 'right',
      split: { besideGroupId: 'left', direction: 'right' },
      tabId: 'preview',
      browserTabId: 'prototype',
      pageId: 'html'
    },
    context
  )
  if (!preview.ok) {
    throw new Error(preview.code)
  }
  const result = preview.model.workspaces[workspace]!
  expect(Object.fromEntries(result.groups.map((group) => [group.id, group.tabOrder]))).toEqual({
    left: ['chat', 'second'],
    other: ['intentional'],
    right: ['preview']
  })
  expect(result.browserTabs?.map((tab) => tab.id)).toEqual(['intentional', 'prototype'])
})
