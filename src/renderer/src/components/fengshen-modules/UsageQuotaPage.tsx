import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { callFengshenRpc } from './fengshen-rpc-client'

type Period = 'today' | 'month'
type Member = {
  rank: number
  userId: number
  displayName: string
  requests: number
  used: number
  sharePercent: number
  dailyCap: number | null
  isCapExceeded: boolean
}
type UsageSummary = {
  period: Period
  canManageTeam: boolean
  personal: {
    usedToday: number
    usedMonth: number
    requestsToday: number
    requestsMonth: number
    dailyCap: number | null
    remainingToday: number | null
    capExceededToday: boolean
  }
  company: {
    monthlyQuota: number | null
    usedToday: number
    usedMonth: number
    requestsToday: number
    requestsMonth: number
    remainingMonth: number | null
    usagePercent: number | null
    quotaExceededMonth: boolean
  }
  tierBreakdown: { simple: number; pro: number; ultra: number; other: number } | null
  leaderboard: Member[] | null
}

const wholeNumber = new Intl.NumberFormat('zh-CN')
const tenThousands = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })
const percentage = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const periods = [
  ['today', '今日'],
  ['month', '本月']
] as const
const cardClass = 'min-w-0 rounded-xl border border-black/10 bg-white p-4'
const buttonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-black/10 px-3 py-1.5 text-sm hover:bg-black/[0.04] disabled:opacity-50'
const primaryButtonClass =
  'rounded-lg bg-[#222222] px-4 py-1.5 text-sm text-white hover:bg-[#444444] disabled:opacity-50'
const cellClass = 'whitespace-nowrap px-3 py-2.5 text-center'
const firstCellClass = `${cellClass} sticky left-0 z-10 bg-white`

function formatQuota(value: number): string {
  return value >= 10_000
    ? `${tenThousands.format(value / 10_000)} 万额度`
    : `${wholeNumber.format(value)} 额度`
}

function formatLimit(value: number | null): string {
  return value === null ? '不限量' : formatQuota(value)
}

function formatPercent(value: number): string {
  return `${percentage.format(value)}%`
}

function safeMemberName(name: string, rank: number): string {
  const trimmed = name.trim()
  return /^[\p{Script=Han}]{1,16}(?:[·・][\p{Script=Han}]{1,16})*$/u.test(trimmed) &&
    trimmed.length <= 24
    ? trimmed
    : `成员 ${wholeNumber.format(rank)}`
}

function Card({
  title,
  value,
  children
}: {
  title: string
  value: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <section className={cardClass}>
      <h2 className="text-sm text-[#555555]">{title}</h2>
      <p className="mt-1 break-words text-xl font-semibold tabular-nums">{value}</p>
      {children ? <div className="mt-1 text-xs leading-5 text-[#666666]">{children}</div> : null}
    </section>
  )
}

function PersonalOverview({ personal, company }: UsageSummary): React.JSX.Element {
  const unlimited = company.monthlyQuota === null
  const exhausted = company.quotaExceededMonth || company.remainingMonth === 0
  const tight = (company.usagePercent ?? 0) >= 90
  const [status, detail] = unlimited
    ? ['正常使用·不限量', '公司没有设置每月额度上限。']
    : exhausted
      ? ['当月已用尽', '公司本月额度已用完，可联系管理员。']
      : tight
        ? ['额度紧张', '公司本月额度快用完了，请按需使用。']
        : ['正常使用', '公司本月还有额度，可以继续使用。']

  return (
    <div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2 xl:grid-cols-4">
      <Card title="我的今日已用" value={formatQuota(personal.usedToday)}>
        今日对话 {wholeNumber.format(personal.requestsToday)} 次
      </Card>
      <Card
        title="我的今日剩余"
        value={personal.dailyCap === null ? '不限量' : formatQuota(personal.remainingToday ?? 0)}
      >
        {personal.dailyCap === null ? null : <p>今日限额：{formatQuota(personal.dailyCap)}</p>}
        {personal.capExceededToday ? (
          <p className="font-medium text-orange-700">今日已达上限，可联系管理员调额</p>
        ) : null}
      </Card>
      <Card title="我的本月已用" value={formatQuota(personal.usedMonth)}>
        本月对话 {wholeNumber.format(personal.requestsMonth)} 次
      </Card>
      <Card title="本公司额度状态" value={status}>
        {detail}
      </Card>
    </div>
  )
}

function CompanyOverview({ company, period }: UsageSummary): React.JSX.Element {
  const today = period === 'today'
  const limited = company.monthlyQuota !== null
  const percent = company.usagePercent
  const barTone =
    (percent ?? 0) >= 90 ? 'bg-red-500' : (percent ?? 0) >= 70 ? 'bg-orange-500' : 'bg-emerald-500'
  const barWidth = Math.max(0, Math.min(100, percent ?? 0))

  return (
    <div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2 xl:grid-cols-4">
      <Card title="公司剩余额度" value={limited ? formatQuota(company.remainingMonth ?? 0) : '不限量'}>
        {company.monthlyQuota !== null ? `月总额度：${formatQuota(company.monthlyQuota)}` : null}
      </Card>
      <Card title="公司已用额度" value={formatQuota(today ? company.usedToday : company.usedMonth)}>
        {today ? '本月' : '今日'}已用：{formatQuota(today ? company.usedMonth : company.usedToday)}
      </Card>
      <Card
        title="额度使用占比"
        value={!limited ? '不限量使用' : percent === null ? '暂无数据' : formatPercent(percent)}
      >
        {limited && percent !== null ? (
          <div
            role="progressbar"
            aria-label="本月额度使用占比"
            aria-valuenow={barWidth}
            aria-valuetext={formatPercent(percent)}
            className="mt-2 h-2 overflow-hidden rounded-full bg-black/[0.06]"
          >
            <div className={cn('h-full', barTone)} style={{ width: `${barWidth}%` }} />
          </div>
        ) : null}
      </Card>
      <Card
        title="对话总次数"
        value={`${wholeNumber.format(today ? company.requestsToday : company.requestsMonth)} 次`}
      >
        {today ? '今日累计' : '本月累计'}
      </Card>
    </div>
  )
}

function TierBreakdown({ breakdown }: { breakdown: UsageSummary['tierBreakdown'] }): React.JSX.Element {
  const tiers = [
    { label: '简单档', used: breakdown?.simple ?? 0, color: 'bg-emerald-500' },
    { label: '高级档', used: breakdown?.pro ?? 0, color: 'bg-sky-500' },
    { label: '超级档', used: breakdown?.ultra ?? 0, color: 'bg-violet-500' }
  ]
  if (breakdown && breakdown.other > 0) {
    tiers.push({ label: '常规档', used: breakdown.other, color: 'bg-slate-500' })
  }
  const total = tiers.reduce((sum, tier) => sum + tier.used, 0)

  return (
    <section className={cardClass}>
      <h2 className="text-sm font-semibold">三档使用分布</h2>
      {total > 0 ? (
        <>
          <div aria-hidden="true" className="my-3 flex h-2.5 overflow-hidden rounded-full">
            {tiers.map(({ label, used, color }) => (
              <div key={label} className={color} style={{ width: `${(used / total) * 100}%` }} />
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {tiers.map(({ label, used, color }) => (
              <div key={label} className="min-w-0">
                <dt className="flex items-center gap-1.5">
                  <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', color)} />
                  {label}
                </dt>
                <dd className="mt-1 text-xs text-[#666666]">
                  {formatQuota(used)} · {formatPercent((used / total) * 100)}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="mt-2 text-sm text-[#666666]">本周期暂无消耗记录</p>
      )}
    </section>
  )
}

function Leaderboard({
  members,
  onEdit
}: {
  members: Member[] | null
  onEdit: (member: Member) => void
}): React.JSX.Element {
  const titleId = useId()
  return (
    <section className="overflow-hidden rounded-xl border border-black/10 bg-white">
      <h2 id={titleId} className="px-4 py-3 text-sm font-semibold">团队使用排名</h2>
      {members?.length ? (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-labelledby={titleId}>
          <table aria-labelledby={titleId} className="w-full text-sm tabular-nums">
            <thead className="text-xs text-[#555555]">
              <tr className="border-y border-black/[0.06]">
                {['排名', '成员', '对话次数', '已用额度', '团队占比', '每日限额', '操作'].map(
                  (label, index) => (
                    <th key={label} scope="col" className={index === 0 ? firstCellClass : cellClass}>
                      {label}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.userId} className="border-b border-black/[0.06] last:border-b-0">
                  <td className={firstCellClass}>{wholeNumber.format(member.rank)}</td>
                  <td className={cellClass}>{safeMemberName(member.displayName, member.rank)}</td>
                  <td className={cellClass}>{wholeNumber.format(member.requests)}</td>
                  <td className={cellClass}>{formatQuota(member.used)}</td>
                  <td className={cellClass}>{formatPercent(member.sharePercent)}</td>
                  <td className={cellClass}>
                    {formatLimit(member.dailyCap)}
                    {member.isCapExceeded ? (
                      <span className="ml-1 rounded bg-orange-50 px-1.5 py-0.5 text-xs text-orange-700">
                        已达上限
                      </span>
                    ) : null}
                  </td>
                  <td className={cellClass}>
                    <button type="button" className={buttonClass} onClick={() => onEdit(member)}>
                      调整限额
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-4 pb-4 text-sm text-[#666666]">本周期暂无成员使用记录</p>
      )}
    </section>
  )
}

const capPresets = [
  [null, '不限量'],
  ['100000', '10 万额度'],
  ['200000', '20 万额度'],
  ['500000', '50 万额度']
] as const

function DailyCapDialog({
  member,
  onClose,
  onSaved
}: {
  member: Member
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const inputId = useId()
  const [draft, setDraft] = useState(member.dailyCap === null ? null : String(member.dailyCap))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  function changeDraft(value: string | null): void {
    setDraft(value)
    setError(null)
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) {
      return
    }
    const dailyCap = draft === null ? null : Number(draft)
    if (draft !== null && (!/^\d+$/.test(draft) || !Number.isSafeInteger(dailyCap))) {
      setError('请输入有效的整数额度，或选择不限量。')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await callFengshenRpc<{ ok: true }>('fengshen.usage.setEmployeeDailyCap', {
        targetUserId: member.userId,
        dailyCap
      })
    } catch {
      setError('每日限额暂时未能保存，请重试。')
      setBusy(false)
      return
    }
    onSaved()
  }

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) {
          onClose()
        }
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-md overflow-y-auto rounded-2xl border border-black/10 bg-white p-5 text-[#0D0D0D] shadow-xl backdrop:bg-black/30 [color-scheme:light]"
    >
      <form onSubmit={(event) => void save(event)}>
        <h2 id={titleId} className="text-lg font-semibold">调整每日限额</h2>
        <p className="mt-1 text-sm text-[#666666]">成员：{safeMemberName(member.displayName, member.rank)}</p>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="快捷限额">
          {capPresets.map(([value, label]) => (
            <button
              key={label}
              type="button"
              disabled={busy}
              aria-pressed={draft === value}
              className={cn(buttonClass, draft === value && 'border-black/30 bg-black/[0.06]')}
              onClick={() => changeDraft(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <label htmlFor={inputId} className="mt-4 block text-sm">自定义限额（整数额度）</label>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          disabled={busy}
          value={draft ?? ''}
          placeholder={draft === null ? '不限量，可输入额度修改' : '请输入整数额度'}
          onChange={(event) => {
            const value = event.target.value
            if (/^\d*$/.test(value)) {
              changeDraft(value)
            } else {
              setDraft('')
              setError('请输入有效的整数额度，或选择不限量。')
            }
          }}
          className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm"
        />
        {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>取消</button>
          <button type="submit" className={primaryButtonClass} disabled={busy}>
            {busy ? '正在保存…' : '保存'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export default function UsageQuotaPage(): React.JSX.Element {
  const [period, setPeriod] = useState<Period>('today')
  const [revision, setRevision] = useState(0)
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)

  useEffect(() => {
    let current = true
    async function load(): Promise<void> {
      setLoading(true)
      setLoadError(false)
      try {
        const result = await callFengshenRpc<UsageSummary>('fengshen.usage.summary', { period })
        if (current) {
          setSummary(result)
        }
      } catch {
        if (current) {
          setLoadError(true)
        }
      } finally {
        if (current) {
          setLoading(false)
        }
      }
    }
    void load()
    return () => {
      current = false
    }
  }, [period, revision])

  const canManageTeam = summary?.canManageTeam === true
  const visibleSummary = summary?.period === period && !loadError ? summary : null

  function refresh(): void {
    setRevision((value) => value + 1)
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-white px-4 py-5 text-[#0D0D0D] sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">
            {canManageTeam ? 'AI 额度统计' : summary ? '我的 AI 额度' : '额度统计'}
          </h1>
          <div className="flex flex-wrap gap-2">
            {canManageTeam ? (
              <div role="group" aria-label="统计周期" className="flex gap-1 rounded-lg bg-black/[0.04] p-0.5">
                {periods.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={period === value}
                    onClick={() => setPeriod(value)}
                    className={cn('rounded-md px-3 py-1 text-sm', period === value && 'bg-white shadow-sm')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            <button type="button" className={buttonClass} onClick={refresh} disabled={loading}>
              <RefreshCw aria-hidden="true" className="size-4" />
              刷新
            </button>
          </div>
        </header>
        {canManageTeam ? (
          <p className="rounded-lg bg-black/[0.03] px-3 py-2 text-sm text-[#555555]">
            公司总额度按月计算，团队排名随所选时间更新。
          </p>
        ) : null}
        {loading ? <p role="status" className="text-sm text-[#666666]">正在读取额度统计…</p> : null}
        {loadError ? <p role="alert" className="text-sm text-red-700">额度统计暂时无法读取，请点击刷新重试。</p> : null}
        {visibleSummary ? (
          visibleSummary.canManageTeam ? (
            <>
              <CompanyOverview {...visibleSummary} />
              <TierBreakdown breakdown={visibleSummary.tierBreakdown} />
              <Leaderboard members={visibleSummary.leaderboard} onEdit={setEditing} />
            </>
          ) : (
            <PersonalOverview {...visibleSummary} />
          )
        ) : null}
      </div>
      {canManageTeam && editing ? (
        <DailyCapDialog
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            refresh()
          }}
        />
      ) : null}
    </div>
  )
}
