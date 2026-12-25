import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ArrowLeft, Eye, EyeOff, RotateCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  DispatchGeminiLoginInteractInput,
  GeminiLoginSnapshotResult
} from '../../../../shared/dispatch/dispatch-gemini-hub'

type Props = {
  open: boolean
  hostLabel: string
  target: RuntimeClientTarget | null
  onLoggedIn: () => void
  onClose: () => void
}

export function DispatchRemoteGeminiLoginModal({
  open,
  hostLabel,
  target,
  onLoggedIn,
  onClose
}: Props): React.JSX.Element | null {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<GeminiLoginSnapshotResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [inputText, setInputText] = useState('')
  const [manualMask, setManualMask] = useState<boolean | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const closedRef = useRef(false)
  const inFlightRef = useRef(false)

  const applySnapshot = useCallback(
    (next: GeminiLoginSnapshotResult) => {
      if (closedRef.current) {
        return
      }
      setSnapshot(next)
      if (next.loggedIn) {
        setSuccess(true)
        setInputText('')
        setTimeout(() => {
          if (!closedRef.current) {
            onLoggedIn()
          }
        }, 700)
      }
    },
    [onLoggedIn]
  )

  const fetchSnapshot = useCallback(
    async (openSignIn: boolean) => {
      if (!target || inFlightRef.current || closedRef.current) {
        return
      }
      inFlightRef.current = true
      setErrorText(null)
      try {
        const res = await callRuntimeRpc<GeminiLoginSnapshotResult>(
          target,
          'dispatch.geminiLoginSnapshot',
          { openSignIn },
          { timeoutMs: 45_000, responseTimeoutMs: 45_000 }
        )
        applySnapshot(res)
      } catch (err) {
        if (!closedRef.current) {
          setErrorText(err instanceof Error ? err.message : 'Snapshot failed')
        }
      }
      inFlightRef.current = false
    },
    [applySnapshot, target]
  )

  useEffect(() => {
    if (!open || !target) {
      return
    }
    closedRef.current = false
    setSuccess(false)
    setInputText('')
    setManualMask(null)
    setSnapshot(null)
    setErrorText(null)
    void fetchSnapshot(true)
    const timer = setInterval(() => {
      void fetchSnapshot(false)
    }, 2000)
    return () => {
      closedRef.current = true
      clearInterval(timer)
    }
  }, [fetchSnapshot, open, target])

  const sendInteract = useCallback(
    async (payload: DispatchGeminiLoginInteractInput) => {
      if (!target || busy || closedRef.current) {
        return
      }
      setBusy(true)
      setErrorText(null)
      try {
        const res = await callRuntimeRpc<GeminiLoginSnapshotResult>(
          target,
          'dispatch.geminiLoginInteract',
          payload,
          { timeoutMs: 45_000, responseTimeoutMs: 45_000 }
        )
        applySnapshot(res)
      } catch (err) {
        if (!closedRef.current) {
          setErrorText(err instanceof Error ? err.message : 'Action failed')
        }
      }
      setBusy(false)
    },
    [applySnapshot, busy, target]
  )

  if (!open) {
    return null
  }

  const isPassword = manualMask ?? snapshot?.focusedIsPassword ?? false

  const handleSubmit = () => {
    const value = inputText
    if (!value) {
      return
    }
    setInputText('')
    void sendInteract({ action: 'text', text: value, submit: true })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-[460px] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="truncate text-sm font-semibold">
            {t('dispatch.remoteLoginTitle', 'Sign in to {{host}} Gemini', { host: hostLabel })}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.remoteLoginBack', 'Back')}
              onClick={() => void sendInteract({ action: 'back' })}
            >
              <ArrowLeft className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.remoteLoginRefresh', 'Refresh')}
              onClick={() => void fetchSnapshot(false)}
            >
              <RotateCw className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" onClick={onClose}>
              <X className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center gap-2 overflow-y-auto p-3">
          {success ? (
            <div className="py-20 text-center text-sm font-semibold text-status-success">
              {t('dispatch.remoteLoginSuccess', 'Remote Windows signed in successfully!')}
            </div>
          ) : (
            <>
              <p className="text-center text-[11px] text-muted-foreground">
                {t(
                  'dispatch.remoteLoginTapHint',
                  'Tap the screen above to click directly on {{host}}. 2FA notification prompts auto-detect when you return.',
                  { host: hostLabel }
                )}
              </p>
              <div
                className="relative aspect-[420/700] w-full max-w-[360px] cursor-pointer overflow-hidden rounded-lg border border-border bg-background"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const xRatio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
                  const yRatio = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
                  void sendInteract({ action: 'tap', xRatio, yRatio })
                }}
              >
                {snapshot?.imageDataUrl ? (
                  <img
                    src={snapshot.imageDataUrl}
                    alt={hostLabel}
                    className="h-full w-full object-fill select-none"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-4 text-center text-xs text-muted-foreground">
                    {t('dispatch.remoteLoginLoading', 'Loading sign-in screen from {{host}}…', {
                      host: hostLabel
                    })}
                  </div>
                )}
              </div>
              {errorText ? <p className="text-xs text-destructive">{errorText}</p> : null}
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 border-t border-border bg-muted/30 p-2.5">
          <Button variant="ghost" size="icon-xs" onClick={() => setManualMask(!isPassword)}>
            {isPassword ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
          <input
            type={isPassword ? 'password' : 'text'}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleSubmit()
              }
            }}
            placeholder={
              isPassword
                ? t(
                    'dispatch.remoteLoginPasswordPlaceholder',
                    'Enter password (sent directly to Win)'
                  )
                : t('dispatch.remoteLoginEmailPlaceholder', 'Enter Google email or phone')
            }
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:border-ring"
          />
          <Button variant="default" size="xs" disabled={!inputText || busy} onClick={handleSubmit}>
            {t('dispatch.remoteLoginFillNext', 'Fill & next')}
          </Button>
        </div>
      </div>
    </div>
  )
}
