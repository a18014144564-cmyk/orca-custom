import React, { useEffect, useMemo, useState } from 'react'
import { QrCode, RefreshCw, Unplug } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { DingTalkQrBindPage } from './DingTalkQrBindPage'
import {
  disconnectDingTalkWorkspace,
  refreshDingTalkStatus,
  useDingTalkStore
} from './dingtalk-status-store'
import { GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { readStoredManagedUserSummary } from './types'

/**
 * D1: DingTalk workspace connection overview page for VITE_ORCA_MANAGED=1.
 * Shows live connection status, 5 capability lights, and migrated monthly quota bar.
 */
export default function FengshenDingTalkPage(): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const branding = useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
  const store = useDingTalkStore()
  const [subView, setSubView] = useState<'overview' | 'qr'>('overview')
  const [notice, setNotice] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)

  useEffect(() => {
    void refreshDingTalkStatus()
  }, [])

  const isConnected = store.connection.status === 'connected'
  const quota = store.quota
  const quotaLimit = quota?.monthlyLimit ?? quota?.limit ?? 10000
  const quotaUsed = quota?.used ?? 0
  const quotaRemaining = quota?.remaining ?? Math.max(0, quotaLimit - quotaUsed)
  const quotaPct = quotaLimit > 0 ? Math.min(100, Math.round((quotaUsed / quotaLimit) * 100)) : 0
  const paused = Boolean(quota?.employeeQuotaPaused ?? quota?.employeePollingPaused)
  const readyCount = store.connection.capabilities.filter((c) => c.ready).length

  const handleDisconnect = async (): Promise<void> => {
    setDisconnecting(true)
    setNotice(null)
    try {
      await disconnectDingTalkWorkspace()
      setNotice('已断开当前钉钉工作区连接。')
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '断开连接失败，请稍后重试。')
    } finally {
      setDisconnecting(false)
    }
  }

  if (subView === 'qr') {
    return (
      <DingTalkQrBindPage
        onBack={() => setSubView('overview')}
        onConnected={() => {
          setNotice('钉钉工作区绑定成功，协同能力已全部点亮。')
          setSubView('overview')
        }}
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-start gap-3">
            <GuanlanSealLogo size={36} className="mt-0.5 rounded-lg shadow-2xs" />
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">钉钉协同</h1>
                <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
                  {branding.documentTitle}
                </span>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                管理钉钉工作区连接状态，授权后可在参谋对话与定时任务中查通讯录、发群报、管待办。
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            disabled={store.checking}
            onClick={() => void refreshDingTalkStatus()}
          >
            <RefreshCw className={cn('size-3.5', store.checking && 'animate-spin')} />
            <span>{store.checking ? '检测中…' : '立即检测连接状态'}</span>
          </Button>
        </header>

        {notice || store.error ? (
          <div className="rounded-lg border border-border bg-muted/45 px-3.5 py-2 text-xs text-foreground">
            {notice || store.error}
          </div>
        ) : null}

        {/* 连接状态主卡 */}
        <section
          className={cn(
            'rounded-xl border p-5',
            isConnected
              ? 'border-emerald-500/35 bg-emerald-500/[0.04]'
              : 'border-[#ea580c]/35 bg-[#ea580c]/[0.05]'
          )}
        >
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-3 border-b pb-3.5',
              isConnected ? 'border-emerald-500/20' : 'border-[#ea580c]/20'
            )}
          >
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden
                className={cn(
                  'size-2.5 shrink-0 rounded-full',
                  isConnected
                    ? 'bg-emerald-600 shadow-[0_0_0_4px_rgba(22,163,74,0.16)]'
                    : 'animate-pulse bg-[#ea580c] shadow-[0_0_0_4px_rgba(234,88,12,0.18)]'
                )}
              />
              <h2
                className={cn(
                  'text-sm font-bold',
                  isConnected
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : 'text-[#9a3412] dark:text-[#fb923c]'
                )}
              >
                当前连接状态：
                {isConnected
                  ? '已连接（运行正常）'
                  : store.connection.status === 'expired'
                    ? '授权凭证已过期'
                    : '未绑定钉钉工作区'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isConnected ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    onClick={() => setSubView('qr')}
                  >
                    <QrCode className="size-3.5" />
                    <span>重新扫码换绑</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disconnecting}
                    className="h-7 gap-1 border-[#ea580c]/30 text-xs text-[#c2410c] hover:bg-[#ea580c]/10 dark:text-[#fb923c]"
                    onClick={() => void handleDisconnect()}
                  >
                    <Unplug className="size-3.5" />
                    <span>{disconnecting ? '断开中…' : '断开连接'}</span>
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 bg-[#ea580c] text-xs font-semibold text-white hover:bg-[#c2410c]"
                  onClick={() => setSubView('qr')}
                >
                  <QrCode className="size-3.5" />
                  <span>立即扫码授权</span>
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3.5 text-xs">
            <span>
              {isConnected ? (
                <>
                  绑定钉钉账号：
                  <strong className="text-foreground">
                    {store.connection.accountName || '已绑定账号'}
                    {store.connection.orgName ? `（${store.connection.orgName}）` : ''}
                  </strong>
                </>
              ) : (
                <span className="text-foreground/85">
                  {store.connection.message || '尚未绑定企业钉钉账号，扫码授权后即可启用群报推送与待办协同。'}
                </span>
              )}
            </span>
            <span className="text-muted-foreground">
              最近状态核验：{store.connection.checkedAt}
            </span>
          </div>
        </section>

        {/* 5 大协同能力就绪灯 */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-foreground">已就绪协同能力</h2>
            <span className="text-[11px] text-muted-foreground">
              {readyCount}/{store.connection.capabilities.length} 项已点亮
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {store.connection.capabilities.map((cap) => (
              <div
                key={cap.id}
                className={cn(
                  'rounded-xl border px-3.5 py-3 transition-opacity',
                  cap.ready
                    ? 'border-border bg-card'
                    : 'border-border/70 bg-muted/35 opacity-60'
                )}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span
                    aria-hidden
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      cap.ready ? 'bg-emerald-600' : 'bg-muted-foreground/45'
                    )}
                  />
                  <span>{cap.label}</span>
                </div>
                <p className="mt-1 pl-4 text-[11px] text-muted-foreground">{cap.hint}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 月度钉钉协同接口用量（由原定时任务页迁入） */}
        <section className="rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-foreground">
              本月钉钉协同接口用量（{quota?.month || '当月'}）
            </h2>
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                paused
                  ? 'bg-[#ea580c]/14 text-[#c2410c] dark:text-[#fb923c]'
                  : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
              )}
            >
              {paused ? '配额保护中（优先保障管理层查询）' : '配额充裕 · 正常'}
            </span>
          </div>

          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#18181b] to-[#ea580c] transition-all"
              style={{ width: `${quotaPct}%` }}
            />
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              已用 <strong>{quotaUsed.toLocaleString('zh-CN')}</strong> /{' '}
              {quotaLimit.toLocaleString('zh-CN')} 次（剩余{' '}
              <strong>{quotaRemaining.toLocaleString('zh-CN')}</strong> 次）
            </span>
            <span className="text-[11px] text-muted-foreground">
              达 90% 水位时将自动暂停普通成员定时同步，优先保障管理层实时查询。
            </span>
          </div>
        </section>
      </div>
    </div>
  )
}
