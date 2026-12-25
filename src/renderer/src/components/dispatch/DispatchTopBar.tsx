import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ArrowLeft,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  ExternalLink,
  RotateCw,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import type { GeminiHubViewMode } from '../../../../shared/dispatch/dispatch-gemini-hub'
import type { DispatchTask, DispatchWindowRef } from './dispatch-model'
import { isDispatchHostOnline } from './dispatch-target-types'
import type { DispatchTargetHost } from './use-dispatch-targets'
import type { HubProbeStatus } from './use-gemini-hub-target'
import { dispatchStatusDotClass } from './DispatchTaskList'

type Props = {
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  activeWindowLabel: string
  hubMode: GeminiHubViewMode
  remoteHubHost: {
    hostId: string
    environmentId: string
    label: string
    loggedIn: boolean | null
  } | null
  localHubLoggedIn: boolean | null
  hosts: readonly DispatchTargetHost[]
  probeByHostId: Readonly<Record<string, HubProbeStatus>>
  notice: { tone: 'ok' | 'warn'; text: string } | null
  onDismissNotice: () => void
  onSelectHub: (mode: GeminiHubViewMode, hostId?: string) => void
  onGoBack: () => void
  onReload: () => void
  onBookmarkCurrent: () => void
  onOpenExternal: () => void
  onOpenRemoteLogin: () => void
  onSelectWindowIndex: (index: number) => void
  onOpenWizard: (mode: 'replace' | 'add') => void
  onOpenComposer: () => void
  onReturnToGemini: () => void
  onFocusWindow: () => void
}

export function DispatchTopBar({
  activeTask,
  activeWindow,
  activeWindowLabel,
  hubMode,
  remoteHubHost,
  localHubLoggedIn,
  hosts,
  probeByHostId,
  notice,
  onDismissNotice,
  onSelectHub,
  onGoBack,
  onReload,
  onBookmarkCurrent,
  onOpenExternal,
  onOpenRemoteLogin,
  onSelectWindowIndex,
  onOpenWizard,
  onOpenComposer,
  onReturnToGemini,
  onFocusWindow
}: Props): React.JSX.Element {
  const t = useTranslate()
  const runtimeHosts = hosts
    .filter((h) => h.kind === 'runtime')
    .sort((a, b) => Number(isDispatchHostOnline(b)) - Number(isDispatchHostOnline(a)))
  const sourceDot =
    hubMode === 'remote'
      ? remoteHubHost?.loggedIn === true
        ? 'bg-status-success'
        : 'bg-muted-foreground/50'
      : localHubLoggedIn === true
        ? 'bg-status-success'
        : 'bg-muted-foreground/50'
  const sourceLabel =
    hubMode === 'remote'
      ? remoteHubHost
        ? `${remoteHubHost.label} Gemini`
        : t('dispatch.hubWaitingShort', 'No Hub')
      : t('dispatch.hubLocalShort', 'Local web')

  return (
    <header className="flex h-10 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-card/50 px-3">
      <div className="flex min-w-0 items-center gap-1.5">
        {hubMode === 'local' ? (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.geminiBack', 'Back')}
              onClick={onGoBack}
            >
              <ArrowLeft className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.geminiReload', 'Reload')}
              onClick={onReload}
            >
              <RotateCw className="size-3.5" />
            </Button>
          </>
        ) : null}

        <span className="max-w-[200px] truncate text-xs font-semibold">
          {activeTask ? activeTask.title : t('dispatch.title', 'Dispatch')}
        </span>
        <span className="text-2xs text-muted-foreground/60">/</span>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <span className={cn('size-1.5 rounded-full', sourceDot)} />
              <span className="truncate">{sourceLabel}</span>
              <ChevronDown className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[210px]">
            {runtimeHosts.map((host) => {
              const status = probeByHostId[host.id]
              const isCurrent = hubMode === 'remote' && remoteHubHost?.hostId === host.id
              const online = isDispatchHostOnline(host)
              return (
                <DropdownMenuItem key={host.id} onSelect={() => onSelectHub('remote', host.id)}>
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      status?.loggedIn || online ? 'bg-status-success' : 'bg-muted-foreground/50'
                    )}
                  />
                  <span className="flex-1 truncate">
                    {`${host.label} ${t('dispatch.stepGemini', 'Gemini')}`}{' '}
                    <span className="text-muted-foreground">
                      (
                      {status?.loggedIn
                        ? t('dispatch.hubSignedIn', 'signed in')
                        : t('dispatch.hubSignedOut', 'signed out')}
                      )
                    </span>
                  </span>
                  {isCurrent ? <Check className="size-3.5" /> : null}
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuItem onSelect={() => onSelectHub('local')}>
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  localHubLoggedIn ? 'bg-status-success' : 'bg-muted-foreground/50'
                )}
              />
              <span className="flex-1">
                {t('dispatch.hubLocalWebOption', 'Local Gemini web')}
                {localHubLoggedIn ? ` · ${t('dispatch.hubSharedShort', 'shared')}` : ''}
              </span>
              {hubMode === 'local' ? <Check className="size-3.5" /> : null}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {hubMode === 'remote' ? (
              <>
                <DropdownMenuItem onSelect={onReload}>
                  <RotateCw className="size-3.5" />
                  <span>{t('dispatch.hubRefresh', 'Refresh')}</span>
                </DropdownMenuItem>
                {remoteHubHost && remoteHubHost.loggedIn === false ? (
                  <DropdownMenuItem onSelect={onOpenRemoteLogin}>
                    <span>
                      {t('dispatch.remoteLoginBtn', 'Remote sign in to {{host}}', {
                        host: remoteHubHost.label
                      })}
                    </span>
                  </DropdownMenuItem>
                ) : null}
              </>
            ) : (
              <>
                <DropdownMenuItem onSelect={onBookmarkCurrent}>
                  <BookmarkPlus className="size-3.5" />
                  <span>{t('dispatch.bookmarkNotebookTitle', 'Save current Gemini notebook')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onOpenExternal}>
                  <ExternalLink className="size-3.5" />
                  <span>{t('dispatch.openInDefaultBrowser', 'Open in default browser')}</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {notice ? (
          <div className="ml-1 flex max-w-[260px] shrink items-center gap-1 rounded-md border border-border bg-muted/70 px-2 py-0.5 text-2xs text-foreground">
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

          <Button variant="ghost" size="xs" disabled={!activeWindow} onClick={onReturnToGemini}>
            {t('dispatch.returnToGeminiShort', 'Fill result')}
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
