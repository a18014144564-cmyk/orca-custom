import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw } from 'lucide-react'
import { callFengshenRpc } from './fengshen-rpc-client'
import PlatformAdminBossesDialog from './PlatformAdminBossesDialog'
import { readStoredManagedUserSummary, type ManagedUserSummary } from './types'
import { resolveUiPlatformAdminTier, type UiPlatformAdminTier } from './ManagedSidebarNav'
import type {
  PlatformAdminOnboardResult as OnboardResult,
  PlatformAdminOverview,
  PlatformAdminQuotaUsage as QuotaUsage,
  PlatformAdminScheduler as Scheduler,
  PlatformAdminTenant as Tenant,
  PlatformAdminTransport,
  StandalonePlatformRole
} from './standalonePlatformAdminClient'

type Overview = Omit<PlatformAdminOverview, 'actorTier'> & { actorTier: UiPlatformAdminTier }
type PageTransport = Omit<PlatformAdminTransport, 'fetchOverview'> & {
  fetchOverview(): Promise<Overview>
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
const rpcTransport: PageTransport = {
  fetchOverview: () => callFengshenRpc(`${rpcPrefix}overview`, {}),
  triggerCollection: (input) => callFengshenRpc(`${rpcPrefix}triggerCollection`, input),
  syncTenantSeats: (input) => callFengshenRpc(`${rpcPrefix}syncTenantSeats`, input),
  setTenantStatus: (input) => callFengshenRpc(`${rpcPrefix}setTenantStatus`, input),
  setTenantQuota: (input) => callFengshenRpc(`${rpcPrefix}setTenantQuota`, input),
  updateSchedulerConfig: (input) => callFengshenRpc(`${rpcPrefix}updateSchedulerConfig`, input),
  onboardTenant: (input) => callFengshenRpc(`${rpcPrefix}onboardTenant`, input),
  listTenantBosses: (input) => callFengshenRpc(`${rpcPrefix}listTenantBosses`, input),
  createTenantBoss: (input) => callFengshenRpc(`${rpcPrefix}createTenantBoss`, input)
}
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
      title: '平台参谋额度',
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


const reservedCodePattern =
  /^(?:root|ubuntu|postgres|fengshen|fs-staging|www-data|nobody|admin|superadmin|system|orca|opencode|agent_poc|platform|default|public|template0|template1|information_schema|guanlan|api|www)$/

const unsafeCompanyText = /[\p{Cc}\p{Cf}'"`‘’“”＇＂「」『』/\\]|密码|密钥|口令|fs_db_|tenant_id|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?:^|[^a-z0-9])(?:token|slug|uuid|pg|sql|hmac|orca|opencode|gpt|claude|deepseek|gemini|qwen|glm|kimi|llama|mistral|grok)(?=$|[^a-z0-9])/iu
const onboardFields = [
  { key: 'companyName', label: '客户名称', hint: '必填，2～60 个字符' },
  { key: 'bossUsername', label: '老板登录账号', hint: '支持 11 位手机号（如 13142841002）或字母数字开头的 3～40 位登录账号' },
  { key: 'bossName', label: '老板姓名（选填）', hint: '1 至 30 个常规字符，用于首次登录后个性化称呼，留空可稍后填写' },
  { key: 'monthlyQuota', label: '初始月度额度', hint: '限量时填写 10000 至 1000000000000 之间的整数' },
  { key: 'agencyId', label: '代理商编号（选填）', hint: '风神企业 ID，填了后老板首次扫码即可直接解锁采集' }
] as const
const quotaPresets = [
  { label: '100万', value: '1000000' },
  { label: '500万', value: '5000000' },
  { label: '1000万', value: '10000000' }
] as const
const onboardPrimaryClass =
  'rounded-lg border border-[#A6472C] bg-[#A6472C] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#903B23] disabled:cursor-not-allowed disabled:opacity-50'

function OnboardTenantDialog({ onClose, onOpened, transport, standaloneMode }: {
  onClose: () => void
  onOpened: () => void
  transport: PageTransport
  standaloneMode: boolean
}): React.JSX.Element {
  const dialogId = useId()
  const dialogRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstRef = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  const inFlight = useRef(false)
  const [fields, setFields] = useState({ companyName: '', slug: '', bossUsername: '', bossName: '', monthlyQuota: '', agencyId: '' })
  const [unlimited, setUnlimited] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<OnboardResult | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  const hasBossName = Boolean(result?.bossName?.trim())
  const quotaAmount = Number(fields.monthlyQuota)
  const quotaHint = !unlimited && /^[0-9]+$/.test(fields.monthlyQuota) &&
    Number.isSafeInteger(quotaAmount) && quotaAmount > 0
    ? `当前约 ${formatQuotaAmount(quotaAmount)}`
    : ''
  const loginUrl = typeof window !== 'undefined' && window.location?.origin
    ? `${window.location.origin}/orca/`
    : '/orca/'

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useLayoutEffect(() => {
    const target = result ? headingRef.current : submitting ? dialogRef.current : firstRef.current
    target?.focus()
  }, [result, submitting])

  function close(): void {
    if (inFlight.current) return
    setResult(null)
    onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (inFlight.current || result) return
    const companyName = fields.companyName.trim()
    const bossName = fields.bossName.trim()
    const slug = fields.slug.trim().toLowerCase()
    const { bossUsername, agencyId } = fields
    const amount = Number(fields.monthlyQuota)
    const nameLength = Array.from(companyName).length
    if (nameLength < 2 || nameLength > 60 || unsafeCompanyText.test(fields.companyName)) {
      setError('请填写 2 至 60 个字符的客户名称，不要使用引号、特殊控制字符或敏感词。')
    } else if (slug !== '' && (!/^[a-z][a-z0-9_]{2,28}$/.test(slug) || reservedCodePattern.test(slug) || /_u[0-9]|^(?:pg_|fs_db_)/.test(slug))) {
      setError('专属短码不合要求或已被系统保留，请换一个。')
    } else if (!/^(?:1[3-9][0-9]{9}|[a-zA-Z0-9][a-zA-Z0-9_.-]{2,39})$/.test(bossUsername) || bossUsername.includes('..')) {
      setError('老板登录账号格式不正确，请按提示填写。')
    } else if (bossName && (Array.from(bossName).length > 30 || unsafeCompanyText.test(fields.bossName) || /[$;]|\bcodex\b/i.test(bossName))) {
      setError('请填写 1 至 30 个常规字符的老板姓名，不要使用引号、特殊控制字符或敏感词。')
    } else if (!unlimited && (!/^[0-9]+$/.test(fields.monthlyQuota) ||
      !Number.isSafeInteger(amount) || amount < 10_000 || amount > 1_000_000_000_000)) {
      setError('初始月度额度须为 10000 至 1000000000000 之间的整数，或勾选不限量。')
    } else if (agencyId && !/^[0-9]{1,32}$/.test(agencyId)) {
      setError('代理商编号只能填写 1 至 32 位数字。')
    } else {
      inFlight.current = true
      setSubmitting(true)
      setError('')
      try {
        const opened = await transport.onboardTenant({
          companyName, slug, bossUsername, bossName, monthlyQuota: unlimited ? null : amount, agencyId: agencyId || null
        })
        if (mounted.current) {
          setResult(opened)
          onOpened()
        }
      } catch (cause) {
        const message = cause instanceof Error ? cause.message.trim() : ''
        const safe = message.length <= 80 && /\p{Script=Han}/u.test(message) &&
          /^[\p{Script=Han}0-9 ，。！？、：；（）「」《》～…]+$/u.test(message)
        if (mounted.current) setError(safe ? message : '未能开通客户空间，请检查输入后重试。')
      } finally {
        inFlight.current = false
        if (mounted.current) setSubmitting(false)
      }
    }
  }

  async function copyDelivery(): Promise<void> {
    if (!result) return
    let message = '已复制交付信息'
    try {
      await navigator.clipboard.writeText([
        `客户名称：${result.companyName}`,
        ...(result.slug ? [`专属短码：${result.slug}`] : []),
        `登录网址：${loginUrl}`, `老板账号：${result.bossUsername}`,
        ...(hasBossName ? [`老板姓名：${result.bossName}`] : []),
        `一次性初始密码：${result.tempPassword}`,
        '首次登录后建议及时修改密码，并按提示完成远程扫码登录解锁自动采集。'
      ].join('\n'))
    } catch {
      message = '请手动选中上方内容复制'
    }
    if (mounted.current) setCopyNotice(message)
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4 [color-scheme:light]">
      <form
        ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={dialogId} tabIndex={-1} noValidate
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 text-[#0D0D0D] shadow-xl"
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
          } else if (event.key === 'Tab') {
            const controls = dialogRef.current?.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])')
            const first = controls?.[0]
            const last = controls?.[controls.length - 1]
            const active = document.activeElement
            if (!first || active === headingRef.current || active === dialogRef.current ||
              active === (event.shiftKey ? first : last)) {
              event.preventDefault()
              const target = event.shiftKey ? last : first
              target?.focus()
            }
          }
        }}
      >
        <h2 ref={headingRef} id={dialogId} tabIndex={-1} className="font-semibold">
          {result ? '客户空间已开通' : '新增客户'}
        </h2>
        {result ? (
          <>
            <p className="mt-3 rounded-lg bg-amber-100 p-3 text-sm font-medium text-amber-950">
              初始密码仅显示这一次，关闭后无法再次查看，请立即复制并妥善发给客户老板。
            </p>
            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 break-all text-sm">
              <dt>客户名称</dt><dd>{result.companyName}</dd>
              {result.slug && <><dt>专属短码</dt><dd>{result.slug}</dd></>}
              <dt>登录网址</dt><dd>{standaloneMode ? <a href={loginUrl}>打开登录页</a> : loginUrl}</dd>
              <dt>老板账号</dt><dd>{result.bossUsername}</dd>
              {hasBossName && <><dt>老板姓名</dt><dd>{result.bossName}</dd></>}
              <dt>一次性初始密码</dt><dd className="select-all font-mono font-bold">{result.tempPassword}</dd>
              <dt>开通状态摘要</dt>
              <dd>
                月额度：{result.monthlyQuota === null ? '不限量' : formatQuotaAmount(result.monthlyQuota)}<br />
                {result.schedulerAdded ? '定时采集已接入' : '定时采集待接入'}<br />
                {result.browserReady ? '托管浏览器已就绪' : '托管浏览器尚未就绪'}
              </dd>
            </dl>
            {copyNotice && <p role="status" className="mt-3 text-sm">{copyNotice}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => void copyDelivery()} className={onboardPrimaryClass}>一键复制交付信息</button>
              <button type="button" onClick={close} className={buttonClass}>我已保存并关闭</button>
            </div>
          </>
        ) : (
          <>
            <div className="mt-3 space-y-3 text-sm">
              {onboardFields.map(({ key, label, hint }) => {
                const id = `${dialogId}-${key}`
                return (
                  <div key={key}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor={id}>{label}</label>
                      {key === 'monthlyQuota' && (
                        <label htmlFor={`${dialogId}-unlimited`} className="flex items-center gap-2">
                          <input id={`${dialogId}-unlimited`} type="checkbox" checked={unlimited} disabled={submitting}
                            onChange={(event) => { setUnlimited(event.target.checked); setError('') }} />
                          不限量
                        </label>
                      )}
                    </div>
                    <input
                      ref={key === 'companyName' ? firstRef : undefined} id={id} type="text" value={fields[key]}
                       required={key !== 'agencyId' && key !== 'bossName' && (key !== 'monthlyQuota' || !unlimited)}
                      placeholder={key === 'bossUsername' ? '支持手机号或字母开头的登录账号' : undefined}
                      inputMode={key === 'monthlyQuota' || key === 'agencyId' ? 'numeric' : undefined}
                      autoComplete="off" aria-describedby={`${id}-hint`} disabled={submitting || (key === 'monthlyQuota' && unlimited)}
                      onChange={(event) => { setFields({ ...fields, [key]: event.target.value }); setError('') }}
                      className="mt-1 w-full rounded-lg border border-black/10 px-3 py-1.5 disabled:bg-black/[0.04]"
                    />
                    {key === 'monthlyQuota' && quotaHint && (
                      <p className="mt-1 text-xs text-[#555555]">{quotaHint}</p>
                    )}
                    {key === 'monthlyQuota' && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {quotaPresets.map((preset) => (
                          <button
                            key={preset.value} type="button" disabled={submitting} className={buttonClass}
                            onClick={() => {
                              setUnlimited(false)
                              setFields({ ...fields, monthlyQuota: preset.value })
                              setError('')
                            }}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <p id={`${id}-hint`} className="mt-1 text-xs text-[#555555]">{hint}</p>
                  </div>
                )
              })}
            </div>
            <div className="mt-3 text-sm">
              <button
                type="button" aria-expanded={advancedOpen} aria-controls={`${dialogId}-advanced`}
                disabled={submitting} onClick={() => setAdvancedOpen(!advancedOpen)} className={buttonClass}
              >
                高级设置（可选）
              </button>
              {advancedOpen && (
                <div id={`${dialogId}-advanced`} className="mt-2">
                  <label htmlFor={`${dialogId}-slug`}>专属短码（选填）</label>
                  <input
                    id={`${dialogId}-slug`} type="text" value={fields.slug} autoComplete="off"
                    aria-describedby={`${dialogId}-slug-hint`} disabled={submitting}
                    onChange={(event) => { setFields({ ...fields, slug: event.target.value.toLowerCase() }); setError('') }}
                    className="mt-1 w-full rounded-lg border border-black/10 px-3 py-1.5 disabled:bg-black/[0.04]"
                  />
                  <p id={`${dialogId}-slug-hint`} className="mt-1 text-xs text-[#555555]">
                    留空自动生成唯一短码；手动填写支持 3～29 位小写字母、数字或下划线
                  </p>
                </div>
              )}
            </div>
            {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={submitting} onClick={close} className={buttonClass}>取消</button>
              <button type="submit" disabled={submitting} className={onboardPrimaryClass}>
                {submitting ? '正在开通独立空间，请稍候…' : '开通客户空间'}
              </button>
            </div>
          </>
        )}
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

export type PlatformAdminPageProps = {
  transport?: PlatformAdminTransport
  standaloneMode?: boolean
  actorRole?: StandalonePlatformRole
}

export default function PlatformAdminPage({
  transport,
  standaloneMode = false,
  actorRole
}: PlatformAdminPageProps = {}): React.JSX.Element {
  const activeTransport = transport ?? rpcTransport
  const [user] = useState(() => standaloneMode ? null : readStoredManagedUserSummary())
  const [overview, setOverview] = useState<Overview | null>(null)
  const [draft, setDraft] = useState<Scheduler | null>(null)
  const [notice, setNotice] = useState<Notice>({ text: '正在读取运维状态…' })
  const [busy, setBusy] = useState(true)
  const [statusChange, setStatusChange] = useState<StatusChange | null>(null)
  const [quotaEdit, setQuotaEdit] = useState<QuotaEdit | null>(null)
  const [onboardOpen, setOnboardOpen] = useState(false)
  const [bossManage, setBossManage] = useState<{ tenantId: string; label: string } | null>(null)
  const onboardTrigger = useRef<HTMLButtonElement | null>(null)
  const bossTrigger = useRef<HTMLButtonElement | null>(null)
  const quotaTriggerRef = useRef<HTMLButtonElement>(null)
  const refreshRef = useRef<HTMLButtonElement>(null)
  const inFlight = useRef(false)
  const overviewRequest = useRef(0)
  const isSuperadmin = standaloneMode
    ? (overview?.actorTier ?? actorRole) === 'superadmin' && actorRole !== 'ops_readonly'
    : overview?.actorTier === 'superadmin' && user !== null && resolveUiPlatformAdminTier(user) !== 'ops_readonly'
  const canTriggerCollection = !standaloneMode || isSuperadmin

  useEffect(() => {
    if (standaloneMode && !isSuperadmin) {
      setStatusChange(null)
      setQuotaEdit(null)
      setOnboardOpen(false)
    }
  }, [standaloneMode, isSuperadmin])

  useEffect(() => {
    const trigger = quotaTriggerRef.current
    if (quotaEdit === null && !busy && trigger) {
      const target = trigger.isConnected ? trigger : refreshRef.current
      target?.focus()
      quotaTriggerRef.current = null
    }
  }, [quotaEdit, busy])

  useLayoutEffect(() => {
    const trigger = onboardTrigger.current
    if (!onboardOpen && trigger) {
      (trigger.isConnected ? trigger : refreshRef.current)?.focus()
      onboardTrigger.current = null
    }
  }, [onboardOpen])

  useLayoutEffect(() => {
    const trigger = bossTrigger.current
    if (bossManage === null && trigger) {
      (trigger.isConnected ? trigger : refreshRef.current)?.focus()
      bossTrigger.current = null
    }
  }, [bossManage])

  const loadOverview = useCallback(async (keepCurrentOnError = false) => {
    const request = ++overviewRequest.current
    try {
      const next = await activeTransport.fetchOverview()
      if (request !== overviewRequest.current) return true
      setOverview(next)
      if (next.actorTier !== 'superadmin') {
        setOnboardOpen(false)
        setBossManage(null)
      }
      setDraft({
        ...next.scheduler,
        browserPoolMaxActive: Math.min(6, Math.max(1, next.scheduler.browserPoolMaxActive))
      })
      return true
    } catch {
      if (request !== overviewRequest.current) return true
      if (!keepCurrentOnError) {
        setOverview(null)
        setDraft(null)
        setOnboardOpen(false)
        setBossManage(null)
      }
      return false
    }
  }, [activeTransport])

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
    } catch (cause) {
      const message = transport && cause instanceof Error ? cause.message : ''
      const safe = message.length <= 80 && /\p{Script=Han}/u.test(message) &&
        /^[\p{Script=Han}0-9 ，。！？、：；（）「」《》～…]+$/u.test(message)
      setNotice({ text: safe ? message : failure, error: true })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function triggerCollection(tenantId: string): void {
    if (!canTriggerCollection) return
    void runOperation({
      perform: async () => {
        const result = await activeTransport.triggerCollection({ tenantId })
        return { text: result.queued ? '补采已排队。' : '补采请求已提交。' }
      },
      failure: '未能提交补采，请稍后重试。'
    })
  }

  function syncTenantSeats(tenantId: string): void {
    if (standaloneMode && !isSuperadmin) return
    void runOperation({
      perform: async () => {
        const { syncedCount, failedCount } = await activeTransport.syncTenantSeats({ tenantId })
        return {
          text: `权限视图同步结束：成功 ${formatCount(syncedCount)} 项，失败 ${formatCount(failedCount)} 项。`,
          error: failedCount > 0
        }
      },
      failure: '未能同步权限视图，请稍后重试。'
    })
  }

  function confirmTenantStatus(): void {
    if (!isSuperadmin || !statusChange ||
      (!standaloneMode && user && statusChange.tenant.enabled && isOwnTenant(user, statusChange.tenant))) {
      return
    }
    const { tenantId, enabled } = statusChange.tenant
    setStatusChange(null)
    void runOperation({
      perform: async () => {
        await activeTransport.setTenantStatus({ tenantId, enabled: !enabled })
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
        await activeTransport.setTenantQuota({ tenantId, monthlyQuota })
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
        await activeTransport.updateSchedulerConfig({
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

  const activeBossManage = isSuperadmin ? bossManage : null

  return (
    <div inert={statusChange !== null || quotaEdit !== null || onboardOpen || activeBossManage !== null} className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek bg-[#F9F9F9] p-3 sm:p-5">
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
          <div className="flex flex-wrap items-center gap-2">
            {overview && isSuperadmin && (
              <button
                type="button" disabled={busy} className={onboardPrimaryClass}
                onClick={(event) => {
                  onboardTrigger.current = event.currentTarget
                  setOnboardOpen(true)
                }}
              >
                新增客户
              </button>
            )}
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
          </div>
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
                      const ownEnabledTenant = !standaloneMode && user !== null && tenant.enabled && isOwnTenant(user, tenant)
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
                              {canTriggerCollection ? (
                                <button type="button" disabled={busy} onClick={() => triggerCollection(tenant.tenantId)} className={buttonClass}>
                                  立即补采
                                </button>
                              ) : '仅查看'}
                              {isSuperadmin && (
                                <>
                                  <button type="button" disabled={busy} onClick={() => syncTenantSeats(tenant.tenantId)} className={buttonClass}>
                                    同步权限视图
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={(event) => {
                                      bossTrigger.current = event.currentTarget
                                      setBossManage({ tenantId: tenant.tenantId, label })
                                    }}
                                    className={buttonClass}
                                  >
                                    管理老板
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
      {statusChange && (!standaloneMode || isSuperadmin) && (
        <ConfirmTenantStatus change={statusChange} onCancel={() => setStatusChange(null)} onConfirm={confirmTenantStatus} />
      )}
      {isSuperadmin && quotaEdit && (
        <EditTenantQuotaDialog edit={quotaEdit} onCancel={() => setQuotaEdit(null)} onSave={saveTenantQuota} />
      )}
      {overview && isSuperadmin && onboardOpen && (
        <OnboardTenantDialog transport={activeTransport} standaloneMode={standaloneMode} onClose={() => setOnboardOpen(false)} onOpened={() => {
          void loadOverview(true).then((refreshed) => {
            if (!refreshed) setNotice({ text: refreshFailure, error: true })
          })
        }} />
      )}
      {overview && activeBossManage && (
        <PlatformAdminBossesDialog
          tenantId={activeBossManage.tenantId}
          tenantLabel={activeBossManage.label}
          transport={activeTransport}
          onClose={() => setBossManage(null)}
        />
      )}
    </div>
  )
}
