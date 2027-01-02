// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { isManagedWebClient } from '../../../fengshen-modules/guanlan-analysis-steps'
import { NativeChatAssistantMessageRow } from './NativeChatAssistantMessageRow'
import { NativeChatUserMessageRow } from './NativeChatUserMessageRow'

vi.mock('../../../fengshen-modules/guanlan-analysis-steps', () => ({
  isManagedWebClient: vi.fn()
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../../chat-display-prefs', () => ({
  useDesktopChatDisplayPrefs: () => ({ showToolDetails: false })
}))
vi.mock('../../markdown/NativeChatPacedMarkdown', () => ({
  NativeChatPacedMarkdown: ({ content }: { content: string }) => (
    <div data-testid="markdown-body">
      {content}
      {content.includes('.png') ? <div data-guanlan-workspace-image-card="true" /> : null}
    </div>
  )
}))
vi.mock('../../media/images/NativeChatImageAttachments', () => ({
  NativeChatImageAttachments: () => null
}))
vi.mock('../actions/NativeChatAgentControls', () => ({
  NativeChatAgentControls: () => <div data-testid="agent-controls" />
}))
vi.mock('../../../fengshen-modules/GuanlanAnalysisProgressCard', async () => {
  const { createContext } = await import('react')
  return {
    GuanlanAgentAvatar: () => <div data-testid="guanlan-avatar" />,
    GuanlanRowAvatarSuppressedContext: createContext(false),
    GuanlanTurnAnalysisContext: createContext(null)
  }
})
vi.mock('../../../fengshen-modules/ChatBroadcastDialog', () => ({
  ManagedChatBroadcastAction: () => null
}))
vi.mock('../../../fengshen-modules/GuanlanModelTierSelect', () => ({
  GuanlanAutoResolvedTierBadge: () => null
}))
vi.mock('../../../fengshen-modules/GuanlanCompanyAvatar', () => ({
  GuanlanCompanyAvatar: () => <div data-testid="company-avatar" />
}))
vi.mock('../../slack-mirror/NativeChatSlackMirrorPost', () => ({
  NativeChatSlackMirrorPostLine: () => null,
  NativeChatSlackMirrorTag: () => null,
  useNativeChatSlackMirrorPost: () => null
}))
vi.mock('../../NativeChatTypedByTag', () => ({
  NativeChatTypedByTag: () => null,
  useOtherPersonTypist: () => null
}))
vi.mock('./NativeChatUserMessageBody', () => ({
  NativeChatUserMessageBody: ({ markdown }: { markdown: string }) => (
    <div data-testid="user-body">{markdown}</div>
  )
}))
vi.mock('../actions/NativeChatCopyButton', () => ({
  NativeChatCopyButton: () => null
}))
vi.mock('../actions/NativeChatReplyAction', () => ({
  NativeChatReplyAction: () => null
}))
vi.mock('../actions/NativeChatRewindAction', () => ({
  NativeChatRewindAction: () => null
}))
vi.mock('./NativeChatMessageTimestamp', () => ({
  NativeChatMessageTimestamp: () => null
}))
vi.mock('../../bot-request-folded-mail', () => ({
  useFoldedIntoBotRequest: () => false
}))

const COMPACTION_SUMMARY = [
  '## Objective',
  '- 完成六站经营诊断专题战报',
  '',
  '## Important Details',
  '- 仅读默认授权视图',
  '',
  '## Work State',
  '- 已完成查库核对',
  '',
  '## Next Move',
  '- 渲染长图并验收',
  '',
  '## Relevant Files',
  '- /workspace/pretty-report-output/diagnosis-20270102.png'
].join('\n')

function makeMessage(role: 'assistant' | 'user', text: string): NativeChatMessage {
  return {
    id: `${role}-msg-1`,
    role,
    timestamp: null,
    blocks: [{ type: 'text', text }]
  } as NativeChatMessage
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isManagedWebClient).mockReturnValue(true)
})

afterEach(() => {
  cleanup()
})

describe('managed chat internal compaction filtering', () => {
  it('hides compaction summary text, avatar, controls, and image card in managed mode', () => {
    const message = makeMessage('assistant', COMPACTION_SUMMARY)
    const content = deriveNativeChatRowContent(message.blocks)
    const { container } = render(
      <NativeChatAssistantMessageRow
        props={{
          message,
          expandSignal: false,
          onScrollMessageToTop: vi.fn()
        }}
        content={content}
        run={undefined}
        rowRef={createRef<HTMLDivElement>()}
        scrollToTop={vi.fn()}
      />
    )
    expect(container.innerHTML).toBe('')
    expect(screen.queryByTestId('markdown-body')).toBeNull()
    expect(screen.queryByTestId('guanlan-avatar')).toBeNull()
    expect(screen.queryByTestId('agent-controls')).toBeNull()
    expect(container.querySelector('[data-guanlan-workspace-image-card]')).toBeNull()
  })

  it('keeps normal Chinese business reports visible in managed mode', () => {
    const message = makeMessage('assistant', '## 数据采集智能诊断汇报\n\n昨日各站运行正常。')
    const content = deriveNativeChatRowContent(message.blocks)
    render(
      <NativeChatAssistantMessageRow
        props={{
          message,
          expandSignal: false,
          onScrollMessageToTop: vi.fn()
        }}
        content={content}
        run={undefined}
        rowRef={createRef<HTMLDivElement>()}
        scrollToTop={vi.fn()}
      />
    )
    expect(screen.getByTestId('markdown-body').textContent).toContain('数据采集智能诊断汇报')
    expect(screen.getByTestId('guanlan-avatar')).toBeTruthy()
  })

  it('keeps compaction summaries visible outside managed mode', () => {
    vi.mocked(isManagedWebClient).mockReturnValue(false)
    const message = makeMessage('assistant', COMPACTION_SUMMARY)
    const content = deriveNativeChatRowContent(message.blocks)
    render(
      <NativeChatAssistantMessageRow
        props={{
          message,
          expandSignal: false,
          onScrollMessageToTop: vi.fn()
        }}
        content={content}
        run={undefined}
        rowRef={createRef<HTMLDivElement>()}
        scrollToTop={vi.fn()}
      />
    )
    expect(screen.getByTestId('markdown-body').textContent).toContain('## Objective')
  })

  it('hides the synthetic OpenCode compaction continue user message in managed mode', () => {
    const prompt =
      'Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.'
    const message = makeMessage('user', prompt)
    const content = deriveNativeChatRowContent(message.blocks)
    const { container } = render(
      <NativeChatUserMessageRow
        message={message}
        markdown={prompt}
        prose={content.prose}
        rowRef={createRef<HTMLDivElement>()}
        onRefolded={vi.fn()}
      />
    )
    expect(container.innerHTML).toBe('')
    expect(screen.queryByTestId('user-body')).toBeNull()
    expect(screen.queryByTestId('company-avatar')).toBeNull()
  })
})
