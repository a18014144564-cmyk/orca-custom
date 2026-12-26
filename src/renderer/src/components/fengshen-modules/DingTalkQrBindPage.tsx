import React, { useEffect, useState } from 'react'
import { ArrowLeft, QrCode, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { refreshDingTalkStatus } from './dingtalk-status-store'

export type DingTalkQrBindPageProps = {
  onBack: () => void
  onConnected: () => void
}

const POLL_INTERVAL_MS = 2_000
const QR_EXPIRE_MS = 120_000

/**
 * D2: Dedicated DingTalk workspace binding QR page (decoupled from L0 login).
 * Polls `fengshen.dingtalk.status` every 2s and returns automatically once bound.
 */
export function DingTalkQrBindPage({
  onBack,
  onConnected
}: DingTalkQrBindPageProps): React.JSX.Element {
  const [expired, setExpired] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [checking, setChecking] = useState(false)
  const [hint, setHint] = useState<string>('请使用手机钉钉扫描下方二维码，将企业工作区绑定至参谋室')

  useEffect(() => {
    setExpired(false)
    const expireTimer = window.setTimeout(() => {
      setExpired(true)
    }, QR_EXPIRE_MS)

    const pollTimer = window.setInterval(() => {
      void refreshDingTalkStatus().then((status) => {
        if (status.status === 'connected') {
          onConnected()
        }
      })
    }, POLL_INTERVAL_MS)

    return () => {
      window.clearTimeout(expireTimer)
      window.clearInterval(pollTimer)
    }
  }, [onConnected, refreshTick])

  const handleManualCheck = async (): Promise<void> => {
    setChecking(true)
    try {
      const status = await refreshDingTalkStatus()
      if (status.status === 'connected') {
        onConnected()
      } else {
        setHint(status.message || '暂未检测到手机端完成确认，请扫码后稍候再试。')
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
            onClick={onBack}
          >
            <ArrowLeft className="size-3.5" />
            <span>返回钉钉连接状态</span>
          </Button>
          <span className="text-muted-foreground/50">|</span>
          <h1 className="text-base font-bold tracking-tight">钉钉工作区绑定扫码</h1>
        </header>

        <section className="mx-auto flex w-full max-w-md flex-col items-center rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
          <h2 className="text-base font-bold tracking-tight">钉钉工作区扫码授权</h2>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{hint}</p>

          <div className="relative my-5 flex size-48 flex-col items-center justify-center rounded-xl border border-border bg-background p-4">
            <QrCode className="size-24 text-foreground/75" strokeWidth={1.35} />
            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
              等待云端授权二维码通道接入
            </p>
            {expired ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 rounded-xl bg-background/92 backdrop-blur-xs">
                <span className="text-xs font-semibold text-[#c2410c] dark:text-[#fb923c]">
                  本次授权检测已超时
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 bg-[#18181b] text-xs text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white"
                  onClick={() => setRefreshTick((v) => v + 1)}
                >
                  重新开始检测
                </Button>
              </div>
            ) : null}
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-muted/45 px-3 py-1 text-[11px] text-muted-foreground">
            <RefreshCw className={cn('size-3 text-[#ea580c]', !expired && 'animate-spin')} />
            <span>
              {expired ? '检测已暂停，点击下方重新开启' : '正在等待手机端确认（每 2 秒自动检测）'}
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
              <span>刷新授权状态</span>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={checking}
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
