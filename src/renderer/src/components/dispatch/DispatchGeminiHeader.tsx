import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  ExternalLink,
  Link2,
  RotateCw,
  Sparkles,
  SquarePen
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
import { isDispatchHostOnline } from './dispatch-target-types'
import type { DispatchTargetHost } from './use-dispatch-targets'
import type { HubProbeStatus } from './use-gemini-hub-target'

type Props = {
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
  onSelectHub: (mode: GeminiHubViewMode, hostId?: string) => void
  onGoBack: () => void
  onReload: () => void
  onNewChat?: () => void
  onBindCurrent?: () => void
  onBookmarkCurrent: () => void
  onOpenExternal: () => void
  onOpenRemoteLogin: () => void
}

export function DispatchGeminiHeader({
  hubMode,
  remoteHubHost,
  localHubLoggedIn,
  hosts,
  probeByHostId,
  onSelectHub,
  onGoBack,
  onReload,
  onNewChat,
  onBindCurrent,
  onBookmarkCurrent,
  onOpenExternal,
  onOpenRemoteLogin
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
    <div className="dispatch-col-head-gemini">
      <div className="flex min-w-0 items-center gap-1.5">
        <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-xs font-semibold">{t('dispatch.stepGemini', 'Gemini')}</span>
        <span className="text-2xs text-muted-foreground/60">·</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <span className={cn('size-1.5 shrink-0 rounded-full', sourceDot)} />
              <span className="truncate">{sourceLabel}</span>
              <ChevronDown className="size-3 shrink-0" />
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
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {hubMode === 'local' ? (
          <>
            {onBindCurrent ? (
              <Button
                variant="ghost"
                size="icon-xs"
                title="绑定当前 Gemini 对话到此任务"
                onClick={onBindCurrent}
              >
                <Link2 className="size-3.5" />
              </Button>
            ) : null}
            {onNewChat ? (
              <Button
                variant="ghost"
                size="icon-xs"
                title={t('dispatch.geminiNewChat', 'New Gemini chat / task')}
                onClick={onNewChat}
              >
                <SquarePen className="size-3.5" />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.geminiBack', 'Back')}
              onClick={onGoBack}
            >
              <ArrowLeft className="size-3.5" />
            </Button>
          </>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          title={t('dispatch.geminiReload', 'Reload')}
          onClick={onReload}
        >
          <RotateCw className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
