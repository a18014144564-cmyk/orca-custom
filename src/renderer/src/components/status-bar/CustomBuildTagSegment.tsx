import React, { useCallback, useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { cn } from '@/lib/class-names'
import { parseCustomBuildTag, type CustomBuildInfo } from '../../../../shared/custom-build-info'

type DesktopOtaStatus = {
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'base-upgrade' | 'error'
  enabled: boolean
  activeTag: string
  activeShortTag: string
  readyShortTag: string | null
  baseUpgradeShortTag: string | null
  lastError: string | null
}

const DESKTOP_LATEST_URL_WIN = 'https://orca-dl.paiban.pw/latest/orca-reset-windows-latest.exe'
const DESKTOP_LATEST_URL_MAC = 'https://orca-dl.paiban.pw/latest/orca-reset-macos-latest.dmg'

export function getDesktopCustomBuildInfo(): CustomBuildInfo | null {
  const raw = import.meta.env.VITE_ORCA_CUSTOM_BUILD_TAG as string | undefined
  return parseCustomBuildTag(raw)
}

export function CustomBuildTagSegment(): React.JSX.Element | null {
  const t = useTranslate()
  const info = getDesktopCustomBuildInfo()
  const [ota, setOta] = useState<DesktopOtaStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      const next = await callRuntimeRpc<DesktopOtaStatus>({ kind: 'local' }, 'ota.status', null, {
        background: true
      })
      setOta(next)
    } catch {
      // Older backend or dev mode without OTA RPC.
    }
  }, [])

  useEffect(() => {
    void loadStatus()
    const earlyTimers = [
      window.setTimeout(() => void loadStatus(), 10_000),
      window.setTimeout(() => void loadStatus(), 22_000)
    ]
    const onFocus = () => {
      void loadStatus()
    }
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => {
      void loadStatus()
    }, 60_000)
    return () => {
      for (const id of earlyTimers) {
        window.clearTimeout(id)
      }
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [loadStatus])

  useEffect(() => {
    if (!feedback) {
      return
    }
    const timer = window.setTimeout(() => setFeedback(null), 2_500)
    return () => window.clearTimeout(timer)
  }, [feedback])

  const displayShortTag = ota?.activeShortTag || info?.shortTag
  if (!displayShortTag) {
    return null
  }

  const handleClick = () => {
    if (ota?.readyShortTag) {
      void callRuntimeRpc({ kind: 'local' }, 'ota.apply', null).catch(() => undefined)
      return
    }
    if (ota?.baseUpgradeShortTag) {
      const url =
        getRendererAppPlatform() === 'darwin' ? DESKTOP_LATEST_URL_MAC : DESKTOP_LATEST_URL_WIN
      openAppHttpLink(url, { destination: 'system' })
      return
    }
    setChecking(true)
    setFeedback(null)
    void callRuntimeRpc<DesktopOtaStatus>({ kind: 'local' }, 'ota.check', null)
      .then((next) => {
        setOta(next)
        if (!next.readyShortTag && !next.baseUpgradeShortTag) {
          setFeedback(
            next.lastError
              ? t('ota.checkFailedShort', 'Check failed')
              : t('ota.upToDateShort', '{{tag}} · Latest', {
                  tag: next.activeShortTag || displayShortTag
                })
          )
        }
      })
      .catch(() => setFeedback(t('ota.checkFailedShort', 'Check failed')))
      .finally(() => setChecking(false))
  }

  const isReady = Boolean(ota?.readyShortTag)
  const isBaseUpgrade = !isReady && Boolean(ota?.baseUpgradeShortTag)
  const label = isReady
    ? t('ota.readyRestart', 'OTA {{tag}} · Restart', { tag: ota?.readyShortTag ?? '' })
    : isBaseUpgrade
      ? t('ota.baseUpgrade', 'New base {{tag}}', { tag: ota?.baseUpgradeShortTag ?? '' })
      : checking || ota?.phase === 'checking' || ota?.phase === 'downloading'
        ? t('ota.checking', 'Checking…')
        : (feedback ?? displayShortTag)

  const tooltip = isReady
    ? t('ota.readyTooltip', 'Update {{tag}} downloaded. Click to restart and apply.', {
        tag: ota?.readyShortTag ?? ''
      })
    : isBaseUpgrade
      ? t('ota.baseUpgradeTooltip', 'New base installer {{tag}} available. Click to download.', {
          tag: ota?.baseUpgradeShortTag ?? ''
        })
      : (info?.fullLabel ?? displayShortTag)

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={handleClick}
          data-orca-custom-build-tag={ota?.activeTag || info?.raw || displayShortTag}
          className={cn(
            'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium transition-colors',
            isReady
              ? 'bg-status-success/15 text-status-success hover:bg-status-success/25'
              : isBaseUpgrade
                ? 'bg-agent-question/15 text-agent-question-text hover:bg-agent-question/25'
                : 'bg-foreground/[0.06] text-muted-foreground/85 hover:bg-foreground/[0.1] hover:text-foreground'
          )}
        >
          {isReady ? <span className="size-1.5 rounded-full bg-status-success" /> : null}
          <span>{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

export function CustomBuildInlineBadge(): React.JSX.Element | null {
  const info = getDesktopCustomBuildInfo()
  if (!info) {
    return null
  }
  return (
    <span
      title={info.fullLabel}
      className="ml-1.5 shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
    >
      {info.shortTag}
    </span>
  )
}
