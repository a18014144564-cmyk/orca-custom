import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Check, Copy, Forward, MessageSquarePlus } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  summarizeDispatchCollapsedText,
  useIsSentToOrca
} from '../../../../shared/dispatch/dispatch-sent-marks'

export function DispatchRemoteCollapsedRow({
  text,
  onExpand
}: {
  text: string
  onExpand: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onExpand}
      className="mr-auto flex w-full max-w-[92%] items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-emerald-500/[0.12]"
    >
      <span className="inline-flex shrink-0 items-center rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 dark:text-emerald-400">
        ✓ 已发 Orca
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {summarizeDispatchCollapsedText(text)}
      </span>
      <span className="shrink-0 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
        展开 ▾
      </span>
    </button>
  )
}

const ICON_BTN_CLASS =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

type Props = {
  text: string
  onAction: (action: 'send-bound' | 'new-tab', text: string) => void
  onCollapseSent?: () => void
}

export function DispatchRemoteMessageActions({
  text,
  onAction,
  onCollapseSent
}: Props): React.JSX.Element {
  const t = useTranslate()
  const alreadySent = useIsSentToOrca(text)
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  const handleCopy = () => {
    void window.api.ui.writeClipboardText(text).catch(() => undefined)
    setCopied(true)
    if (timerRef.current) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(() => setCopied(false), 1500)
  }

  const copyLabel = copied ? t('common.copied', 'Copied') : t('common.copy', 'Copy')
  const sendLabel = t('dispatch.sendToBound', 'Send to bound')
  const newTabLabel = t('dispatch.newTabDispatch', 'New tab dispatch')

  return (
    <div className="-ml-1 flex h-6 items-center gap-1 pt-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={ICON_BTN_CLASS}
            aria-label={copyLabel}
            onClick={handleCopy}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{copyLabel}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={ICON_BTN_CLASS}
            aria-label={sendLabel}
            onClick={() => onAction('send-bound', text)}
          >
            <Forward className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{sendLabel}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={ICON_BTN_CLASS}
            aria-label={newTabLabel}
            onClick={() => onAction('new-tab', text)}
          >
            <MessageSquarePlus className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{newTabLabel}</TooltipContent>
      </Tooltip>
      {alreadySent ? (
        onCollapseSent ? (
          <button
            type="button"
            onClick={onCollapseSent}
            className="ml-1 inline-flex shrink-0 items-center rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400"
          >
            ✓ 已发 Orca · 收起 ▴
          </button>
        ) : (
          <span className="ml-1 inline-flex shrink-0 items-center rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 dark:text-emerald-400">
            ✓ 已发 Orca
          </span>
        )
      ) : null}
    </div>
  )
}
