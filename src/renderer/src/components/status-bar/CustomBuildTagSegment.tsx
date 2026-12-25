import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { cn } from '@/lib/class-names'
import { parseCustomBuildTag, type CustomBuildInfo } from '../../../../shared/custom-build-info'
import { DesktopOtaUpdateDialog, type DesktopOtaStatusView } from './DesktopOtaUpdateDialog'

const DESKTOP_LATEST_URL_WIN = 'https://orca-dl.paiban.pw/latest/orca-reset-windows-latest.exe'
const DESKTOP_LATEST_URL_MAC = 'https://orca-dl.paiban.pw/latest/orca-reset-macos-latest.dmg'

export function getDesktopCustomBuildInfo(): CustomBuildInfo | null {
  const raw = import.meta.env.VITE_ORCA_CUSTOM_BUILD_TAG as string | undefined
  return parseCustomBuildTag(raw)
}

export function CustomBuildTagSegment(): React.JSX.Element | null {
  const t = useTranslate()
  const info = getDesktopCustomBuildInfo()
  const [ota, setOta] = useState<DesktopOtaStatusView | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const autoShownBuildRef = useRef<string | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      const next = await callRuntimeRpc<DesktopOtaStatusView>(
        { kind: 'local' },
        'ota.status',
        null,
        { background: true }
      )
      setOta(next)
    } catch {
      // Older backend or dev mode without OTA RPC.
    }
  }, [])

  useEffect(() => {
    if (
      ota?.phase === 'ready' &&
      ota.readyBuildTag &&
      autoShownBuildRef.current !== ota.readyBuildTag
    ) {
      autoShownBuildRef.current = ota.readyBuildTag
      setDialogOpen(true)
    }
  }, [ota?.phase, ota?.readyBuildTag])

  const triggerCheck = useCallback(() => {
    setOta((prev) => (prev ? { ...prev, phase: 'checking', lastError: null } : prev))
    void callRuntimeRpc<DesktopOtaStatusView>({ kind: 'local' }, 'ota.check', null)
      .then((next) => setOta(next))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    void loadStatus()
    const earlyTimers = [
      window.setTimeout(() => void loadStatus(), 10_000),
      window.setTimeout(() => void loadStatus(), 22_000)
    ]
    const onFocus = () => void loadStatus()
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => void loadStatus(), 60_000)
    return () => {
      for (const id of earlyTimers) {
        window.clearTimeout(id)
      }
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [loadStatus])

  const isBusy =
    ota?.phase === 'checking' || ota?.phase === 'downloading' || ota?.phase === 'extracting'

  useEffect(() => {
    if (!dialogOpen && !isBusy) {
      return
    }
    const timer = window.setInterval(() => void loadStatus(), 250)
    return () => window.clearInterval(timer)
  }, [dialogOpen, isBusy, loadStatus])

  const displayShortTag = ota?.activeShortTag || info?.shortTag
  if (!displayShortTag) {
    return null
  }

  const isReady = Boolean(ota?.readyShortTag)
  const isDownloading = ota?.phase === 'downloading' || ota?.phase === 'extracting'
  const isBaseUpgrade = !isReady && Boolean(ota?.baseUpgradeShortTag)
  const label = isReady
    ? t('ota.readyRestart', 'OTA {{tag}} · Restart', { tag: ota?.readyShortTag ?? '' })
    : isDownloading
      ? t('ota.downloadingShort', 'Downloading {{pct}}%', { pct: ota?.progressPercent ?? 0 })
      : isBaseUpgrade
        ? t('ota.baseUpgrade', 'New base {{tag}}', { tag: ota?.baseUpgradeShortTag ?? '' })
        : ota?.phase === 'checking'
          ? t('ota.checking', 'Checking…')
          : displayShortTag

  const handleOpen = () => {
    setDialogOpen(true)
    if (!isReady && !isDownloading && !isBaseUpgrade && ota?.phase !== 'checking') {
      triggerCheck()
    }
  }

  const handleClose = () => {
    setDialogOpen(false)
    if (ota?.readyBuildTag) {
      autoShownBuildRef.current = ota.readyBuildTag
    }
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={handleOpen}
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
          {info?.fullLabel ?? displayShortTag}
        </TooltipContent>
      </Tooltip>

      <DesktopOtaUpdateDialog
        open={dialogOpen}
        ota={ota}
        activeShortTag={displayShortTag}
        fullLabel={info?.fullLabel ?? displayShortTag}
        onClose={handleClose}
        onCheck={triggerCheck}
        onApply={() => {
          void callRuntimeRpc({ kind: 'local' }, 'ota.apply', null).catch(() => undefined)
        }}
        onDownloadBase={() => {
          const url =
            getRendererAppPlatform() === 'darwin' ? DESKTOP_LATEST_URL_MAC : DESKTOP_LATEST_URL_WIN
          openAppHttpLink(url, { destination: 'system' })
        }}
      />
    </>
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
