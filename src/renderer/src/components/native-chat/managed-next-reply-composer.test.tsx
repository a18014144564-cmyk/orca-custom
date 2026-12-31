// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import { NativeChatComposer } from './composer/NativeChatComposer'
import { NativeChatComposerEditorOwner } from './composer/editor/native-chat-composer-editor-owner'
import type { NativeChatStructuredComposerTransport } from './composer/submit/native-chat-structured-composer-transport'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { MANAGED_COMPOSER_PLACEHOLDER } from './managed-web-whitelabel'

vi.mock('@/app-shell/platform/managed-web-mode', () => ({ isManagedWebClient: vi.fn() }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

const LIVE_OFFER =
  '如果你想立刻拿到当月最新薪资数据，不用等到明早，我可以马上手动触发一次补采，要吗？'
const TAGGED_PREDICTION = '现在手动触发补采一次'
const TAGGED_RAW = `${LIVE_OFFER}\n<!-- guanlan-next-reply: ${TAGGED_PREDICTION} -->`

function createTransport(): NativeChatStructuredComposerTransport {
  return {
    capturePresentation: () => () => false,
    send: () => true,
    dispatchCommand: async () => ({ handled: true, accepted: true, error: null }),
    optionsSurface: {
      getSnapshot: () => [],
      setOption: async () => ({ snapshot: [] }),
      invokeAction: async () => ({ snapshot: [] }),
      subscribe: () => () => {}
    },
    optionSnapshot: [],
    onError: () => {},
    runtime: 'remote',
    sessionId: 'sess-next-reply-test',
    runtimeEnvironmentId: 'env-test'
  }
}

function chatMessage(id: string, role: 'user' | 'assistant', text: string): NativeChatMessage {
  return { id, role, blocks: [{ type: 'text', text }], timestamp: 0, source: 'transcript' }
}

function renderComposer(options: {
  scopeKey: string
  isWorking: boolean
  messages: NativeChatMessage[]
}) {
  const transport = createTransport()
  return render(
    <TooltipProvider>
      <NativeChatComposerEditorOwner>
        <NativeChatComposer
          terminalTabId="tab-next-reply"
          paneKey="pane-next-reply"
          draftScopeKey={options.scopeKey}
          targetPtyId={null}
          agent="opencode"
          isWorking={options.isWorking}
          structuredTransport={transport}
          recallSource={{ messages: options.messages, withoutImageMarkers: true }}
        />
      </NativeChatComposerEditorOwner>
    </TooltipProvider>
  )
}

function promptParagraph(container: HTMLElement): Element {
  const paragraph = container.querySelector('[data-native-chat-prompt-editor="true"] p')
  if (!paragraph) {
    throw new Error('native chat prompt editor paragraph was not rendered')
  }
  return paragraph
}

beforeEach(() => {
  vi.stubEnv('VITE_ORCA_MANAGED', '1')
  vi.mocked(isManagedWebClient).mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('managed next-reply composer placeholder', () => {
  it('swaps the managed placeholder for the tagged prediction when work finishes', () => {
    const messages = [chatMessage('m-tagged', 'assistant', TAGGED_RAW)]
    const { container, rerender } = renderComposer({
      scopeKey: 'scope-tagged',
      isWorking: true,
      messages
    })
    expect(promptParagraph(container).getAttribute('data-placeholder')).toBe(
      MANAGED_COMPOSER_PLACEHOLDER
    )
    expect(container.textContent).not.toContain('Enter 填充')

    rerender(
      <TooltipProvider>
        <NativeChatComposerEditorOwner>
          <NativeChatComposer
            terminalTabId="tab-next-reply"
            paneKey="pane-next-reply"
            draftScopeKey="scope-tagged"
            targetPtyId={null}
            agent="opencode"
            isWorking={false}
            structuredTransport={createTransport()}
            recallSource={{ messages, withoutImageMarkers: true }}
          />
        </NativeChatComposerEditorOwner>
      </TooltipProvider>
    )
    expect(promptParagraph(container).getAttribute('data-placeholder')).toBe(TAGGED_PREDICTION)
    expect(container.textContent).toContain('Enter 填充')
  })

  it('infers a natural confirmation for the untagged live 08:44 offer', () => {
    const messages = [chatMessage('m-fallback', 'assistant', LIVE_OFFER)]
    const { container } = renderComposer({
      scopeKey: 'scope-fallback',
      isWorking: false,
      messages
    })
    const placeholder = promptParagraph(container).getAttribute('data-placeholder') ?? ''
    expect(placeholder.startsWith('好的，')).toBe(true)
    expect(placeholder).toContain('补采')
    expect(placeholder).not.toContain('要吗')
    expect(container.textContent).toContain('Enter 填充')
  })

  it('upgrades the fallback prediction in place when the tag arrives on a later revision', () => {
    const untagged = [chatMessage('m-rev', 'assistant', LIVE_OFFER)]
    const { container, rerender } = renderComposer({
      scopeKey: 'scope-rev-upgrade',
      isWorking: false,
      messages: untagged
    })
    const fallbackPlaceholder = promptParagraph(container).getAttribute('data-placeholder') ?? ''
    expect(fallbackPlaceholder.startsWith('好的，')).toBe(true)
    expect(fallbackPlaceholder).not.toBe(TAGGED_PREDICTION)

    const tagged = [chatMessage('m-rev', 'assistant', TAGGED_RAW)]
    rerender(
      <TooltipProvider>
        <NativeChatComposerEditorOwner>
          <NativeChatComposer
            terminalTabId="tab-next-reply"
            paneKey="pane-next-reply"
            draftScopeKey="scope-rev-upgrade"
            targetPtyId={null}
            agent="opencode"
            isWorking={false}
            structuredTransport={createTransport()}
            recallSource={{ messages: tagged, withoutImageMarkers: true }}
          />
        </NativeChatComposerEditorOwner>
      </TooltipProvider>
    )
    expect(promptParagraph(container).getAttribute('data-placeholder')).toBe(TAGGED_PREDICTION)
  })

  it('never surfaces the prediction on the non-managed desktop', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '')
    vi.mocked(isManagedWebClient).mockReturnValue(false)
    const messages = [chatMessage('m-desktop', 'assistant', TAGGED_RAW)]
    const { container } = renderComposer({
      scopeKey: 'scope-desktop',
      isWorking: false,
      messages
    })
    expect(promptParagraph(container).getAttribute('data-placeholder')).not.toBe(TAGGED_PREDICTION)
    expect(container.textContent).not.toContain('Enter 填充')
  })
})