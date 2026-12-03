import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resolveStructuredSessionHostTabId,
  retireStructuredAgentSessionTab
} from './structured-agent-session-host-tab-retirement'
import { beginStructuredAgentSessionTabClose } from './structured-agent-session-tab-retirement'
import {
  clearHostSessionTabIdMappings,
  replaceHostSessionTabIdMappings
} from '../../web-session-tabs-sync/identity/tracking-mappings'
import { LOCAL_STRUCTURED_SESSION_OWNER } from '../local-sessions/local-structured-session-owner'
import { isWebSessionCloseIntentPending } from '../../web-session-tabs-sync/closing/web-session-close-intent'
import { captureWebSessionIntentOwner } from '../../web-session-tabs-sync/identity/web-runtime-session-environment'

const { closeSessionMock, callRuntimeRpcMock } = vi.hoisted(() => ({
  closeSessionMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  callRuntimeRpcMock: vi.fn<(...args: unknown[]) => Promise<unknown>>()
}))

vi.mock('../requests/structured-agent-session-close', () => ({
  closeStructuredAgentSession: (...args: unknown[]) => closeSessionMock(...args)
}))

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('../../web-session-tabs-sync/inventory/web-runtime-session-snapshot', () => ({
  refreshWebRuntimeSessionTabsSnapshot: vi.fn().mockResolvedValue(undefined)
}))

describe('structured-agent-session-host-tab-retirement', () => {
  beforeEach(() => {
    closeSessionMock.mockReset()
    callRuntimeRpcMock.mockReset()
  })

  it('targets reopened chat tab ids and falls back to canonical agent-session:<id>', () => {
    const reopenedTabId = 'agent-chat-tab-v1-reopened-123'
    expect(resolveStructuredSessionHostTabId('session-1', reopenedTabId)).toBe(reopenedTabId)
    expect(resolveStructuredSessionHostTabId('session-1', 'tab-local-1')).toBe(
      'agent-session:session-1'
    )
    expect(resolveStructuredSessionHostTabId('session-1')).toBe('agent-session:session-1')
  })

  it('closes the host tab without racing agentSession.close in parallel', async () => {
    const reopenedTabId = 'agent-chat-tab-v1-reopened-456'
    callRuntimeRpcMock.mockResolvedValueOnce({ closed: true })

    const closed = await retireStructuredAgentSessionTab({
      target: { kind: 'local' },
      worktreeId: 'repo-1::/tmp/wt-1',
      sessionId: 'session-1',
      hostTabId: reopenedTabId
    })

    expect(closed).toBe(true)
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'session.tabs.close',
      expect.objectContaining({ tabId: reopenedTabId, reason: 'user' })
    )
    expect(closeSessionMock).not.toHaveBeenCalled()
  })

  it('falls back to agentSession.close on local tab_not_found so the provider stops cleanly', async () => {
    const tabNotFound = Object.assign(new Error('tab_not_found'), { code: 'tab_not_found' })
    callRuntimeRpcMock.mockRejectedValueOnce(tabNotFound)
    closeSessionMock.mockResolvedValueOnce({ closed: true })

    const closed = await retireStructuredAgentSessionTab({
      target: { kind: 'local' },
      worktreeId: 'repo-1::/tmp/wt-1',
      sessionId: 'session-1'
    })

    expect(closed).toBe(true)
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(1)
    expect(closeSessionMock).toHaveBeenCalledWith({ kind: 'local' }, 'session-1')
  })

  it('does not call unfenced agentSession.close when a paired close hits tab_not_found', async () => {
    const tabNotFound = Object.assign(new Error('tab_not_found'), { code: 'tab_not_found' })
    callRuntimeRpcMock.mockRejectedValueOnce(tabNotFound)

    const closed = await retireStructuredAgentSessionTab({
      target: { kind: 'environment', environmentId: 'paired-mac' },
      worktreeId: 'repo-1::/tmp/wt-1',
      sessionId: 'session-1',
      hostTabId: 'agent-session:session-1'
    })

    expect(closed).toBe(true)
    expect(closeSessionMock).not.toHaveBeenCalled()
  })

  it('closes provisional local launches directly via agentSession.close without spurious tab_not_found', async () => {
    closeSessionMock.mockResolvedValueOnce({ closed: true })

    const closed = await retireStructuredAgentSessionTab({
      target: { kind: 'local' },
      worktreeId: 'repo-1::/tmp/wt-1',
      sessionId: 'session-1',
      provisional: true
    })

    expect(closed).toBe(true)
    expect(callRuntimeRpcMock).not.toHaveBeenCalled()
    expect(closeSessionMock).toHaveBeenCalledWith({ kind: 'local' }, 'session-1')
  })

  it('returns false without closing the provider when the host refuses tab close', async () => {
    callRuntimeRpcMock.mockResolvedValueOnce({ refused: true })

    const closed = await retireStructuredAgentSessionTab({
      target: { kind: 'local' },
      worktreeId: 'repo-1::/tmp/wt-1',
      sessionId: 'session-1'
    })

    expect(closed).toBe(false)
    expect(closeSessionMock).not.toHaveBeenCalled()
  })

  it('resolves mapped reopened host tab ids when closing a canonical local or paired chat tab', async () => {
    const worktreeId = 'folder:bot-home-1'
    const sessionId = 'session-reopened-1'
    const localTabId = `structured-agent-session-${sessionId}`
    const reopenedHostTabId = 'agent-chat-tab-v1-reopened-789'
    const layoutOwner = {
      unifiedTabsByWorktree: {},
      groupsByWorktree: {},
      reorderUnifiedTabs: () => {}
    }

    replaceHostSessionTabIdMappings('paired-win', worktreeId, [
      { tabId: localTabId, hostTabId: reopenedHostTabId }
    ])
    replaceHostSessionTabIdMappings(LOCAL_STRUCTURED_SESSION_OWNER, worktreeId, [
      { tabId: localTabId, hostTabId: reopenedHostTabId }
    ])

    try {
      callRuntimeRpcMock.mockResolvedValueOnce({ closed: true })
      beginStructuredAgentSessionTabClose({
        target: { kind: 'environment', environmentId: 'paired-win' },
        worktreeId,
        sessionId,
        tabId: localTabId,
        provisional: false,
        layoutOwner
      })
      expect(
        isWebSessionCloseIntentPending(
          captureWebSessionIntentOwner('paired-win'),
          worktreeId,
          reopenedHostTabId,
          Date.now()
        )
      ).toBe(true)
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'paired-win' },
        'session.tabs.close',
        expect.objectContaining({ tabId: reopenedHostTabId, reason: 'user' })
      )

      callRuntimeRpcMock.mockResolvedValueOnce({ closed: true })
      beginStructuredAgentSessionTabClose({
        target: { kind: 'local' },
        worktreeId,
        sessionId,
        tabId: localTabId,
        provisional: false,
        layoutOwner
      })
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        { kind: 'local' },
        'session.tabs.close',
        expect.objectContaining({ tabId: reopenedHostTabId, reason: 'user' })
      )
      await Promise.resolve()
    } finally {
      clearHostSessionTabIdMappings('paired-win', worktreeId)
      clearHostSessionTabIdMappings(LOCAL_STRUCTURED_SESSION_OWNER, worktreeId)
    }
  })
})
