// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { startStructuredAgentLaunch } from '@/lib/agent-session/launch/structured-agent-session-launch'
import ManagedAdvisorChatSurface from './ManagedAdvisorChatSurface'
import { resetToNewManagedChat, startNewManagedAdvisorChat } from './managed-chat-store'

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    setActiveView: vi.fn(),
    openAutomationsPage: vi.fn(),
    openPluginsPage: vi.fn()
  }
}))

vi.mock('@/lib/agent-session/launch/structured-agent-session-launch', () => ({
  startStructuredAgentLaunch: vi.fn(() => ({ sessionId: 'sess-test-1' }))
}))

vi.mock('./fengshen-rpc-client', () => ({
  getActiveManagedRuntimeBinding: vi.fn(() => ({
    executionHostId: 'host-1',
    target: { kind: 'remote' }
  })),
  callFengshenRpc: vi.fn()
}))

vi.mock('./types', () => ({
  readStoredManagedUserSummary: vi.fn(() => ({
    scope_mode: 'unrestricted',
    is_boss: true,
    role: 'owner'
  }))
}))

vi.mock('./CollectionDiagnosisChatView', () => ({
  CollectionDiagnosisChatView: () => null
}))

describe('ManagedAdvisorChatSurface 模型档位选择', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    resetToNewManagedChat()
    vi.clearAllMocks()
    vi.stubGlobal('CSS', { supports: () => true })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('默认选中简单档位，发送提问时透传该档位', () => {
    render(<ManagedAdvisorChatSurface />)
    const trigger = screen.getByRole('button', { name: '选择模型档位' })
    expect(trigger.textContent).toContain('简单')
    fireEvent.change(screen.getByLabelText('经营提问'), { target: { value: '今天整体盈亏如何' } })
    fireEvent.click(screen.getByRole('button', { name: '发送提问' }))
    expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(1)
    expect(startStructuredAgentLaunch).toHaveBeenCalledWith(
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({
        prompt: '今天整体盈亏如何',
        launchOptions: { model: 'tenant/guanlan-simple' }
      })
    )
  })

  it('展开菜单仅显示中文三档，切换为高级后发送透传对应档位', () => {
    render(<ManagedAdvisorChatSurface />)
    const trigger = screen.getByRole('button', { name: '选择模型档位' })
    fireEvent.click(trigger)
    const items = screen.getAllByRole('menuitemradio')
    expect(items.map((item) => item.textContent)).toEqual(['简单', '高级', '超级'])
    expect(items[0].getAttribute('aria-checked')).toBe('true')
    expect(items[1].getAttribute('aria-checked')).toBe('false')
    expect(items[2].getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemradio', { name: '高级' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger.textContent).toContain('高级')
    fireEvent.change(screen.getByLabelText('经营提问'), { target: { value: '本周成本偏差大吗' } })
    fireEvent.click(screen.getByRole('button', { name: '发送提问' }))
    expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(1)
    expect(startStructuredAgentLaunch).toHaveBeenCalledWith(
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({
        prompt: '本周成本偏差大吗',
        launchOptions: { model: 'tenant/guanlan-pro' }
      })
    )
  })

  it('切换为超级后点击快捷提问透传对应档位与提问', () => {
    render(<ManagedAdvisorChatSurface />)
    fireEvent.click(screen.getByRole('button', { name: '选择模型档位' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: '超级' }))
    fireEvent.click(screen.getByRole('button', { name: '昨日商圈片盈亏' }))
    expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(1)
    expect(startStructuredAgentLaunch).toHaveBeenCalledWith(
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({
        prompt: expect.stringContaining('商圈片'),
        launchOptions: { model: 'tenant/guanlan-ultra' }
      })
    )
  })

  it('点击外部区域关闭档位菜单', () => {
    render(<ManagedAdvisorChatSurface />)
    fireEvent.click(screen.getByRole('button', { name: '选择模型档位' }))
    expect(screen.getByRole('menu', { name: '选择模型档位' })).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('焦点位于菜单项时按 Escape 关闭菜单并还原焦点到触发按钮', () => {
    render(<ManagedAdvisorChatSurface />)
    const trigger = screen.getByRole('button', { name: '选择模型档位' })
    fireEvent.click(trigger)
    const items = screen.getAllByRole('menuitemradio')
    items[1].focus()
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('未传档位或档位为空白时均回退到简单档位', () => {
    startNewManagedAdvisorChat({ prompt: '测试' })
    startNewManagedAdvisorChat({ prompt: '测试', model: '   ' })
    expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(2)
    expect(startStructuredAgentLaunch).toHaveBeenNthCalledWith(
      1,
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({ launchOptions: { model: 'tenant/guanlan-simple' } })
    )
    expect(startStructuredAgentLaunch).toHaveBeenNthCalledWith(
      2,
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({ launchOptions: { model: 'tenant/guanlan-simple' } })
    )
  })
})
