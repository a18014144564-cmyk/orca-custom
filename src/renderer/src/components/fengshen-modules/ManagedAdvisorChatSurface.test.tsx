// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { startStructuredAgentLaunch } from '@/lib/agent-session/launch/structured-agent-session-launch'
import ManagedAdvisorChatSurface, {
  resetManagedAdvisorChatPrefetchForTest
} from './ManagedAdvisorChatSurface'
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

vi.mock('./ManagedNativeChatPane', () => ({ default: () => null }))

describe('ManagedAdvisorChatSurface 模型档位选择', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    resetToNewManagedChat()
    vi.clearAllMocks()
    vi.stubEnv('VITE_ORCA_MANAGED', undefined)
    vi.stubGlobal('CSS', { supports: () => true })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    resetManagedAdvisorChatPrefetchForTest()
  })

  it('默认选中简单档位，发送提问时透传该档位', async () => {
    render(<ManagedAdvisorChatSurface />)
    const trigger = screen.getByRole('button', { name: '选择参谋模式' })
    expect(trigger.textContent).toContain('观澜 · 简单')
    fireEvent.change(screen.getByLabelText('经营提问'), { target: { value: '今天整体盈亏如何' } })
    fireEvent.click(screen.getByRole('button', { name: '发送提问' }))
    await waitFor(() => expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(1))
    expect(startStructuredAgentLaunch).toHaveBeenCalledWith(
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({
        prompt: '今天整体盈亏如何',
        launchOptions: { model: 'tenant/guanlan-simple' }
      })
    )
  })

  it('展开菜单仅显示中文三档，切换为高级后发送透传对应档位', async () => {
    render(<ManagedAdvisorChatSurface />)
    const trigger = screen.getByRole('button', { name: '选择参谋模式' })
    fireEvent.click(trigger)
    const items = screen.getAllByRole('menuitemradio')
    expect(items).toHaveLength(3)
    expect(screen.getByText('日常查数、快速汇总与简单问答')).toBeTruthy()
    expect(screen.getByText('盈亏归因、多表对比与常规经营分析')).toBeTruthy()
    expect(screen.getByText('复杂经营诊断、策略推演与深度方案')).toBeTruthy()
    expect(items[0].getAttribute('aria-checked')).toBe('true')
    expect(items[1].getAttribute('aria-checked')).toBe('false')
    expect(items[2].getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^高级/ }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger.textContent).toContain('观澜 · 高级')
    fireEvent.change(screen.getByLabelText('经营提问'), { target: { value: '本周成本偏差大吗' } })
    fireEvent.click(screen.getByRole('button', { name: '发送提问' }))
    await waitFor(() => expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(1))
    expect(startStructuredAgentLaunch).toHaveBeenCalledWith(
      FLOATING_TERMINAL_WORKTREE_ID,
      'opencode',
      expect.objectContaining({
        prompt: '本周成本偏差大吗',
        launchOptions: { model: 'tenant/guanlan-pro' }
      })
    )
  })

  it('切换为超级后点击快捷提问透传对应档位与提问', async () => {
    render(<ManagedAdvisorChatSurface />)
    fireEvent.click(screen.getByRole('button', { name: '选择参谋模式' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^超级/ }))
    expect(screen.getByRole('button', { name: '选择参谋模式' }).textContent).toContain(
      '观澜 · 超级'
    )
    fireEvent.click(screen.getByRole('button', { name: '昨日商圈片盈亏' }))
    await waitFor(() => expect(startStructuredAgentLaunch).toHaveBeenCalledTimes(1))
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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    render(<ManagedAdvisorChatSurface />)
    fireEvent.click(screen.getByRole('button', { name: '选择参谋模式' }))
    expect(screen.getByRole('menu', { name: '选择参谋模式' })).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('焦点位于菜单项时按 Escape 关闭菜单并还原焦点到触发按钮', async () => {
    render(<ManagedAdvisorChatSurface />)
    const trigger = screen.getByRole('button', { name: '选择参谋模式' })
    fireEvent.click(trigger)
    const items = screen.getAllByRole('menuitemradio')
    items[1].focus()
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('未传档位或档位为空白时均回退到简单档位', async () => {
    await startNewManagedAdvisorChat({ prompt: '测试' })
    await startNewManagedAdvisorChat({ prompt: '测试', model: '   ' })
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

describe('ManagedAdvisorChatSurface 欢迎页预取', () => {
  const mockLoader = vi.fn<() => Promise<unknown>>()
  const idleKeys = ['requestIdleCallback', 'cancelIdleCallback'] as const
  const idleDescriptors = idleKeys.map(
    (key) => [key, Object.getOwnPropertyDescriptor(window, key)] as const
  )

  function mockIdleCallbacks() {
    const request = vi.fn<typeof window.requestIdleCallback>().mockReturnValue(1)
    const cancel = vi.fn<typeof window.cancelIdleCallback>()
    Object.defineProperty(window, 'requestIdleCallback', { value: request, configurable: true })
    Object.defineProperty(window, 'cancelIdleCallback', { value: cancel, configurable: true })
    return { request, cancel }
  }

  beforeEach(() => {
    window.sessionStorage.clear()
    resetToNewManagedChat()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    mockLoader.mockReset().mockResolvedValue(undefined)
    resetManagedAdvisorChatPrefetchForTest(mockLoader)
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    vi.stubGlobal('CSS', { supports: () => true })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    for (const [key, descriptor] of idleDescriptors) {
      if (descriptor) {
        Object.defineProperty(window, key, descriptor)
      } else {
        Reflect.deleteProperty(window, key)
      }
    }
    resetManagedAdvisorChatPrefetchForTest()
  })

  it('错峰 2000 ms 后才注册空闲回调，卸载时取消回调且只预取一次', () => {
    const { request, cancel } = mockIdleCallbacks()
    request.mockReturnValueOnce(1).mockReturnValueOnce(2)

    const first = render(<ManagedAdvisorChatSurface />)
    vi.advanceTimersByTime(1999)
    expect(request).not.toHaveBeenCalled()
    expect(mockLoader).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(request).toHaveBeenCalledWith(expect.any(Function), { timeout: 2500 })
    expect(mockLoader).not.toHaveBeenCalled()
    first.unmount()
    expect(cancel).toHaveBeenCalledWith(1)

    const second = render(<ManagedAdvisorChatSurface />)
    vi.advanceTimersByTime(2000)
    expect(request).toHaveBeenCalledTimes(2)
    const [prefetch] = request.mock.calls[1]
    prefetch({ didTimeout: false, timeRemaining: () => 50 })
    expect(mockLoader).toHaveBeenCalledTimes(1)

    second.unmount()
    render(<ManagedAdvisorChatSurface />)
    vi.advanceTimersByTime(2000)
    expect(request).toHaveBeenCalledTimes(2)
    expect(mockLoader).toHaveBeenCalledTimes(1)
  })

  it('不支持空闲回调时在 2000 ms 后直接预取，并在卸载时清理定时器', () => {
    Object.defineProperty(window, 'requestIdleCallback', { value: undefined, configurable: true })
    Object.defineProperty(window, 'cancelIdleCallback', { value: undefined, configurable: true })
    const setTimeout = vi.spyOn(window, 'setTimeout')
    const clearTimeout = vi.spyOn(window, 'clearTimeout')

    const first = render(<ManagedAdvisorChatSurface />)
    const pending = setTimeout.mock.calls.findIndex(([, delay]) => delay === 2000)
    expect(pending).toBeGreaterThanOrEqual(0)
    first.unmount()
    expect(clearTimeout).toHaveBeenCalledWith(setTimeout.mock.results[pending]?.value)
    vi.advanceTimersByTime(2000)
    expect(mockLoader).not.toHaveBeenCalled()

    render(<ManagedAdvisorChatSurface />)
    vi.advanceTimersByTime(1999)
    expect(mockLoader).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(mockLoader).toHaveBeenCalledTimes(1)
  })

  it('静默处理预取失败，欢迎页仍可切换档位', async () => {
    const { request } = mockIdleCallbacks()
    mockLoader.mockRejectedValueOnce(new Error('network'))

    render(<ManagedAdvisorChatSurface />)
    vi.advanceTimersByTime(2000)
    const [prefetch] = request.mock.calls[0]
    prefetch({ didTimeout: false, timeRemaining: () => 50 })
    await Promise.resolve()

    expect(mockLoader).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
    const trigger = screen.getByRole('button', { name: '选择参谋模式' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^高级/ }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger.textContent).toContain('观澜 · 高级')
  })

  it.each(['focus', 'hover'])('%s 快捷预取立即触发且不会重复', (interaction) => {
    const { request } = mockIdleCallbacks()
    render(<ManagedAdvisorChatSurface />)
    const editor = screen.getByLabelText('经营提问')
    const prompt = screen.getByRole('button', { name: '昨日商圈片盈亏' })

    if (interaction === 'focus') {
      fireEvent.focus(editor)
    } else {
      fireEvent.mouseEnter(prompt)
    }
    expect(mockLoader).toHaveBeenCalledTimes(1)

    fireEvent.focus(editor)
    fireEvent.mouseEnter(prompt)
    vi.advanceTimersByTime(2000)
    expect(request).not.toHaveBeenCalled()
    expect(mockLoader).toHaveBeenCalledTimes(1)
  })

  it('非托管欢迎页不安排或交互触发预取', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', undefined)
    const { request } = mockIdleCallbacks()
    const setTimeout = vi.spyOn(window, 'setTimeout')

    render(<ManagedAdvisorChatSurface />)
    fireEvent.focus(screen.getByLabelText('经营提问'))
    fireEvent.mouseEnter(screen.getByRole('button', { name: '昨日商圈片盈亏' }))
    vi.advanceTimersByTime(2000)
    expect(request).not.toHaveBeenCalled()
    expect(setTimeout).not.toHaveBeenCalledWith(expect.any(Function), 2000)
    expect(mockLoader).not.toHaveBeenCalled()
  })
})
