import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Plus, Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Props = {
  open: boolean
  targetLabel: string
  prompt: string
  suggestedAction: 'send-bound' | 'new-tab' | null
  busy: boolean
  onPromptChange: (value: string) => void
  onClose: () => void
  onDispatch: (mode: 'send-bound' | 'new-tab') => void
}

export function DispatchBottomComposer({
  open,
  targetLabel,
  prompt,
  suggestedAction,
  busy,
  onPromptChange,
  onClose,
  onDispatch
}: Props): React.JSX.Element | null {
  const t = useTranslate()
  if (!open) {
    return null
  }
  return (
    <div className="mx-4 mb-3 flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-2xs font-medium text-muted-foreground">
          {t('dispatch.sendingToTarget', 'Send to {{target}}', { target: targetLabel })}
        </span>
        <Button variant="ghost" size="xs" onClick={onClose}>
          <X className="size-3" />
          <span>{t('dispatch.collapseComposer', 'Hide')}</span>
        </Button>
      </div>
      <textarea
        rows={2}
        value={prompt}
        onChange={(e) => onPromptChange(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            (e.ctrlKey || e.metaKey) &&
            !e.nativeEvent.isComposing &&
            !busy &&
            prompt.trim()
          ) {
            e.preventDefault()
            onDispatch(suggestedAction ?? 'send-bound')
          }
        }}
        placeholder={t(
          'dispatch.promptPlaceholder',
          'Click a button under a Gemini reply to fill it here, then confirm and send…'
        )}
        className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-2 text-xs outline-none focus:border-ring"
      />
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="xs" onClick={onClose}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          variant={suggestedAction === 'new-tab' ? 'default' : 'outline'}
          size="xs"
          disabled={busy}
          onClick={() => onDispatch('new-tab')}
        >
          <Plus className="size-3" />
          <span>{t('dispatch.newTabDispatch', 'New tab dispatch')}</span>
        </Button>
        <Button
          variant={suggestedAction === 'new-tab' ? 'outline' : 'default'}
          size="xs"
          disabled={busy}
          onClick={() => onDispatch('send-bound')}
        >
          <Send className="size-3" />
          <span>{t('dispatch.sendToBound', 'Send to bound')}</span>
        </Button>
      </div>
    </div>
  )
}
