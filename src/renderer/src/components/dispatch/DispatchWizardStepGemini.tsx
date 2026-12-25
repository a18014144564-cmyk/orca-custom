import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { BookOpen, Check, RotateCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { removeDispatchNotebook, type DispatchNotebook } from './dispatch-model'
import type { GeminiBindMode } from './dispatch-target-selection'

type Props = {
  geminiMode: GeminiBindMode
  notebooks: DispatchNotebook[]
  selectedNotebookId: string | undefined
  scanning: boolean
  scanResult: string | null
  name: string
  onGeminiModeChange: (mode: GeminiBindMode) => void
  onSelectNotebook: (id: string) => void
  onScan: () => void
  onNameChange: (name: string) => void
}

export function DispatchWizardStepGemini({
  geminiMode,
  notebooks,
  selectedNotebookId,
  scanning,
  scanResult,
  name,
  onGeminiModeChange,
  onSelectNotebook,
  onScan,
  onNameChange
}: Props): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-md bg-muted p-0.5">
          {(
            [
              ['notebook', t('dispatch.geminiModeNotebook', 'Notebook')],
              ['current', t('dispatch.geminiModeCurrent', 'Current page')],
              ['blank', t('dispatch.geminiModeBlank', 'Blank chat')]
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => onGeminiModeChange(m)}
              className={cn(
                'rounded px-2 py-1 text-2xs font-medium transition-colors',
                geminiMode === m
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="xs" disabled={scanning} onClick={onScan}>
          <RotateCw className={cn('size-3', scanning && 'animate-spin')} />
          <span>{scanResult ?? t('dispatch.syncNotebooks', 'Sync notebooks')}</span>
        </Button>
      </div>

      {geminiMode === 'notebook' ? (
        <div className="scrollbar-sleek flex max-h-[220px] flex-col gap-0.5 overflow-y-auto border-y border-border py-1">
          {notebooks.length === 0 ? (
            <div className="py-6 text-center text-2xs text-muted-foreground">
              {t(
                'dispatch.noNotebooksHint',
                'No notebooks detected yet. Open Gemini and click Sync notebooks.'
              )}
            </div>
          ) : (
            notebooks.map((nb) => {
              const active = nb.id === selectedNotebookId
              return (
                <button
                  key={nb.id}
                  type="button"
                  onClick={() => onSelectNotebook(nb.id)}
                  className={cn(
                    'group flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                    active ? 'bg-accent font-medium text-foreground' : 'hover:bg-muted/70'
                  )}
                >
                  <BookOpen className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{nb.name}</span>
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation()
                      removeDispatchNotebook(nb.id)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.stopPropagation()
                        removeDispatchNotebook(nb.id)
                      }
                    }}
                    className="hidden rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
                  >
                    <Trash2 className="size-3" />
                  </span>
                  {active ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
                </button>
              )
            })
          )}
        </div>
      ) : null}

      <input
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        placeholder={t('dispatch.taskNamePlaceholderShort', 'Task name (optional)')}
        className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:border-ring"
      />
    </div>
  )
}
