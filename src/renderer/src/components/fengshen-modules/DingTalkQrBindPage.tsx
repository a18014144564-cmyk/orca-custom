import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  cancelDingTalkDeviceBind,
  refreshDingTalkStatus,
  startDingTalkDeviceBind
} from './dingtalk-status-store'
import { sanitizeUiErrorMessage, type UiDingTalkDeviceBindChallenge } from './types'

export type DingTalkQrBindPageProps = {
  onBack: () => void
  onConnected: () => void
}

const POLL_INTERVAL_MS = 2_000
const MAX_QR_WAIT_MS = 180_000

function isSafeDingTalkHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return false
    }
    const host = parsed.hostname.trim().toLowerCase().replace(/\.$/, '')
    return host === 'dingtalk.com' || host.endsWith('.dingtalk.com')
  } catch {
    return false
  }
}

async function renderQrDataUrl(text: string): Promise<string> {
  const { default: QRCodeBrowser } = await import('qrcode/lib/browser')
  return QRCodeBrowser.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240,
    color: {
      dark: '#18181b',
      light: '#ffffff'
    }
  })
}

/**
 * D2: Dedicated DingTalk workspace binding QR page (decoupled from L0 login).
 * Starts a single-instance backend bind challenge, renders a crisp QR code locally,
 * polls `fengshen.dingtalk.status` every 2s, and cancels cleanly on exit/refresh.
 */
export function DingTalkQrBindPage({
  onBack,
  onConnected
}: DingTalkQrBindPageProps): React.JSX.Element {
  const [challenge, setChallenge] = useState<UiDingTalkDeviceBindChallenge | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [expired, setExpired] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [checking, setChecking] = useState(false)
  const onConnectedRef = useRef(onConnected)

  useEffect(() => {
    onConnectedRef.current = onConnected
  }, [onConnected])

  useEffect(() => {
    let cancelled = false
    let expireTimer: number | undefined
    let pollTimer: number | undefined

    setLoading(true)
    setExpired(false)
    setError(null)
    setQrDataUrl(null)
    setChallenge(null)
    setCopied(false)

    void (async () => {
      try {
        const next = await startDingTalkDeviceBind()
        if (cancelled) {
          cancelDingTalkDeviceBind()
          return
        }
        if (!isSafeDingTalkHttpsUrl(next.verificationUrl)) {
          cancelDingTalkDeviceBind()
          setError('检测到非官方钉钉授权链接，已安全拦截，请点击刷新重试。')
          setLoading(false)
          return
        }
        const dataUrl = await renderQrDataUrl(next.verificationUrl)
        if (cancelled) {
          return
        }
        setChallenge(next)
        setQrDataUrl(dataUrl)
        setLoading(false)

        const waitMs = Math.min(MAX_QR_WAIT_MS, Math.max(30_000, next.expiresInSeconds * 1000))
        expireTimer = window.setTimeout(() => {
          if (!cancelled) {
            setExpired(true)
            cancelDingTalkDeviceBind()
          }
        }, waitMs)

        pollTimer = window.setInterval(() => {
          void refreshDingTalkStatus().then((status) => {
            if (!cancelled && status.status === 'connected') {
              onConnectedRef.current()
            }
          })
        }, POLL_INTERVAL_MS)
      } catch (err) {
        if (!cancelled) {
          setError(sanitizeUiErrorMessage(err, '获取钉钉授权二维码失败，请稍后重试。'))
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
      if (expireTimer !== undefined) {
        window.clearTimeout(expireTimer)
      }
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer)
      }
      cancelDingTalkDeviceBind()
    }
  }, [refreshTick])

  const handleBack = useCallback((): void => {
    cancelDingTalkDeviceBind()
    onBack()
  }, [onBack])

  const handleCopyCode = async (): Promise<void> => {
    if (!challenge?.userCode) {
      return
    }
    try {
      await navigator.clipboard.writeText(challenge.userCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  const handleManualCheck = async (): Promise<void> => {
    setChecking(true)
    try {
      const status = await refreshDingTalkStatus()
      if (status.status === 'connected') {
        onConnectedRef.current()
      } else {
        setError(status.message || '暂未检测到手机端完成确认，请扫码授权后稍候再试。')
      }
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <header className="flex items-center gap-2.5 border-b border-border pb-3.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs font-medium"
            onClick={handleBack}
          >
            <ArrowLeft className="size-3.5" />
            <span>返回钉钉连接状态</span>
          </Button>
          <span className="text-muted-foreground/50">|</span>
          <h1 className="text-base font-bold tracking-tight">钉钉工作区绑定扫码</h1>
        </header>

        <section className="mx-auto flex w-full max-w-md flex-col items-center rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
          <h2 className="text-base font-bold tracking-tight">钉钉工作区扫码授权</h2>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            请使用手机钉钉扫描下方二维码，将企业工作区绑定至参谋室
          </p>

          <div className="relative my-5 flex size-52 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-2.5">
            {loading ? (
              <div className="flex flex-col items-center gap-2 text-xs text-zinc-500">
                <RefreshCw className="size-5 animate-spin text-[#ea580c]" />
                <span>正在获取钉钉授权二维码…</span>
              </div>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="钉钉工作区绑定二维码"
                className="size-full rounded-md object-contain"
              />
            ) : (
              <div className="px-3 text-xs leading-5 text-zinc-500">
                二维码暂未加载完成，请点击下方「刷新二维码」重试
              </div>
            )}

            {expired ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 rounded-xl bg-background/92 backdrop-blur-xs">
                <span className="text-xs font-semibold text-[#c2410c] dark:text-[#fb923c]">
                  二维码已过期
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 bg-[#18181b] text-xs text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white"
                  onClick={() => setRefreshTick((v) => v + 1)}
                >
                  点击刷新二维码
                </Button>
              </div>
            ) : null}
          </div>

          {challenge?.userCode && !expired ? (
            <div className="mb-3 flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">授权码</span>
              <code className="font-mono text-sm font-bold tracking-wider text-foreground">
                {challenge.userCode}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={() => void handleCopyCode()}
              >
                {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                <span>{copied ? '已复制' : '复制'}</span>
              </Button>
            </div>
          ) : null}

          {error ? (
            <div className="mb-3 w-full rounded-lg border border-[#ea580c]/30 bg-[#ea580c]/[0.07] px-3 py-2 text-xs text-[#9a3412] dark:text-[#fb923c]">
              {error}
            </div>
          ) : null}

          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-muted/45 px-3 py-1 text-[11px] text-muted-foreground">
            <RefreshCw
              className={cn(
                'size-3 text-[#ea580c]',
                !expired && !loading && qrDataUrl && 'animate-spin'
              )}
            />
            <span>
              {expired
                ? '二维码已失效，请重新获取'
                : loading
                  ? '正在准备安全授权通道…'
                  : '正在等待手机端确认（每 2 秒自动检测）'}
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[11px] text-muted-foreground">
            <span>
              <strong className="text-foreground">1.</strong> 手机钉钉扫码
            </span>
            <span>→</span>
            <span>
              <strong className="text-foreground">2.</strong> 确认绑定工作区
            </span>
            <span>→</span>
            <span>
              <strong className="text-foreground">3.</strong> 自动点亮返回
            </span>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setRefreshTick((v) => v + 1)}
            >
              <RefreshCw className="size-3" />
              <span>刷新二维码</span>
            </Button>

            {challenge?.verificationUrl && !expired ? (
              <Button asChild variant="outline" size="sm" className="h-8 gap-1 text-xs">
                <a href={challenge.verificationUrl} target="_blank" rel="noopener noreferrer">
                  <span>在浏览器打开钉钉授权页</span>
                  <ExternalLink className="size-3" />
                </a>
              </Button>
            ) : null}

            <Button
              type="button"
              size="sm"
              disabled={checking || loading}
              className="h-8 bg-[#ea580c] text-xs font-semibold text-white hover:bg-[#c2410c]"
              onClick={() => void handleManualCheck()}
            >
              {checking ? '检测中…' : '我已完成授权，立即检测'}
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}
