import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Check, Copy, Forward, MessageSquarePlus } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIsSentToOrca } from '../../../../shared/dispatch/dispatch-sent-marks'

const ICON_BTN_CLASS =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

type Props = {
  text: string
  onAction: (action: 'send-bound' | 'new-tab', text: string) => void
}

export function DispatchRemoteMessageActions({ text, onAction }: Props): React.JSX.Element {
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
        <span className="ml-1 inline-flex shrink-0 items-center rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 dark:text-emerald-400">
          ✓ 已发 Orca
        </span>
      ) : null}
    </div>
  )
}
