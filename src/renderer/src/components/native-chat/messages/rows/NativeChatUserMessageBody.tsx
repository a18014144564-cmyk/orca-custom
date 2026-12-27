// The words of something the person said in the chat: their prompts, and their comments on items.
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { splitTaskGoalSegments } from '../../../../../../shared/dispatch/dispatch-task-goal-highlight'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatTextAttachments } from '../../media/text/NativeChatTextAttachments'
import { NativeChatUserMessageFold } from './NativeChatUserMessageFold'

export function NativeChatUserMessageBody({
  messageId,
  markdown,
  drawnMarkdown,
  structuredAttachments = false,
  runtimeContext,
  stagedScope,
  onRefolded
}: {
  messageId: string
  markdown: string
  /** A Slack message's drawn form; copy and folding keep `markdown`. */
  drawnMarkdown?: string
  structuredAttachments?: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  stagedScope?: string | null
  onRefolded?: () => void
}): React.JSX.Element {
  return (
    <NativeChatUserMessageFold
      messageId={messageId}
      markdown={markdown}
      onRefolded={onRefolded}
      // List numbers hang into the bubble's padding; clipping at the text edge cut them off.
      className="-mx-3.5 px-3.5"
    >
      <NativeChatTextAttachments
        content={drawnMarkdown ?? markdown}
        structured={structuredAttachments}
        runtimeContext={runtimeContext}
        stagedScope={stagedScope}
        renderText={(text) => {
          const segments = splitTaskGoalSegments(text)
          if (segments.length === 1 && segments[0]?.kind === 'text') {
            return (
              <NativeChatMarkdown
                rowKey={messageId}
                data-native-chat-find-entry={messageId}
                content={text}
                variant="document"
                slackMentions={drawnMarkdown !== undefined}
                className="text-sm"
                renderCodeBlock={NativeChatCodeBlock}
              />
            )
          }
          return (
            <div data-native-chat-find-entry={messageId}>
              {segments.map((seg, idx) =>
                seg.kind === 'goal' ? (
                  <p
                    key={idx}
                    className="mb-1.5 text-sm font-bold leading-relaxed text-amber-700 dark:text-amber-300"
                  >
                    {seg.text}
                  </p>
                ) : (
                  <NativeChatMarkdown
                    key={idx}
                    rowKey={`${messageId}:${idx}`}
                    content={seg.text}
                    variant="document"
                    slackMentions={drawnMarkdown !== undefined}
                    className="text-sm"
                    renderCodeBlock={NativeChatCodeBlock}
                  />
                )
              )}
            </div>
          )
        }}
      />
    </NativeChatUserMessageFold>
  )
}
