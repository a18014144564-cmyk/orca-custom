import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw } from 'lucide-react'
import { callFengshenRpc } from './fengshen-rpc-client'
import { readStoredManagedUserSummary, type ManagedUserSummary } from './types'
import { resolveUiPlatformAdminTier, type UiPlatformAdminTier } from './ManagedSidebarNav'

type Tenant = {
  tenantId: string
  slug: string
  name: string
  enabled: boolean
  boundCityCount: number
  inGuanlanScheduler: boolean
  collectionStatus: { overallStatus: string; lastSuccessAt: string | null }
}

type Scheduler = {
  tenantIds: string[]
  browserPoolEnabled: boolean
  browserPoolMaxActive: number
  allowBrowserRefresh: boolean
}

type Overview = {
  actorTier: UiPlatformAdminTier
  tenants: Tenant[]
  scheduler: Scheduler
  browserPool: { enabled: boolean; maxActive: number; activeCount: number }
  backup: {
    status: 'healthy' | 'degraded' | 'empty'
    createdAt: string | null
    databasesOkCount: number
    databasesFailedCount: number
  }
  aiGatewayHealth?: { hasFallback: boolean; activeGateway: 'primary' | 'fallback' }
}

type Notice = { text: string; error?: boolean }
type Operation = {
  perform: () => Promise<Notice>
  failure: string
  refresh?: boolean
}
type StatusChange = { tenant: Tenant; label: string }

const rpcPrefix = 'fengshen.platformAdmin.'
const buttonClass =
  'rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-50'
const cellClass = 'px-3 py-2.5'
const firstCellClass = `${cellClass} sticky left-0 z-10 bg-white`
const panelClass = 'min-w-0 rounded-xl border border-black/10 bg-white p-4'
const refreshFailure = '未能读取运维状态，请稍后刷新。'
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

function formatTime(value: string | null): string {
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(timestamp) ? timeFormat.format(timestamp) : '暂无记录'
}

function formatCount(value: number): string {
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : '未知'
}

function customerLabel(tenant: Tenant, index: number): string {
  const name = typeof tenant.name === 'string' ? tenant.name.trim() : ''
  const safeName =
    /\p{Script=Han}/u.test(name) &&
    /^[\p{Script=Han}0-9\u3000 ·、()（）《》【】－—]+$/u.test(name) &&
    !/密码|密钥/.test(name) &&
    !(tenant.tenantId && name.includes(tenant.tenantId)) &&
    !(tenant.slug && name.includes(tenant.slug))
  return safeName ? name : `客户 ${index + 1}`
}

function isOwnTenant(user: ManagedUserSummary, tenant: Tenant): boolean {
  const { tenant_id, tenant_slug, tenantName } = user as ManagedUserSummary & {
    tenant_id?: string
    tenant_slug?: string
  }
  const currentName = tenantName?.trim()
  return Boolean(
    (tenant_id && tenant_id === tenant.tenantId) ||
    (tenant_slug && tenant_slug === tenant.slug) ||
    (currentName && typeof tenant.name === 'string' && currentName === tenant.name.trim())
  )
}

function collectionLabel(status: string): string {
  switch (status) {
    case 'healthy':
      return '运行正常'
    case 'warning':
      return '需关注'
    case 'locked':
      return '已锁定'
    default:
      return '待同步'
  }
}

function SummaryCards({ overview }: { overview: Overview }): React.JSX.Element {
  const { tenants, browserPool, backup, aiGatewayHealth } = overview
  const cards = [
    {
      title: '客户规模',
      value: `${tenants.filter((tenant) => tenant.enabled).length} / ${tenants.length} 家启用`
    },
    {
      title: '共享浏览器池',
      value: browserPool.enabled ? '已开启' : '未开启',
      detail: `${formatCount(browserPool.activeCount)} / ${formatCount(browserPool.maxActive)} 槽位活跃`
    },
    {
      title: '每日全量备份',
      value: { healthy: '备份正常', degraded: '存在异常', empty: '暂无备份' }[backup.status],
      detail: `最新备份：${formatTime(backup.createdAt)}`,
      extra: `成功 ${formatCount(backup.databasesOkCount)} 项 · 异常 ${formatCount(backup.databasesFailedCount)} 项`
    },
    {
      title: '参谋对话通道',
      value: !aiGatewayHealth
        ? '暂无状态'
        : aiGatewayHealth.activeGateway === 'fallback'
          ? '已切备用通道'
          : '主通道运行中',
      detail: aiGatewayHealth
        ? aiGatewayHealth.hasFallback
          ? '已配备用线路'
          : '单通道运行'
        : '暂不清楚是否有备用线路'
    }
  ]
  return (
    <section aria-label="运行总览" className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3">
      {cards.map(({ title, value, detail, extra }) => (
        <div key={title} className={panelClass}>
          <h2 className="text-sm text-[#555555]">{title}</h2>
          <p className="mt-2 font-semibold">{value}</p>
          {detail && <p className="mt-1 text-xs text-[#666666]">{detail}</p>}
          {extra && <p className="mt-1 text-xs text-[#666666]">{extra}</p>}
        </div>
      ))}
    </section>
  )
}

function ConfirmTenantStatus({
  change,
  onCancel,
  onConfirm
}: {
  change: StatusChange
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const headingId = useId()
  const descriptionId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const action = change.tenant.enabled ? '停用' : '启用'

  useEffect(() => {
    const previousFocus = document.activeElement
    cancelRef.current?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus()
      }
    }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4 [color-scheme:light]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          } else if (event.key === 'Tab') {
            event.preventDefault()
            const next = document.activeElement === cancelRef.current ? confirmRef : cancelRef
            next.current?.focus()
          }
        }}
        className="w-full max-w-sm rounded-2xl bg-white p-5 text-[#0D0D0D] shadow-xl"
      >
        <h2 id={headingId} className="font-semibold">确认{action}客户</h2>
        <p id={descriptionId} className="mt-2 break-words text-sm text-[#555555]">
          确定要{action}「{change.label}」的服务吗？
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={onCancel} className={buttonClass}>
            取消
          </button>
          <button ref={confirmRef} type="button" onClick={onConfirm} className={buttonClass}>
            确认{action}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

function SchedulerSettings({
  tenants,
  draft,
  busy,
  onChange,
  onSave
}: {
  tenants: Tenant[]
  draft: Scheduler
  busy: boolean
  onChange: (draft: Scheduler) => void
  onSave: () => void
}): React.JSX.Element {
  return (
    <section className={panelClass}>
      <h2 className="font-semibold">调度与浏览器池配置</h2>
      <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3 text-sm">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-[#555555]">纳入观澜独立调度的客户</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {tenants.map((tenant, index) => (
              <label key={tenant.tenantId} className="flex min-w-0 items-center gap-2 break-all">
                <input
                  type="checkbox"
                  checked={draft.tenantIds.includes(tenant.tenantId)}
                  onChange={(event) =>
                    onChange({
                      ...draft,
                      tenantIds: event.target.checked
                        ? [...draft.tenantIds, tenant.tenantId]
                        : draft.tenantIds.filter((id) => id !== tenant.tenantId)
                    })
                  }
                />
                <span>{customerLabel(tenant, index)}</span>
              </label>
            ))}
            {tenants.length === 0 && <span>暂无客户</span>}
          </div>
        </fieldset>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={draft.browserPoolEnabled}
            onChange={(event) => onChange({ ...draft, browserPoolEnabled: event.target.checked })}
          />
          开启共享浏览器槽位池
        </label>
        <label className="flex items-center gap-2">
          最大同时活跃槽位
          <select
            className="rounded-md border border-black/10 bg-white px-2 py-1"
            value={draft.browserPoolMaxActive}
            onChange={(event) => onChange({ ...draft, browserPoolMaxActive: Number(event.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6].map((count) => (
              <option key={count} value={count}>{count}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={draft.allowBrowserRefresh}
            onChange={(event) => onChange({ ...draft, allowBrowserRefresh: event.target.checked })}
          />
          允许异常自动重启托管浏览器
        </label>
        <button type="button" onClick={onSave} className={buttonClass}>
          保存调度配置
        </button>
      </fieldset>
    </section>
  )
}

export default function PlatformAdminPage(): React.JSX.Element {
  const [user] = useState(readStoredManagedUserSummary)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [draft, setDraft] = useState<Scheduler | null>(null)
  const [notice, setNotice] = useState<Notice>({ text: '正在读取运维状态…' })
  const [busy, setBusy] = useState(true)
  const [statusChange, setStatusChange] = useState<StatusChange | null>(null)
  const inFlight = useRef(false)
  const isSuperadmin =
    overview?.actorTier === 'superadmin' && resolveUiPlatformAdminTier(user) !== 'ops_readonly'

  const loadOverview = useCallback(async () => {
    try {
      const next = await callFengshenRpc<Overview>(`${rpcPrefix}overview`, {})
      setOverview(next)
      setDraft({
        ...next.scheduler,
        browserPoolMaxActive: Math.min(6, Math.max(1, next.scheduler.browserPoolMaxActive))
      })
      return true
    } catch {
      setOverview(null)
      setDraft(null)
      return false
    }
  }, [])

  const refreshOverview = useCallback(async () => {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setNotice({ text: '正在读取运维状态…' })
    const refreshed = await loadOverview()
    setNotice(refreshed ? { text: '状态已更新。' } : { text: refreshFailure, error: true })
    inFlight.current = false
    setBusy(false)
  }, [loadOverview])

  useEffect(() => {
    void refreshOverview()
  }, [refreshOverview])

  async function runOperation({ perform, failure, refresh }: Operation): Promise<void> {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setNotice({ text: '正在处理，请稍候…' })
    try {
      const result = await perform()
      const refreshed = !refresh || (await loadOverview())
      setNotice(refreshed ? result : { text: `${result.text}${refreshFailure}`, error: true })
    } catch {
      setNotice({ text: failure, error: true })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function triggerCollection(tenantId: string): void {
    void runOperation({
      perform: async () => {
        const result = await callFengshenRpc<{ queued?: boolean }>(`${rpcPrefix}triggerCollection`, {
          tenantId
        })
        return { text: result.queued ? '补采已排队。' : '补采请求已提交。' }
      },
      failure: '未能提交补采，请稍后重试。'
    })
  }

  function syncTenantSeats(tenantId: string): void {
    void runOperation({
      perform: async () => {
        const { syncedCount, failedCount } = await callFengshenRpc<{
          syncedCount: number
          failedCount: number
        }>(`${rpcPrefix}syncTenantSeats`, { tenantId })
        return {
          text: `权限视图同步结束：成功 ${formatCount(syncedCount)} 项，失败 ${formatCount(failedCount)} 项。`,
          error: failedCount > 0
        }
      },
      failure: '未能同步权限视图，请稍后重试。'
    })
  }

  function confirmTenantStatus(): void {
    if (!isSuperadmin || !statusChange || (statusChange.tenant.enabled && isOwnTenant(user, statusChange.tenant))) {
      return
    }
    const { tenantId, enabled } = statusChange.tenant
    setStatusChange(null)
    void runOperation({
      perform: async () => {
        await callFengshenRpc(`${rpcPrefix}setTenantStatus`, { tenantId, enabled: !enabled })
        return { text: enabled ? '客户已停用。' : '客户已启用。' }
      },
      failure: enabled ? '未能停用客户，请稍后重试。' : '未能启用客户，请稍后重试。',
      refresh: true
    })
  }

  function saveScheduler(): void {
    if (!isSuperadmin || !draft) {
      return
    }
    void runOperation({
      perform: async () => {
        await callFengshenRpc(`${rpcPrefix}updateSchedulerConfig`, {
          config: {
            ORCA_SCHEDULER_TENANT_IDS: draft.tenantIds,
            ORCA_BROWSER_POOL_ENABLED: draft.browserPoolEnabled,
            ORCA_BROWSER_POOL_MAX_ACTIVE: draft.browserPoolMaxActive,
            ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH: draft.allowBrowserRefresh
          }
        })
        return { text: '调度配置已保存。' }
      },
      failure: '未能保存调度配置，请稍后重试。',
      refresh: true
    })
  }

  return (
    <div inert={statusChange !== null} className="min-h-0 flex-1 overflow-y-auto bg-[#F9F9F9] p-3 sm:p-5">
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">平台运维</h1>
            {overview && (
              <span className="rounded-full bg-black/[0.06] px-2 py-1 text-xs">
                {isSuperadmin ? '最高总管' : '运维协管·只读'}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshOverview()}
            className={`${buttonClass} inline-flex items-center gap-2`}
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            刷新状态
          </button>
        </header>
        <p
          role={notice.error ? 'alert' : 'status'}
          className={`rounded-lg px-3 py-2 text-sm ${notice.error ? 'bg-amber-50 text-amber-900' : 'bg-black/[0.04] text-[#555555]'}`}
        >
          {notice.text}
        </p>
        {overview && (
          <>
            <SummaryCards overview={overview} />
            <section className="rounded-xl border border-black/10 bg-white">
              <h2 className="px-4 py-3 font-semibold">客户运维列表</h2>
              <div className="overflow-x-auto">
                <table aria-label="客户运维列表" className="w-full min-w-[40rem] text-center text-sm">
                  <thead className="border-y border-black/10 text-[#555555]">
                    <tr>
                      <th scope="col" className={firstCellClass}>客户名称</th>
                      {['服务状态', '绑定城市', '采集状态', '调度方式', '操作'].map((heading) => (
                        <th key={heading} scope="col" className={`${cellClass} whitespace-nowrap`}>{heading}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {overview.tenants.map((tenant, index) => {
                      const label = customerLabel(tenant, index)
                      const ownEnabledTenant = tenant.enabled && isOwnTenant(user, tenant)
                      return (
                        <tr key={tenant.tenantId} className="border-b border-black/5 last:border-0">
                          <th
                            scope="row"
                            className={`${firstCellClass} min-w-24 max-w-40 break-all font-medium`}
                          >
                            {label}
                          </th>
                          <td className={`${cellClass} whitespace-nowrap`}>
                            {tenant.enabled ? '启用中' : '已停用'}
                          </td>
                          <td className={`${cellClass} whitespace-nowrap`}>
                            {formatCount(tenant.boundCityCount)} 个
                          </td>
                          <td className={cellClass}>
                            {collectionLabel(tenant.collectionStatus.overallStatus)}
                            <div className="text-xs text-[#666666]">
                              最近成功：{formatTime(tenant.collectionStatus.lastSuccessAt)}
                            </div>
                          </td>
                          <td className={cellClass}>{tenant.inGuanlanScheduler ? '观澜独立调度' : '老系统调度'}</td>
                          <td className={cellClass}>
                            <div className="flex flex-wrap justify-center gap-1.5 whitespace-nowrap">
                              <button type="button" disabled={busy} onClick={() => triggerCollection(tenant.tenantId)} className={buttonClass}>
                                立即补采
                              </button>
                              {isSuperadmin && (
                                <>
                                  <button type="button" disabled={busy} onClick={() => syncTenantSeats(tenant.tenantId)} className={buttonClass}>
                                    同步权限视图
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy || ownEnabledTenant}
                                    onClick={() => setStatusChange({ tenant, label })}
                                    className={buttonClass}
                                  >
                                    {tenant.enabled ? '停用客户' : '启用客户'}
                                  </button>
                                </>
                              )}
                            </div>
                            {isSuperadmin && ownEnabledTenant && (
                              <p className="mt-1 text-xs text-[#666666]">当前登录企业不可停用</p>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                    {overview.tenants.length === 0 && (
                      <tr><td colSpan={6} className={cellClass}>暂无客户</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
            {isSuperadmin && draft && (
              <SchedulerSettings tenants={overview.tenants} draft={draft} busy={busy} onChange={setDraft} onSave={saveScheduler} />
            )}
          </>
        )}
      </div>
      {statusChange && (
        <ConfirmTenantStatus change={statusChange} onCancel={() => setStatusChange(null)} onConfirm={confirmTenantStatus} />
      )}
    </div>
  )
}
