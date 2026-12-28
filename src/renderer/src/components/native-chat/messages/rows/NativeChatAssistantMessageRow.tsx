import { useContext, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { NativeChatInSubagentSheet } from '../../subagents/native-chat-subagent-sheet-context'
import {
  NativeChatDispatchArchivedIdsContext,
  NativeChatInDispatchPaneContext
} from '../../pane/ownership/native-chat-dispatch-pane-context'
import { cn } from '@/lib/class-names'
import { quietBotAnswer } from '../../../../../../shared/bot-quiet-result'
import { useNativeChatBotAnswers } from './native-chat-bot-answer-context'
import { NativeChatBotFindUnfoldedContext } from '../../viewport/find/native-chat-find-query'
import { nativeChatAgentRowWords } from './native-chat-message-row-words'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type { MessageRowProps } from './NativeChatMessageRow'
import { withLegacyNativeChatIdeasAsList } from '../../../../../../shared/native-chat/visuals/native-chat-visual-directive'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'
import { NATIVE_CHAT_QUOTE_SOURCE_PROPS } from '../../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { NativeChatToolRun } from '../../tools/runs/NativeChatToolRun'
import {
  NativeChatCodeBlock,
  NativeChatPlainCodeBlock
} from '../../markdown/code/NativeChatCodeBlock'
import { NATIVE_CHAT_ROW_LANDING_RING } from './native-chat-row-landing-ring'
import { NativeChatAgentControls } from '../actions/NativeChatAgentControls'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { NativeChatForkAction } from '../actions/NativeChatForkAction'
import { NativeChatDispatchReturnAction } from '../actions/NativeChatDispatchReturnAction'
import { NativeChatMessageTimestamp } from './NativeChatMessageTimestamp'
import {
  summarizeDispatchCollapsedText,
  useIsReturnedToGemini
} from '../../../../../../shared/dispatch/dispatch-sent-marks'
import type { useNativeChatWorkRun } from '../../tools/runs/use-native-chat-work-run'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatGalleryMessageContext } from '../../media/images/gallery/native-chat-image-gallery-context'
import { useDesktopChatDisplayPrefs } from '../../chat-display-prefs'

function messageIsStreaming(
  message: NativeChatMessage,
  working: boolean | undefined,
  trailing: boolean | undefined
): boolean {
  return (
    message.role === 'assistant' &&
    working === true &&
    trailing === true &&
    message.blocks.at(-1)?.type === 'text'
  )
}

export function NativeChatAssistantMessageRow({
  props,
  content,
  run,
  rowRef,
  scrollToTop
}: {
  props: MessageRowProps
  content: ReturnType<typeof deriveNativeChatRowContent>
  run: ReturnType<typeof useNativeChatWorkRun>
  rowRef: React.RefObject<HTMLDivElement | null>
  scrollToTop: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const {
    message,
    activeTurnIsWorking,
    trailingRun,
    continuesTurn = false,
    endsResponse,
    latestResponse = true,
    runtimeContext,
    fork
  } = props
  const { prose, hasImages } = content
  const { showToolDetails } = useDesktopChatDisplayPrefs()
  const toolRun = showToolDetails ? toolRunProps(props, content, run) : null
  const isSystem = message.role === 'system'
  // The same words slot construction chooses the turn's action holder by; Copy needs them.
  const words = nativeChatAgentRowWords(message, t)
  const alreadyReturnedToGemini = useIsReturnedToGemini(words, message.id)
  const streaming = messageIsStreaming(message, activeTurnIsWorking, trailingRun)
  const inBotChat = useNativeChatBotAnswers()
  const inSheet = useContext(NativeChatInSubagentSheet)
  const inDispatchPane = useContext(NativeChatInDispatchPaneContext)
  const archivedIds = useContext(NativeChatDispatchArchivedIdsContext)
  const isArchivedHistory = Boolean(archivedIds?.has(message.id))
  const unfoldedForFind = useContext(NativeChatBotFindUnfoldedContext)
  const [expandedReturned, setExpandedReturned] = useState(false)
  const quiet = quietBotAnswer(words, {
    botAnswer: inBotChat && message.role === 'assistant' && !unfoldedForFind,
    streaming,
    inAutomationTurn: props.inAutomationTurn === true,
    inActingTurn: props.inActingTurn === true
  })
  const shownWords = withLegacyNativeChatIdeasAsList(quiet.words)
  if (!shownWords && !hasImages && !quiet.nothingToReport && !toolRun) {
    return null
  }
  // Hide controls on system asides and the still-working frontier, where more content may arrive. In
  // a turn they belong to its holder, which may draw only images when folding hid its words.
  // A subagent's sheet is read-only history: its rows offer no turn actions.
  const showControls =
    !isSystem &&
    !inSheet &&
    (endsResponse ?? (words.length > 0 && !continuesTurn)) &&
    (words.length > 0 || hasImages) &&
    activeTurnIsWorking !== true

  const collapseReturned =
    inDispatchPane &&
    (alreadyReturnedToGemini || isArchivedHistory) &&
    !streaming &&
    !isSystem &&
    !inSheet &&
    !unfoldedForFind &&
    !expandedReturned

  if (collapseReturned) {
    const preview =
      summarizeDispatchCollapsedText(words) || (hasImages ? '图片回复' : '已发回 Gemini')
    return (
      <div
        ref={rowRef}
        data-native-chat-message-author="agent"
        className={cn('group relative max-w-full select-none', NATIVE_CHAT_ROW_LANDING_RING)}
      >
        <button
          type="button"
          onClick={() => setExpandedReturned(true)}
          className={cn(
            'flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors',
            alreadyReturnedToGemini
              ? 'border-emerald-500/25 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.12]'
              : 'border-border bg-muted/40 hover:bg-muted/70'
          )}
        >
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0',
              alreadyReturnedToGemini
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-muted-foreground'
            )}
          />
          <span
            className={cn(
              'inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none',
              alreadyReturnedToGemini
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {alreadyReturnedToGemini ? '✓ 已发回 Gemini' : '历史回复'}
          </span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{preview}</span>
          <NativeChatMessageTimestamp timestamp={message.timestamp} />
          <span
            className={cn(
              'shrink-0 text-[10px] font-medium',
              alreadyReturnedToGemini
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-muted-foreground'
            )}
          >
            展开
          </span>
        </button>
      </div>
    )
  }

  return (
    <div
      ref={rowRef}
      // The context menu offers Copy message only where the row's controls offer Copy.
      data-native-chat-message-id={showControls && words.length > 0 ? message.id : undefined}
      data-native-chat-message-author={message.role === 'assistant' ? 'agent' : undefined}
      data-native-chat-message-tone={isSystem ? 'faint' : undefined}
      className={cn(
        'group relative max-w-full select-text text-sm leading-relaxed text-chat-foreground',
        NATIVE_CHAT_ROW_LANDING_RING,
        isSystem && 'text-xs text-chat-foreground-faint'
      )}
    >
      <NativeChatImageAttachments
        blocks={prose}
        runtimeContext={runtimeContext}
        enablePreview={runtimeContext !== undefined}
      />
      {shownWords ? (
        <NativeChatPacedMarkdown
          rowKey={message.id}
          data-native-chat-find-entry={isSystem ? undefined : message.id}
          savedRevision={message.journalRevision}
          content={shownWords}
          variant="document"
          className="text-sm"
          renderCodeBlock={isSystem ? NativeChatPlainCodeBlock : NativeChatCodeBlock}
          linkifyFilePaths
          {...(isSystem ? {} : NATIVE_CHAT_QUOTE_SOURCE_PROPS)}
          visualMessageId={message.role === 'assistant' ? message.id : undefined}
          // Only the live turn’s prose frontier can be mid-sentence; structured rows have no per-row streaming flag.
          streaming={streaming}
        />
      ) : null}
      {quiet.nothingToReport ? (
        <p className="text-xs text-chat-foreground-faint">
          {t('bots.chat.nothingToReport', 'Nothing to report')}
        </p>
      ) : null}
      {/* Tool runs rebuild and reorder their images as reads finish. */}
      {toolRun ? (
        <NativeChatGalleryMessageContext value={null}>
          <NativeChatToolRun {...toolRun} />
        </NativeChatGalleryMessageContext>
      ) : null}
      {showControls ? (
        <NativeChatAgentControls
          markdown={words}
          messageId={message.role === 'assistant' ? message.id : undefined}
          timestamp={message.timestamp}
          onScrollToTop={scrollToTop}
          action={
            <>
              {fork ? <NativeChatForkAction itemId={message.id} fork={fork} /> : null}
              <NativeChatDispatchReturnAction
                markdown={words}
                messageId={message.id}
                hasImages={hasImages}
                onCollapseReturned={
                  inDispatchPane &&
                  expandedReturned &&
                  (alreadyReturnedToGemini || isArchivedHistory)
                    ? () => setExpandedReturned(false)
                    : undefined
                }
              />
            </>
          }
          className={cn(
            'mt-2 w-fit select-none',
            !latestResponse &&
              !alreadyReturnedToGemini &&
              fork?.pendingItemId !== message.id &&
              'transition-opacity can-hover:pointer-events-none can-hover:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 [.group:has(:focus-visible)_&]:pointer-events-auto [.group:has(:focus-visible)_&]:opacity-100'
          )}
        />
      ) : null}
    </div>
  )
}

function toolRunProps(
  props: MessageRowProps,
  content: ReturnType<typeof deriveNativeChatRowContent>,
  run: ReturnType<typeof useNativeChatWorkRun>
): React.ComponentProps<typeof NativeChatToolRun> | null {
  if (
    !run &&
    content.tools.length === 0 &&
    content.subagentGroups.length === 0 &&
    content.backgroundTasks.length === 0
  ) {
    return null
  }
  return {
    blocks: run?.blocks ?? content.tools,
    previousTodoWrite: props.previousTodoWrite,
    previousUpdatePlan: props.previousUpdatePlan,
    revealedDiff: run ? run.revealedDiff : props.revealedDiff,
    onRevealDiff: props.onScrollMessageToTop,
    subagentGroups: content.subagentGroups,
    onOpenSubagent: props.onOpenSubagent,
    backgroundTasks: content.backgroundTasks,
    followsProse: content.markdown.length > 0 || content.hasImages,
    expandSignal: props.expandSignal,
    activeTurnIsWorking: props.activeTurnIsWorking,
    trailing: props.trailingRun,
    disclosureId: props.message.id,
    asides: run?.asides,
    runtimeContext: props.runtimeContext
  }
}
