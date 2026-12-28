import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ArrowUpRight, Check, ChevronDown, PanelRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import { resolveDispatchTaskStatus } from '../../../../shared/dispatch/dispatch-model'
import type { DispatchTask, DispatchWindowRef } from './dispatch-model'
import { dispatchStatusDotClass } from './DispatchTaskList'

type Props = {
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  activeWindowLabel: string
  rightOpen: boolean
  notice: { tone: 'ok' | 'warn'; text: string } | null
  onDismissNotice: () => void
  onSelectWindowIndex: (index: number) => void
  onOpenWizard: (mode: 'replace' | 'add') => void
  onOpenComposer: () => void
  onToggleRightPane: () => void
  onFocusWindow: () => void
}

export function DispatchTopBar({
  activeTask,
  activeWindow,
  activeWindowLabel,
  rightOpen,
  notice,
  onDismissNotice,
  onSelectWindowIndex,
  onOpenWizard,
  onOpenComposer,
  onToggleRightPane,
  onFocusWindow
}: Props): React.JSX.Element {
  const t = useTranslate()

  return (
    <header className="flex h-10 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-card/50 px-3">
      <div className="flex min-w-0 items-center gap-1.5">
        {activeTask ? (
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              dispatchStatusDotClass(resolveDispatchTaskStatus(activeTask))
            )}
          />
        ) : null}
        <span className="max-w-[260px] truncate text-xs font-semibold">
          {activeTask ? activeTask.title : t('dispatch.title', 'Dispatch')}
        </span>
        {activeTask?.geminiGenerating ? (
          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-amber-600 dark:text-amber-400">
            Gemini 思考中…
          </span>
        ) : null}

        {notice ? (
          <div className="ml-1 flex max-w-[300px] shrink items-center gap-1 rounded-md border border-border bg-muted/70 px-2 py-0.5 text-2xs text-foreground">
            <span className="truncate">{notice.text}</span>
            <button
              type="button"
              onClick={onDismissNotice}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </div>
        ) : null}
      </div>

      {activeTask ? (
        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-7 max-w-[260px] items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-2xs font-medium transition-colors hover:bg-accent"
              >
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    dispatchStatusDotClass(activeWindow?.status ?? 'idle')
                  )}
                />
                <span className="truncate">{activeWindowLabel}</span>
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[220px]">
              {activeTask.windows.length > 1 ? (
                <>
                  {activeTask.windows.map((win, idx) => (
                    <DropdownMenuItem key={win.id} onSelect={() => onSelectWindowIndex(idx)}>
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          dispatchStatusDotClass(win.status)
                        )}
                      />
                      <span className="flex-1 truncate">{win.label}</span>
                      {idx === activeTask.activeWindowIndex ? <Check className="size-3.5" /> : null}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              ) : null}
              <DropdownMenuItem onSelect={() => onOpenWizard('replace')}>
                <span>{t('dispatch.switchBoundMenu', 'Switch bound window…')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOpenWizard('add')}>
                <span>{t('dispatch.addBoundMenu', 'Add sub-window…')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenComposer}>
                <span>{t('dispatch.manualComposeMenu', 'Compose dispatch…')}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button variant={rightOpen ? 'secondary' : 'ghost'} size="xs" onClick={onToggleRightPane}>
            <PanelRight className="size-3" />
            <span>
              {rightOpen
                ? t('dispatch.collapseSplitShort', 'Hide split')
                : t('dispatch.expandSplitShort', 'Split pane')}
            </span>
          </Button>
          <Button variant="ghost" size="xs" disabled={!activeWindow} onClick={onFocusWindow}>
            <span>{t('dispatch.viewWindow', 'Open window')}</span>
            <ArrowUpRight className="size-3" />
          </Button>
        </div>
      ) : null}
    </header>
  )
}
