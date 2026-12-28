import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Check, Copy, Forward, MessageSquarePlus } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import {
  summarizeDispatchCollapsedText,
  useIsSentToOrca
} from '../../../../shared/dispatch/dispatch-sent-marks'

export function DispatchRemoteCollapsedRow({
  text,
  badge = '✓ 已发 Orca',
  muted = false,
  onExpand
}: {
  text: string
  badge?: string
  muted?: boolean
  onExpand: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onExpand}
      className={
        muted
          ? 'mr-auto flex w-full max-w-[92%] items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/70'
          : 'mr-auto flex w-full max-w-[92%] items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-emerald-500/[0.12]'
      }
    >
      <span
        className={
          muted
            ? 'inline-flex shrink-0 items-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground'
            : 'inline-flex shrink-0 items-center rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-600 dark:text-emerald-400'
        }
      >
        {badge}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {summarizeDispatchCollapsedText(text)}
      </span>
      <span
        className={
          muted
            ? 'shrink-0 text-[10px] font-medium text-muted-foreground'
            : 'shrink-0 text-[10px] font-medium text-emerald-600 dark:text-emerald-400'
        }
      >
        展开 ▾
      </span>
    </button>
  )
}

export function DispatchRemoteMessageCard({
  role,
  text,
  isSent,
  isArchived,
  isExpanded,
  onToggleExpand,
  onAction
}: {
  role: 'user' | 'model'
  text: string
  isSent: boolean
  isArchived: boolean
  isExpanded: boolean
  onToggleExpand: (next: boolean) => void
  onAction: (action: 'send-bound' | 'new-tab', text: string) => void
}): React.JSX.Element {
  if ((isSent || isArchived) && !isExpanded) {
    return (
      <DispatchRemoteCollapsedRow
        text={text}
        badge={isSent ? '✓ 已发 Orca' : role === 'user' ? '已发提问' : '历史回复'}
        muted={!isSent}
        onExpand={() => onToggleExpand(true)}
      />
    )
  }
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-lg border p-3 text-xs leading-relaxed select-text',
        role === 'user'
          ? 'ml-auto max-w-[82%] border-border bg-muted text-foreground'
          : 'mr-auto max-w-[92%] border-border bg-card text-foreground'
      )}
    >
      <div className="break-words whitespace-pre-wrap">{text}</div>
      {role === 'model' ? (
        <DispatchRemoteMessageActions
          text={text}
          onAction={onAction}
          onCollapseSent={isSent || isArchived ? () => onToggleExpand(false) : undefined}
        />
      ) : isArchived ? (
        <button
          type="button"
          onClick={() => onToggleExpand(false)}
          className="self-end text-[10px] font-medium text-muted-foreground hover:text-foreground"
        >
          收起 ▴
        </button>
      ) : null}
    </div>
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
