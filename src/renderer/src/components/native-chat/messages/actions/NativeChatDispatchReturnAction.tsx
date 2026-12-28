import { useContext, useEffect, useRef, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatMarkdownImageOwnerContext } from '../../media/images/native-chat-markdown-image-owner'
import {
  returnChatReplyToDispatchGemini,
  useDispatchBindingForChat
} from '@/components/dispatch/dispatch-return-bridge'
import {
  unmarkReturnedToGemini,
  useIsReturnedToGemini
} from '../../../../../../shared/dispatch/dispatch-sent-marks'
import { extractMessageImagesForGemini } from '@/components/dispatch/dispatch-return-images'

export function NativeChatDispatchReturnAction({
  markdown,
  messageId,
  hasImages = false,
  onCollapseReturned
}: {
  markdown: string
  messageId?: string
  hasImages?: boolean
  onCollapseReturned?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const sessionId = useContext(NativeChatMarkdownImageOwnerContext)?.sessionId
  const binding = useDispatchBindingForChat({ sessionId, allowActiveFallback: true })
  const alreadyReturned = useIsReturnedToGemini(markdown, messageId)
  const [sent, setSent] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  if (!binding || (!markdown.trim() && !hasImages)) {
    return null
  }

  const label = sent
    ? t('dispatch.sentBackToGeminiShort', 'Filled into Gemini')
    : t('dispatch.sendReplyBackToGemini', 'Send back to Gemini ({{title}})', {
        title: binding.task.title
      })

  return (
    <>
      <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border" aria-hidden="true" />
      <Tooltip>
        <TooltipTrigger asChild aria-describedby={undefined}>
          <button
            type="button"
            aria-label={label}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-chat-hint transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => {
              const trigger = event.currentTarget
              void extractMessageImagesForGemini(trigger).then((images) => {
                if (returnChatReplyToDispatchGemini(sessionId, markdown, { images, messageId })) {
                  setSent(true)
                  if (timerRef.current) {
                    clearTimeout(timerRef.current)
                  }
                  timerRef.current = setTimeout(() => setSent(false), 1200)
                }
              })
            }}
          >
            {sent ? (
              <Check className="size-3.5 text-status-success" />
            ) : (
              <Undo2 className="size-3.5" />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {label}
        </TooltipContent>
      </Tooltip>
      {alreadyReturned ? (
        onCollapseReturned ? (
          <span className="ml-0.5 inline-flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onCollapseReturned}
              className="inline-flex shrink-0 items-center rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400"
            >
              ✓ 已发回 Gemini · 收起 ▴
            </button>
            <button
              type="button"
              onClick={() => unmarkReturnedToGemini(markdown, messageId)}
              className="inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              撤销
            </button>
          </span>
        ) : (
          <span className="ml-0.5 inline-flex shrink-0 items-center rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 dark:text-emerald-400">
            ✓ 已发回 Gemini
          </span>
        )
      ) : onCollapseReturned ? (
        <button
          type="button"
          onClick={onCollapseReturned}
          className="ml-0.5 inline-flex shrink-0 items-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          收起 ▴
        </button>
      ) : null}
    </>
  )
}
