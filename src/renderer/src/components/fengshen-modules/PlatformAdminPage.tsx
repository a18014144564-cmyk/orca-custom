import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw } from 'lucide-react'
import { callFengshenRpc } from './fengshen-rpc-client'
import { readStoredManagedUserSummary, type ManagedUserSummary } from './types'
import { resolveUiPlatformAdminTier, type UiPlatformAdminTier } from './ManagedSidebarNav'

type QuotaUsage = {
  monthlyQuota: number | null
  usedToday: number
  usedMonth: number
  requestsMonth: number
  remainingMonth: number | null
  usagePercent: number | null
  warningLevel: 'normal' | 'warning' | 'exhausted'
}

type QuotaSummary = {
  quotaConfiguredTenantCount: number
  warningTenantCount: number
  exhaustedTenantCount: number
  totalUsedToday: number
  totalUsedMonth: number
  totalRequestsMonth: number
}

type Tenant = {
  quotaUsage?: QuotaUsage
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
  quotaSummary?: QuotaSummary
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
type QuotaEdit = { tenantId: string; label: string; monthlyQuota: number | null }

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

function formatQuotaAmount(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) return '未知'
  if (value < 10_000) return value.toLocaleString('zh-CN')
  if (value < 100_000_000) {
    return `${(value / 10_000).toFixed(value % 10_000 === 0 ? 0 : 1).replace(/\.0$/, '')} 万`
  }
  return `${(value / 100_000_000).toFixed(2).replace(/\.?0+$/, '')} 亿`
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
  const { tenants, browserPool, backup, aiGatewayHealth, quotaSummary } = overview
  const warningCount = quotaSummary?.warningTenantCount ?? 0
  const exhaustedCount = quotaSummary?.exhaustedTenantCount ?? 0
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
    },
    {
      title: '平台 AI 额度',
      value: `本月已用 ${formatQuotaAmount(quotaSummary?.totalUsedMonth ?? 0)}`,
      detail: `今日已用 ${formatQuotaAmount(quotaSummary?.totalUsedToday ?? 0)} · 已设上限 ${formatCount(quotaSummary?.quotaConfiguredTenantCount ?? 0)} 家`,
      extra: `临近预警 ${formatCount(warningCount)} 家 · 已用尽 ${formatCount(exhaustedCount)} 家`,
      extraClass: exhaustedCount > 0
        ? 'text-red-700 font-medium'
        : warningCount > 0 ? 'text-amber-700 font-medium' : 'text-[#666666]'
    }
  ]
  return (
    <section aria-label="运行总览" className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3">
      {cards.map(({ title, value, detail, extra, extraClass }) => (
        <div key={title} className={panelClass}>
          <h2 className="text-sm text-[#555555]">{title}</h2>
          <p className="mt-2 font-semibold">{value}</p>
          {detail && <p className="mt-1 text-xs text-[#666666]">{detail}</p>}
          {extra && <p className={`mt-1 text-xs ${extraClass ?? 'text-[#666666]'}`}>{extra}</p>}
        </div>
      ))}
    </section>
  )
}

function TenantQuotaCell({ label, usage }: { label: string; usage: QuotaUsage | undefined }): React.JSX.Element {
  const { monthlyQuota = null, usedMonth = 0, usagePercent, warningLevel = 'normal' } = usage ?? {}
  const percent = typeof usagePercent === 'number' && Number.isFinite(usagePercent)
    ? Math.min(100, Math.max(0, usagePercent))
    : 0
  const tone = {
    exhausted: { bar: 'bg-red-500', badge: 'bg-red-100 text-red-800', text: '已用尽' },
    warning: { bar: 'bg-amber-500', badge: 'bg-amber-100 text-amber-800', text: '临近上限' },
    normal: { bar: 'bg-[#D97757]', badge: 'text-[#666666]', text: `${percent}%` }
  }[warningLevel]
  return (
    <td className={`${cellClass} whitespace-nowrap`}>
      {monthlyQuota === null ? (
        <>
          <div>本月已用 {formatQuotaAmount(usedMonth)}</div>
          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-xs text-[#666666]">不限量</span>
        </>
      ) : (
        <>
          <div>{formatQuotaAmount(usedMonth)} / {formatQuotaAmount(monthlyQuota)}</div>
          <div
            role="progressbar"
            aria-label={`${label}本月额度占比`}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mx-auto my-1 h-1.5 w-20 overflow-hidden rounded-full bg-black/10"
          >
            <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${percent}%` }} />
          </div>
          <span className={`rounded-full px-2 py-0.5 text-xs ${tone.badge}`}>{tone.text}</span>
        </>
      )}
    </td>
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

function EditTenantQuotaDialog({ edit, onCancel, onSave }: {
  edit: QuotaEdit
  onCancel: () => void
  onSave: (monthlyQuota: number | null) => void
}): React.JSX.Element {
  const headingId = useId()
  const descriptionId = useId()
  const quotaId = useId()
  const errorId = useId()
  const firstRef = useRef<HTMLInputElement>(null)
  const lastRef = useRef<HTMLButtonElement>(null)
  const [unlimited, setUnlimited] = useState(edit.monthlyQuota === null)
  const [value, setValue] = useState(String(edit.monthlyQuota ?? ''))
  const [invalid, setInvalid] = useState(false)

  useEffect(() => { firstRef.current?.focus() }, [])

  return createPortal(
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4 [color-scheme:light]">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        className="w-full max-w-sm rounded-2xl bg-white p-5 text-[#0D0D0D] shadow-xl"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          } else if (event.key === 'Tab') {
            const [from, to] = event.shiftKey ? [firstRef, lastRef] : [lastRef, firstRef]
            if (document.activeElement === from.current) {
              event.preventDefault()
              to.current?.focus()
            }
          }
        }}
        onSubmit={(event) => {
          event.preventDefault()
          const amount = Number(value)
          const validAmount = /^\d+$/.test(value) && Number.isSafeInteger(amount) &&
            amount >= 10_000 && amount <= 1_000_000_000_000
          if (!unlimited && !validAmount) {
            setInvalid(true)
            return
          }
          onSave(unlimited ? null : amount)
        }}
      >
        <h2 id={headingId} className="font-semibold">调整月额度</h2>
        <p id={descriptionId} className="mt-2 break-words text-sm text-[#555555]">客户：{edit.label}</p>
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input ref={firstRef} type="checkbox" checked={unlimited} onChange={(event) => {
            setUnlimited(event.target.checked)
            setInvalid(false)
          }} />
          不限量
        </label>
        <label htmlFor={quotaId} className="mt-3 block text-sm">月额度</label>
        <input
          id={quotaId}
          type="text"
          inputMode="numeric"
          value={value}
          disabled={unlimited}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => { setValue(event.target.value); setInvalid(false) }}
          className="mt-1 w-full rounded-lg border border-black/10 px-3 py-1.5 text-sm disabled:bg-black/[0.04]"
        />
        {invalid && (
          <p id={errorId} role="alert" className="mt-2 text-sm text-red-700">
            请输入 10000 至 1000000000000 之间的整数，或勾选不限量。
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={buttonClass}>取消</button>
          <button ref={lastRef} type="submit" className={buttonClass}>保存月额度</button>
        </div>
      </form>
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
  const [quotaEdit, setQuotaEdit] = useState<QuotaEdit | null>(null)
  const quotaTriggerRef = useRef<HTMLButtonElement>(null)
  const refreshRef = useRef<HTMLButtonElement>(null)
  const inFlight = useRef(false)
  const isSuperadmin =
    overview?.actorTier === 'superadmin' && resolveUiPlatformAdminTier(user) !== 'ops_readonly'

  useEffect(() => {
    const trigger = quotaTriggerRef.current
    if (quotaEdit === null && !busy && trigger) {
      const target = trigger.isConnected ? trigger : refreshRef.current
      target?.focus()
      quotaTriggerRef.current = null
    }
  }, [quotaEdit, busy])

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

  function saveTenantQuota(monthlyQuota: number | null): void {
    if (!isSuperadmin || !quotaEdit || inFlight.current) return
    const { tenantId } = quotaEdit
    setQuotaEdit(null)
    void runOperation({
      perform: async () => {
        await callFengshenRpc(`${rpcPrefix}setTenantQuota`, { tenantId, monthlyQuota })
        return { text: '月额度已更新。' }
      },
      failure: '未能保存月额度，请稍后重试。',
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
    <div inert={statusChange !== null || quotaEdit !== null} className="min-h-0 flex-1 overflow-y-auto bg-[#F9F9F9] p-3 sm:p-5">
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
            ref={refreshRef}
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
                      {['服务状态', '绑定城市', '采集状态', '调度方式', '本月额度', '操作'].map((heading) => (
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
                          <TenantQuotaCell label={label} usage={tenant.quotaUsage} />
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
                                    disabled={busy}
                                    onClick={(event) => {
                                      quotaTriggerRef.current = event.currentTarget
                                      setQuotaEdit({ tenantId: tenant.tenantId, label, monthlyQuota: tenant.quotaUsage?.monthlyQuota ?? null })
                                    }}
                                    className={buttonClass}
                                  >
                                    调整月额度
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
                      <tr><td colSpan={7} className={cellClass}>暂无客户</td></tr>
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
      {isSuperadmin && quotaEdit && (
        <EditTenantQuotaDialog edit={quotaEdit} onCancel={() => setQuotaEdit(null)} onSave={saveTenantQuota} />
      )}
    </div>
  )
}
