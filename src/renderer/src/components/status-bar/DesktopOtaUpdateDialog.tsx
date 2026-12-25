import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { CheckCircle2, Download, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

export type DesktopOtaStatusView = {
  phase: 'idle' | 'checking' | 'downloading' | 'extracting' | 'ready' | 'base-upgrade' | 'error'
  enabled: boolean
  activeTag: string
  activeShortTag: string
  targetShortTag: string | null
  targetNotes: string | null
  downloadedBytes: number
  totalBytes: number
  progressPercent: number
  readyShortTag: string | null
  readyBuildTag: string | null
  baseUpgradeShortTag: string | null
  lastError: string | null
}

function formatMb(bytes: number): string {
  return (Math.max(0, bytes) / 1024 / 1024).toFixed(1)
}

export function DesktopOtaUpdateDialog({
  open,
  ota,
  activeShortTag,
  fullLabel,
  onClose,
  onCheck,
  onApply,
  onDownloadBase
}: {
  open: boolean
  ota: DesktopOtaStatusView | null
  activeShortTag: string
  fullLabel: string
  onClose: () => void
  onCheck: () => void
  onApply: () => void
  onDownloadBase: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [restarting, setRestarting] = useState(false)

  const phase = ota?.phase ?? 'idle'
  const isReady = phase === 'ready' && Boolean(ota?.readyShortTag)
  const isDownloading = phase === 'downloading' || phase === 'extracting'
  const isChecking = phase === 'checking'
  const isBaseUpgrade = !isReady && Boolean(ota?.baseUpgradeShortTag)
  const isError = phase === 'error'
  const pct = Math.max(0, Math.min(100, ota?.progressPercent ?? 0))
  const targetTag = ota?.targetShortTag || ota?.readyShortTag || ''

  const title = isReady
    ? t('ota.readyTitle', 'Update {{tag}} ready', { tag: ota?.readyShortTag ?? '' })
    : phase === 'extracting'
      ? t('ota.extractingTitle', 'Verifying {{tag}}…', { tag: targetTag })
      : isDownloading
        ? t('ota.downloadingTitle', 'Downloading update {{tag}}', { tag: targetTag })
        : isChecking
          ? t('ota.checkingTitle', 'Checking for updates…')
          : isBaseUpgrade
            ? t('ota.baseUpgradeTitle', 'New base installer {{tag}}', {
                tag: ota?.baseUpgradeShortTag ?? ''
              })
            : isError
              ? t('ota.errorTitle', 'Update check failed')
              : t('ota.upToDateTitle', 'Up to date')

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
            {isChecking || isDownloading ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            ) : isReady ? (
              <CheckCircle2 className="size-4 text-status-success" />
            ) : (
              <Download className="size-4 text-muted-foreground" />
            )}
            <span>{title}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {isReady
              ? t('ota.readyDesc', 'No reinstall needed. Restart now to switch (about 1–2s).')
              : isBaseUpgrade
                ? t(
                    'ota.baseUpgradeDesc',
                    'A new native base build is available. Download and install it once.'
                  )
                : t('ota.currentVersion', 'Current version: {{tag}}', {
                    tag: ota?.activeShortTag || activeShortTag
                  })}
          </DialogDescription>
        </DialogHeader>

        {ota?.targetNotes && (isDownloading || isReady) ? (
          <div className="rounded-md border border-border bg-muted/50 px-3 py-2 text-2xs leading-relaxed text-muted-foreground">
            {ota.targetNotes}
          </div>
        ) : null}

        {isDownloading ? (
          <div className="flex flex-col gap-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-foreground transition-[width] duration-150"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-2xs text-muted-foreground">
              <span>{pct}%</span>
              <span>
                {t('ota.downloadProgressSize', '{{downloaded}} / {{total}} MB', {
                  downloaded: formatMb(ota?.downloadedBytes ?? 0),
                  total: formatMb(ota?.totalBytes ?? 0)
                })}
              </span>
            </div>
          </div>
        ) : null}

        {isError ? (
          <div className="rounded-md border border-border bg-muted/50 px-3 py-2 text-2xs text-muted-foreground">
            {t('ota.checkFailedBody', 'OTA check failed: {{error}}', {
              error: ota?.lastError ?? 'unknown'
            })}
          </div>
        ) : null}

        {!isReady && !isDownloading && !isChecking && !isBaseUpgrade && !isError ? (
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-2xs text-muted-foreground">
            {fullLabel}
          </div>
        ) : null}

        <DialogFooter className="gap-1.5 sm:gap-1.5">
          {isReady ? (
            <>
              <Button variant="ghost" size="sm" onClick={onClose}>
                {t('ota.laterRestart', 'Later')}
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={restarting}
                onClick={() => {
                  setRestarting(true)
                  onApply()
                }}
              >
                {restarting ? <Loader2 className="size-3.5 animate-spin" /> : null}
                <span>
                  {restarting
                    ? t('ota.restarting', 'Restarting…')
                    : t('ota.restartNow', 'Restart to apply')}
                </span>
              </Button>
            </>
          ) : isDownloading ? (
            <Button variant="outline" size="sm" onClick={onClose}>
              {t('ota.downloadInBackground', 'Continue in background')}
            </Button>
          ) : isBaseUpgrade ? (
            <>
              <Button variant="ghost" size="sm" onClick={onClose}>
                {t('common.close', 'Close')}
              </Button>
              <Button variant="default" size="sm" onClick={onDownloadBase}>
                {t('ota.downloadInstaller', 'Download installer')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={onClose}>
                {t('common.close', 'Close')}
              </Button>
              <Button variant="outline" size="sm" disabled={isChecking} onClick={onCheck}>
                <RefreshCw className="size-3.5" />
                <span>{t('ota.recheck', 'Check again')}</span>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
