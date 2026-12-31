import React, { useEffect, useState } from 'react'
import {
  CheckSquare,
  FileCheck2,
  FileSpreadsheet,
  MessageSquare,
  QrCode,
  RefreshCw,
  Users
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { appStoreActions } from '@/store/actions'
import { DingTalkIcon } from './DingTalkIcon'
import { requestRobotBroadcastTab } from './dingtalk-broadcast-store'
import { DingTalkQrBindPage } from './DingTalkQrBindPage'
import {
  disconnectDingTalkWorkspace,
  refreshDingTalkStatus,
  useDingTalkStore
} from './dingtalk-status-store'
import { DEFAULT_DINGTALK_CAPABILITIES } from './types'

const capabilityIcons = {
  im: MessageSquare,
  contact: Users,
  todo: CheckSquare,
  oa: FileCheck2,
  drive: FileSpreadsheet
}

function friendlyDingTalkName(value: string | null): string | undefined {
  const name = value?.trim()
  if (!name || !/\p{Script=Han}/u.test(name) || /\p{Script=Latin}|接口用量|水位|配额/u.test(name)) {
    return undefined
  }
  return name
}

export default function FengshenDingTalkPage(): React.JSX.Element {
  const store = useDingTalkStore()
  const [subView, setSubView] = useState<'overview' | 'qr'>('overview')
  const [notice, setNotice] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)

  useEffect(() => {
    void refreshDingTalkStatus()
  }, [])

  const isConnected = store.connection.status === 'connected'
  const accountName = friendlyDingTalkName(store.connection.accountName)
  const orgName = friendlyDingTalkName(store.connection.orgName)
  const bindingLabel = [accountName && `账号：${accountName}`, orgName && `企业：${orgName}`]
    .filter(Boolean)
    .join(' · ')
  const statusTitle = isConnected
    ? '已连接钉钉工作区'
    : store.connection.status === 'expired'
      ? '钉钉授权已过期'
      : '未绑定钉钉工作区'
  const statusNotice = notice || (store.error ? '暂时无法核验钉钉连接，请稍后重新检测。' : null)

  const quota = store.quota
  const [fallbackMonth] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  const monthLabel = quota?.month || fallbackMonth
  const quotaLimit = quota?.monthlyLimit ?? quota?.limit ?? 10000
  const quotaUsed = quota?.used ?? 0
  const quotaRemaining = quota?.remaining ?? Math.max(0, quotaLimit - quotaUsed)
  const quotaPct = quotaLimit > 0 ? Math.max(0, Math.min(100, (quotaUsed / quotaLimit) * 100)) : 0
  const paused = Boolean(quota?.employeeQuotaPaused ?? quota?.employeePollingPaused)
  const watermark = quota?.watermarkLevel
  const quotaProtected = paused || watermark === 'breaker_90' || watermark === 'exhausted_100'
  const quotaWarning = watermark === 'warn_70'

  const capabilities = DEFAULT_DINGTALK_CAPABILITIES.map((capability) => ({
    ...capability,
    ready: store.connection.capabilities.some(({ id, ready }) => id === capability.id && ready)
  }))
  const readyCount = capabilities.filter(({ ready }) => ready).length

  const handleDisconnect = async (): Promise<void> => {
    setDisconnecting(true)
    setNotice(null)
    try {
      await disconnectDingTalkWorkspace()
      setNotice('已解除当前钉钉工作区绑定。')
    } catch {
      setNotice('解除绑定失败，请稍后重试。')
    } finally {
      setDisconnecting(false)
    }
  }

  if (subView === 'qr') {
    return (
      <DingTalkQrBindPage
        onBack={() => setSubView('overview')}
        onConnected={() => {
          setNotice('钉钉工作区绑定成功。')
          setSubView('overview')
        }}
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[#FFFFFF] text-[#0D0D0D]">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5 sm:px-6">
        <section
          className={cn(
            'rounded-2xl border p-5',
            isConnected ? 'border-[#BBE5CE] bg-[#F3FBF6]' : 'border-[#F5C5A6] bg-[#FFF8F4]'
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-xl',
                  isConnected
                    ? 'bg-emerald-600/12 text-emerald-700'
                    : 'bg-[#EA580C]/10 text-[#EA580C]'
                )}
              >
                <DingTalkIcon className="size-5" strokeWidth={1.85} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h1 className="text-[16px] font-semibold text-[#0D0D0D]">{statusTitle}</h1>
                  {isConnected ? (
                    <span className="rounded-full bg-emerald-600/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                      已就绪
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs break-words text-[#666666]">
                  {isConnected && bindingLabel ? `${bindingLabel}。` : null}
                  个人席位独立授权，账号互不串号，随时可一键解绑。
                </p>
              </div>
            </div>

            {isConnected ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#ECECEC] bg-white px-3.5 text-xs font-medium transition-colors hover:bg-[#F5F5F5]"
                  onClick={() => setSubView('qr')}
                >
                  <QrCode className="size-3.5" />
                  重新扫码换绑
                </button>
                <button
                  type="button"
                  disabled={disconnecting}
                  className="inline-flex h-9 items-center rounded-full border border-[#F5C5A6] px-3.5 text-xs font-medium text-[#C2410C] transition-colors hover:bg-[#FFF8F4] disabled:opacity-50"
                  onClick={() => void handleDisconnect()}
                >
                  {disconnecting ? '解绑中…' : '解除绑定'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#EA580C] px-4 text-xs font-medium text-white transition-colors hover:bg-[#C2410C]"
                onClick={() => setSubView('qr')}
              >
                <QrCode className="size-3.5" />
                立即扫码授权
              </button>
            )}
          </div>

          {statusNotice ? (
            <p role="status" className="mt-3 text-xs text-[#555555]">
              {statusNotice}
            </p>
          ) : null}

          <div
            className={cn(
              'mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-[#666666]',
              isConnected ? 'border-[#BBE5CE]/70' : 'border-[#F5C5A6]/60'
            )}
          >
            <span>
              {isConnected
                ? '当前连接正常，所有协同能力可直接调用'
                : '授权后可在对话与机器人播报中查人、发群报、建待办'}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <span>最近核验：{store.connection.checkedAt}</span>
              <button
                type="button"
                disabled={store.checking}
                onClick={() => void refreshDingTalkStatus()}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[#555555] transition-colors hover:bg-black/[0.05] hover:text-[#0D0D0D] disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3', store.checking && 'animate-spin')} />
                {store.checking ? '检测中…' : '重新检测'}
              </button>
            </div>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECECEC] bg-[#FAFAFA] px-4 py-2.5 text-xs text-[#555555]">
          <span>群机器人播报配置请前往左侧「机器人播报」</span>
          <button
            type="button"
            onClick={() => {
              requestRobotBroadcastTab('channels')
              appStoreActions.openAutomationsPage()
            }}
            className="font-medium text-[#EA580C] hover:underline"
          >
            前往播报群管理 →
          </button>
        </div>

        <section className="rounded-2xl border border-[#ECECEC] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-[#0D0D0D]">钉钉官方月度免费额度</h2>
              <span className="rounded-full bg-[#F5F5F5] px-2.5 py-0.5 text-[11px] font-medium text-[#666666]">
                钉钉平台提供 · {monthLabel}
              </span>
            </div>
            <span
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
                quotaProtected
                  ? 'border-[#F5C5A6] bg-[#FFF8F4] text-[#C2410C]'
                  : quotaWarning
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-[#BBE5CE] bg-[#F3FBF6] text-emerald-700'
              )}
            >
              {quotaProtected
                ? '接近上限 · 优先保障管理层'
                : quotaWarning
                  ? '使用较快 · 正常'
                  : '额度充裕 · 正常'}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <span className="text-[#666666]">
              已用 <strong className="text-[#0D0D0D]">{quotaUsed.toLocaleString('zh-CN')}</strong> /{' '}
              {quotaLimit.toLocaleString('zh-CN')} 次
            </span>
            <span>剩余 {quotaRemaining.toLocaleString('zh-CN')} 次</span>
          </div>
          <div
            role="progressbar"
            aria-label="本月免费额度使用进度"
            aria-valuenow={Math.round(quotaPct)}
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#F3F4F6]"
          >
            <div
              className={cn(
                'h-full rounded-full',
                quotaProtected || quotaWarning ? 'bg-[#EA580C]' : 'bg-emerald-500'
              )}
              style={{ width: `${quotaPct}%`, minWidth: quotaUsed > 0 ? 4 : undefined }}
            />
          </div>
          <p className="mt-2.5 text-xs text-[#666666]">
            由钉钉平台按月免费提供，非观澜限额；接近上限时优先保障管理层查询
          </p>
        </section>

        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[#0D0D0D]">
              {isConnected ? '已解锁的协同能力' : '授权后解锁的协同能力'}
            </h2>
            <span className="text-xs text-[#666666]">{readyCount} / 5 项已点亮</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {capabilities.map(({ id, label, hint, ready }) => {
              const Icon = capabilityIcons[id]
              return (
                <div key={id} className="rounded-xl border border-[#ECECEC] bg-white px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Icon
                        aria-hidden
                        className={cn(
                          'size-4 shrink-0',
                          ready ? 'text-[#EA580C]' : 'text-[#8E8E8E]'
                        )}
                      />
                      <h3 className="text-[13px] font-semibold text-[#0D0D0D]">{label}</h3>
                    </div>
                    <span
                      role="img"
                      aria-label={ready ? '已点亮' : '未开启'}
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        ready ? 'bg-emerald-500' : 'bg-[#D4D4D8]'
                      )}
                    />
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-[#666666]">{hint}</p>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
