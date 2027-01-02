// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { useRef, type ComponentProps, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import { WebPairingSecurityNotice } from '@/web/pairing/WebPairingSecurityNotice'
import { connectRuntimeHostAndReloadProjects } from '@/components/status-bar/host-connections/runtime-environment-explicit-connect'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from './pane/actions/use-native-chat-context-menu'
import { useNativeChatPickerState } from './composer/pickers/use-native-chat-picker-state'
import { useNativeChatSkills } from './composer/pickers/use-native-chat-skills'
import { NativeChatComposerDetails } from './composer/controls/NativeChatComposerDetails'
import { NativeChatComposerNotices } from './composer/controls/NativeChatComposerNotices'
import { NativeChatForkAction } from './messages/actions/NativeChatForkAction'
import { NativeChatRewindAction } from './messages/actions/NativeChatRewindAction'
import { ProviderFrameRow } from './messages/diagnostics/NativeChatProviderDetails'
import { useNativeChatHostOutageNotice } from './host-access/use-native-chat-host-outage-notice'
import {
  MANAGED_RECONNECT_COPY,
  MANAGED_RECONNECTING_COPY,
  MANAGED_RESTARTED_COPY,
  MANAGED_UNAVAILABLE_COPY,
  containsManagedBrandOrTechLeak,
  isManagedInternalCompactionSummary,
  isManagedInternalContinuePrompt,
  managedWebOrcaStopText,
  sanitizeManagedWebNoticeText
} from './managed-web-whitelabel'

const { copyImage, writeClipboardText, copyClipboardText } = vi.hoisted(() => ({
  copyImage: vi.fn().mockResolvedValue(undefined),
  writeClipboardText: vi.fn().mockResolvedValue(undefined),
  copyClipboardText: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('@/app-shell/platform/managed-web-mode', () => ({
  isManagedWebClient: vi.fn()
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/store/use-app-store-keys', () => ({
  useAppStoreKey: (key: string, select?: (value: unknown) => unknown) =>
    key === 'settings' ? select?.({ nativeChatComposerDetails: true }) : undefined
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  formatOptionalPrimaryShortcutLabel: () => undefined
}))
vi.mock('@/lib/clipboard/copy-clipboard-text', () => ({ copyClipboardText }))
vi.mock('@/components/ui/dropdown-menu', async () => {
  const { createContext, useContext } = await import('react')
  const Open = createContext(false)
  return {
    DropdownMenu: ({ open, children }: { open: boolean; children?: ReactNode }) => (
      <Open.Provider value={open}>{children}</Open.Provider>
    ),
    DropdownMenuContent: ({ children }: { children?: ReactNode }) =>
      useContext(Open) ? <div role="menu">{children}</div> : null,
    DropdownMenuItem: ({ onSelect, children }: { onSelect?: () => void; children?: ReactNode }) => (
      <button type="button" role="menuitem" onClick={onSelect}>
        {children}
      </button>
    ),
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuShortcut: () => null
  }
})
vi.mock('@/components/ui/dropdown-menu-point-anchor', () => ({
  DropdownMenuPointAnchor: () => null
}))
vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: ReactNode }) => children,
  TooltipContent: () => null
}))
vi.mock('./pane/ownership/use-native-chat-shown-chat', () => ({
  useNativeChatShownChat: () => 'chat'
}))
vi.mock('./pane/actions/use-native-chat-standalone-menu', () => ({
  useNativeChatStandaloneMenu: () => ({
    quickCommands: <span>Quick commands</span>,
    sessionItems: <span>Developer session</span>,
    dialogs: <span>Developer dialog</span>
  })
}))
vi.mock('./selection-quotes/NativeChatSelectionQuote', () => ({
  NativeChatSelectionQuote: () => <span>Selection quote</span>
}))
vi.mock('./media/images/native-chat-image-copy', () => ({
  copyNativeChatImage: copyImage,
  readNativeChatCopyImage: (target: EventTarget | null) =>
    target instanceof HTMLImageElement ? { src: target.src } : undefined
}))
vi.mock('./composer/pickers/use-native-chat-skills', () => {
  const catalog = {
    status: 'ready' as const,
    skills: [],
    loading: false,
    error: null,
    retry: vi.fn()
  }
  return { useNativeChatSkills: vi.fn(() => catalog) }
})
vi.mock('./composer/controls/NativeChatComposerWorkspace', () => ({
  NativeChatComposerWorkspace: () => <span>Developer workspace</span>
}))
vi.mock('./slack-mirror/native-chat-slack-mirror', () => ({
  useNativeChatRewindConfirm: () => undefined,
  useNativeChatSlackMirrorContext: () => null
}))
vi.mock('@/web/pairing/web-pairing-security-guidance', () => ({
  webPairingSecurityGuidance: () => 'Ed25519 pairing guidance'
}))
vi.mock('@/web/pairing/web-runtime-environment', () => ({
  readStoredWebRuntimeEnvironment: () => null
}))
vi.mock('@/web/runtime/security/web-device-key-support', () => ({
  readWebDeviceKeySupport: () => false
}))
vi.mock('./pane/ownership/native-chat-view-memory', async () => {
  const { useState } = await import('react')
  return { useNativeChatViewGuard: (_key: string, initial: boolean) => useState(initial) }
})
vi.mock('@/runtime/hosts/wsl/wsl-host-set-aside', () => ({
  useWslHostToSetAside: () => 'Ubuntu-24.04',
  openWslHostSetAsideDialog: vi.fn()
}))
vi.mock('@/runtime/hosts/wsl/wsl-host-user-start', () => ({
  startWslHostAndReloadProjects: vi.fn()
}))
vi.mock('@/components/status-bar/host-connections/runtime-environment-explicit-connect', () => ({
  connectRuntimeHostAndReloadProjects: vi.fn().mockResolvedValue(undefined)
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isManagedWebClient).mockReturnValue(true)
  vi.stubGlobal('api', { ui: { writeClipboardText } })
})

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  cleanup()
  vi.unstubAllGlobals()
})

const rewind = {
  disabledReason: null,
  request: vi.fn().mockResolvedValue(undefined)
} as ComponentProps<typeof NativeChatRewindAction>['rewind']

const noop = (): void => {}

function ContextMenuFixture({
  onPaste = noop,
  showTerminalPaneActions = true
}: {
  onPaste?: () => void
  showTerminalPaneActions?: boolean
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef(null)
  const messageListRef = useRef({ messageCopyText: () => '示例消息' })
  const { onContextMenuCapture, menu } = useNativeChatContextMenu({
    rootRef,
    composerRef,
    messageListRef,
    actions: { ...emptyNativeChatContextMenuActions, onPaste },
    resolveOrcaSessionId: async () => 'internal-session-id',
    onFind: vi.fn(),
    showTerminalPaneActions,
    ...(showTerminalPaneActions ? { onHandOff: vi.fn(), onSwitchToTerminal: vi.fn(), rewind } : {})
  })
  return (
    <div ref={rootRef} onContextMenuCapture={onContextMenuCapture}>
      <p data-native-chat-message-id="message-1">示例消息</p>
      <img alt="示例图片" src="data:image/png;base64,AA==" />
      <textarea aria-label="输入框" />
      <div data-testid="blank" />
      {menu}
    </div>
  )
}

function menuLabels(): string[] {
  return within(screen.getByRole('menu'))
    .getAllByRole('menuitem')
    .map((item) => item.textContent ?? '')
}

describe('native chat context menu', () => {
  it('offers only copy message on a managed transcript row', () => {
    render(<ContextMenuFixture />)
    fireEvent.contextMenu(screen.getByText('示例消息'))
    expect(menuLabels()).toEqual(['复制消息'])
    expect(screen.getByRole('menu').textContent).not.toMatch(
      /Orca|会话 ID|Session ID|终端|terminal|Split|拆分|Hand off|交接|Find|查找|Rewind|Slack/i
    )
    expect(screen.queryByText('Developer dialog')).toBeNull()
    expect(screen.queryByText('Selection quote')).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: '复制消息' }))
    expect(writeClipboardText).toHaveBeenCalledWith('示例消息')
  })

  it('copies selected text and images, allows paste, and does not open on blank space', () => {
    const onPaste = vi.fn()
    render(<ContextMenuFixture onPaste={onPaste} />)
    fireEvent.contextMenu(screen.getByTestId('blank'))
    expect(screen.queryByRole('menu')).toBeNull()

    const message = screen.getByText('示例消息')
    const range = document.createRange()
    range.selectNodeContents(message)
    window.getSelection()?.addRange(range)
    fireEvent.contextMenu(message)
    expect(menuLabels()).toEqual(['复制', '复制消息'])
    fireEvent.click(screen.getByRole('menuitem', { name: '复制' }))
    expect(copyClipboardText).toHaveBeenCalledWith({ text: '示例消息', failureMessage: '复制失败' })
    window.getSelection()?.removeAllRanges()

    fireEvent.contextMenu(screen.getByRole('img', { name: '示例图片' }))
    expect(menuLabels()).toEqual(['复制图片'])
    fireEvent.click(screen.getByRole('menuitem', { name: '复制图片' }))
    expect(copyImage).toHaveBeenCalledOnce()

    fireEvent.contextMenu(screen.getByRole('textbox', { name: '输入框' }))
    expect(menuLabels()).toEqual(['粘贴'])
    fireEvent.click(screen.getByRole('menuitem', { name: '粘贴' }))
    expect(onPaste).toHaveBeenCalledOnce()
  })

  it('keeps the desktop session and find items', () => {
    vi.mocked(isManagedWebClient).mockReturnValue(false)
    render(<ContextMenuFixture showTerminalPaneActions={false} />)
    fireEvent.contextMenu(screen.getByText('示例消息'))
    expect(screen.getByRole('menuitem', { name: /Copy Orca Session ID/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Find/i })).toBeTruthy()
  })
})

function renderPicker(draft: string) {
  const onPickerOpened = vi.fn()
  const agentCommands = [{ name: 'help', description: 'Help' }] as Parameters<
    typeof useNativeChatPickerState
  >[0]['agentCommands']
  const options = {
    agent: 'opencode',
    terminalTabId: 'tab-1',
    draftScopeKey: 'chat',
    agentCommands,
    recalledFromHistory: false,
    disabled: false,
    isComposing: () => false,
    onPickerOpened,
    textareaRef: { current: null },
    setDraft: vi.fn(),
    setCaret: vi.fn(),
    setActiveSuggestion: vi.fn()
  } satisfies Omit<Parameters<typeof useNativeChatPickerState>[0], 'draft' | 'caret'>
  const hook = renderHook(
    ({ draft: value }) =>
      useNativeChatPickerState({ ...options, draft: value, caret: value.length }),
    { initialProps: { draft } }
  )
  return { ...hook, onPickerOpened }
}

it.each(['/help', '@src/'])('does not open or scan for managed picker input %s', (draft) => {
  const { result, onPickerOpened } = renderPicker(draft)
  expect(result.current.autocomplete).toEqual({ mode: 'none' })
  expect(useNativeChatSkills).toHaveBeenLastCalledWith('opencode', 'tab-1', false, undefined)
  expect(onPickerOpened).not.toHaveBeenCalled()
})

it('keeps desktop slash completion and responds to the managed mode boundary', () => {
  const managed = renderPicker('/help')
  expect(managed.result.current.autocomplete).toEqual({ mode: 'none' })
  managed.unmount()
  vi.mocked(isManagedWebClient).mockReturnValue(false)
  const desktop = renderPicker('/help')
  expect(desktop.result.current.autocomplete.mode).toBe('slash')
})

function DeveloperControls() {
  const fork = {
    pendingItemId: null,
    support: { kind: 'unknown' },
    request: vi.fn().mockResolvedValue(undefined)
  } as ComponentProps<typeof NativeChatForkAction>['fork']
  return (
    <>
      <NativeChatForkAction itemId="message-1" fork={fork} />
      <NativeChatRewindAction itemId="message-1" rewind={rewind} />
      <ProviderFrameRow
        block={{ type: 'text', text: 'message' }}
        summary="Diagnostic summary"
        detail="raw frame"
      />
      <NativeChatComposerDetails
        terminalTabId="tab-1"
        isWorking={false}
        structuredTransport={undefined}
      />
      <WebPairingSecurityNotice />
    </>
  )
}

it('does not mount developer controls in managed mode', () => {
  const { container } = render(<DeveloperControls />)
  expect(container.childElementCount).toBe(0)
})

it('retains the developer controls in desktop mode', () => {
  vi.mocked(isManagedWebClient).mockReturnValue(false)
  render(<DeveloperControls />)
  expect(screen.getByRole('button', { name: 'Fork from this response' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Rewind to here' })).toBeTruthy()
  expect(screen.getByText('Diagnostic summary')).toBeTruthy()
  expect(screen.getByText('Developer workspace')).toBeTruthy()
  expect(screen.getByText('Ed25519 pairing guidance')).toBeTruthy()
})

const outages = [
  { kind: 'offline', hostLabel: 'prod-ubuntu-01', canReconnect: true },
  { kind: 'stopped', hostLabel: 'Ubuntu-24.04', canReconnect: true },
  { kind: 'reconnecting', hostLabel: 'prod-ubuntu-01', canReconnect: false }
] as const

it.each(outages)('white-labels the $kind host outage', async (outage) => {
  type Outage = NonNullable<Parameters<typeof useNativeChatHostOutageNotice>[0]>
  const { result } = renderHook(() =>
    useNativeChatHostOutageNotice({ ...outage, environmentId: 'host-1' } as Outage)
  )
  const notice = result.current
  if (!notice) {
    throw new Error('Expected an outage notice')
  }
  expect(notice.text).toBe(
    outage.kind === 'reconnecting' ? MANAGED_RECONNECTING_COPY : MANAGED_RECONNECT_COPY
  )
  expect(notice.text).not.toMatch(/prod-ubuntu-01|Orca|Ubuntu/i)
  expect(notice.content).toBeUndefined()
  expect(notice.action?.label).toBe(outage.canReconnect ? '重新连接' : undefined)
  render(<NativeChatComposerNotices notices={[notice]} />)
  expect(screen.getByText(notice.text)).toBeTruthy()
  if (outage.canReconnect) {
    await act(async () => {
      fireEvent.click(screen.getByText('重新连接'))
    })
    expect(connectRuntimeHostAndReloadProjects).toHaveBeenCalledWith('host-1')
  }
})

it('redacts composer notice content, raw diagnostics, and the error copy action', () => {
  const { container } = render(
    <NativeChatComposerNotices
      notices={[
        {
          key: 'outage',
          kind: 'error',
          text: 'OpenCode daemon disconnected (502)',
          content: <span>prod-ubuntu-01</span>,
          errorText: 'ECONNREFUSED'
        }
      ]}
    />
  )
  expect(screen.getByText(MANAGED_RECONNECT_COPY)).toBeTruthy()
  expect(container.textContent).not.toMatch(/OpenCode|502|prod-ubuntu-01|ECONNREFUSED/)
  expect(container.querySelector('pre')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copy error' })).toBeNull()
})

it('does not render managed sign-in commands or recovery actions', () => {
  type SignIn = NonNullable<
    ComponentProps<typeof NativeChatComposerNotices>['notices'][number]['signIn']
  >
  const onDismiss = vi.fn()
  render(
    <NativeChatComposerNotices
      notices={[
        {
          key: 'sign-in',
          kind: 'error',
          text: 'OpenCode sign-in required',
          signIn: {} as SignIn,
          signInDetails: 'Run opencode auth login',
          action: { label: 'Log in from terminal', onClick: vi.fn() },
          onDismiss
        }
      ]}
    />
  )
  expect(screen.getByText(MANAGED_RECONNECT_COPY)).toBeTruthy()
  expect(screen.queryByText(/OpenCode|terminal/i)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(onDismiss).toHaveBeenCalledOnce()
})

it.each([
  'Orca',
  'OpenCode',
  'Codex',
  'Claude',
  'Antigravity',
  'Worktree',
  'Provider',
  '终端',
  '会话 ID',
  '服务器地址：prod-ubuntu-01'
])('redacts %s even in mixed-language notices', (word) => {
  const text = `${word} 暂不可用`
  expect(containsManagedBrandOrTechLeak(text)).toBe(true)
  expect(sanitizeManagedWebNoticeText(text)).toBe(MANAGED_UNAVAILABLE_COPY)
  expect(sanitizeManagedWebNoticeText(text, { kind: 'error' })).toBe(MANAGED_RECONNECT_COPY)
})

it('keeps clean Chinese and distinguishes a completed restart from an outage', () => {
  expect(sanitizeManagedWebNoticeText('  剪贴板字数超限，请缩短后再试。  ')).toBe(
    '剪贴板字数超限，请缩短后再试。'
  )
  expect(sanitizeManagedWebNoticeText('')).toBe(MANAGED_RECONNECT_COPY)
  expect(sanitizeManagedWebNoticeText('Unable to load')).toBe(MANAGED_UNAVAILABLE_COPY)
  expect(sanitizeManagedWebNoticeText('Orca restarted successfully')).toBe(MANAGED_RESTARTED_COPY)
  expect(sanitizeManagedWebNoticeText('Orca restarted but is offline')).toBe(MANAGED_RECONNECT_COPY)
  expect(sanitizeManagedWebNoticeText('Orca needs a restart')).toBe(MANAGED_RECONNECT_COPY)
  expect(managedWebOrcaStopText(false)).toBe(MANAGED_RESTARTED_COPY)
  expect(managedWebOrcaStopText(true)).toBe('经营参谋服务已完成重连，您可以点击继续或直接提问。')
})

it('identifies internal OpenCode compaction summaries without matching normal reports', () => {
  const fullSummary = [
    '## Objective',
    '- 完成经营诊断专题战报',
    '',
    '## Important Details',
    '- 仅读默认授权视图',
    '',
    '## Work State',
    '- 已完成查库核对',
    '',
    '## Next Move',
    '- 渲染长图并复核',
    '',
    '## Relevant Files',
    '- /workspace/pretty-report-output/diagnosis-20270102.png'
  ].join('\n')
  const partialSummary = '## Objective\n- 续跑专题\n\n## Work State\n- 核对中\n\n## Next Move\n- 出图'
  const normalReport = '## 数据采集智能诊断汇报\n\n本期 Objective 达成良好，详见各站报表。'
  const singleHeading = '## Objective\n- 仅有一段普通目标说明'

  expect(isManagedInternalCompactionSummary(fullSummary)).toBe(true)
  expect(isManagedInternalCompactionSummary(partialSummary)).toBe(true)
  expect(isManagedInternalCompactionSummary(normalReport)).toBe(false)
  expect(isManagedInternalCompactionSummary(singleHeading)).toBe(false)

  expect(
    isManagedInternalContinuePrompt(
      '  Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.  '
    )
  ).toBe(true)
  expect(isManagedInternalContinuePrompt('继续核对昨天的数据')).toBe(false)
  expect(isManagedInternalContinuePrompt('Continue if you have next steps')).toBe(false)
})
