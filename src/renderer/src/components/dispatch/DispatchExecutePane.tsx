import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ArrowLeftRight, ExternalLink, MessageSquare, Plus, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { DispatchTask, DispatchWindowRef } from './dispatch-model'
import type { DispatchTargetHost } from './use-dispatch-targets'
import { dispatchStatusMeta } from './dispatch-target-selection'
import { DispatchSwitchWindowPopover } from './DispatchSwitchWindowPopover'

type Props = {
  task: DispatchTask
  activeWindow: DispatchWindowRef | null
  activeWindowLabel?: string
  hosts: DispatchTargetHost[]
  switchOpen: boolean
  prompt: string
  suggestedAction: 'send-bound' | 'new-tab' | null
  busy: boolean
  onToggleSwitch: () => void
  onSelectWindowIndex: (index: number) => void
  onApplySwitch: (mode: 'replace' | 'add', nextWindow: DispatchWindowRef) => void
  onFocusWindow: (win: DispatchWindowRef) => void
  onReturnToGemini: (task: DispatchTask, win: DispatchWindowRef) => void
  onPromptChange: (value: string) => void
  onDispatch: (mode: 'send-bound' | 'new-tab') => void
}

export function DispatchExecutePane({
  task,
  activeWindow,
  activeWindowLabel,
  hosts,
  switchOpen,
  prompt,
  suggestedAction,
  busy,
  onToggleSwitch,
  onSelectWindowIndex,
  onApplySwitch,
  onFocusWindow,
  onReturnToGemini,
  onPromptChange,
  onDispatch
}: Props): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-muted-foreground">
            {t('dispatch.boundWindow', 'Bound window')}
          </span>
          <Button variant="ghost" size="xs" onClick={onToggleSwitch}>
            <ArrowLeftRight className="size-3" />
            <span>{t('dispatch.switchOrNewWindow', 'Switch / New window')}</span>
          </Button>
        </div>

        {task.windows.length > 1 ? (
          <div className="flex flex-wrap gap-1">
            {task.windows.map((win, idx) => (
              <button
                key={win.id}
                type="button"
                onClick={() => onSelectWindowIndex(idx)}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                  idx === task.activeWindowIndex
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border text-muted-foreground hover:bg-accent'
                )}
              >
                {idx === 0
                  ? t('dispatch.mainWindow', 'Main')
                  : t('dispatch.subTab', 'Tab {{index}}', { index: idx + 1 })}{' '}
                · {dispatchStatusMeta(win.status).label}
              </button>
            ))}
          </div>
        ) : null}

        {activeWindow ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold">
                {activeWindowLabel ?? activeWindow.label}
              </span>
              <span
                className={cn(
                  'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                  dispatchStatusMeta(activeWindow.status).className
                )}
              >
                {dispatchStatusMeta(activeWindow.status).label}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Button variant="outline" size="xs" onClick={() => onFocusWindow(activeWindow)}>
                <ExternalLink className="size-3" />
                <span>{t('dispatch.viewWindow', 'Open window')}</span>
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={() => onReturnToGemini(task, activeWindow)}
              >
                <MessageSquare className="size-3" />
                <span>{t('dispatch.returnToGemini', 'Send back')}</span>
              </Button>
            </div>
          </>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {t(
              'dispatch.noBoundWindowHint',
              'No bound window yet. Click Switch / New window above.'
            )}
          </span>
        )}
      </div>

      {switchOpen ? (
        <DispatchSwitchWindowPopover
          hosts={hosts}
          initialHostId={activeWindow?.hostId}
          onApply={onApplySwitch}
        />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label className="text-[11px] font-medium text-muted-foreground">
          {t('dispatch.promptLabel', 'Message for bound window')}
        </label>
        <textarea
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          rows={5}
          placeholder={t(
            'dispatch.promptPlaceholder',
            'Click a button under a Gemini reply to fill it here, then confirm and send…'
          )}
          className="resize-y rounded-md border border-input bg-background p-2.5 text-xs outline-none focus:border-ring"
        />
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <Button
          variant={suggestedAction === 'new-tab' ? 'outline' : 'default'}
          size="sm"
          disabled={busy}
          onClick={() => onDispatch('send-bound')}
        >
          <Send className="size-3.5" />
          <span>{t('dispatch.sendToBound', 'Send to bound')}</span>
        </Button>
        <Button
          variant={suggestedAction === 'new-tab' ? 'default' : 'outline'}
          size="sm"
          disabled={busy}
          onClick={() => onDispatch('new-tab')}
        >
          <Plus className="size-3.5" />
          <span>{t('dispatch.newTabDispatch', 'New tab dispatch')}</span>
        </Button>
      </div>
    </div>
  )
}
