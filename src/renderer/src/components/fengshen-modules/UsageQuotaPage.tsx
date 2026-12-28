import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  DailyCapDialog,
  UsageLeaderboardCard,
  UsageTierBreakdownCard
} from './UsageQuotaDialogAndList'
import {
  clampUsagePercent,
  formatLimit,
  formatPercent,
  formatQuota,
  refreshUsageQuota,
  resolveCompanyStatusBadge,
  resolveSidebarQuotaView,
  useUsageQuotaStore
} from './usage-quota-store'
import type { UsageMember, UsagePeriod, UsageSummary } from './usage-quota-store'

const periods = [
  ['today', '今日'],
  ['month', '本月']
] as const
const cardClass = 'min-w-0 rounded-xl border border-black/10 bg-white p-4'
const wholeNumber = new Intl.NumberFormat('zh-CN')
const badgeColors = {
  neutral: 'bg-black/[0.05] text-[#555555]',
  healthy: 'bg-emerald-50 text-emerald-700',
  warning: 'bg-[#FFF4ED] text-[#C2410C]',
  danger: 'bg-red-50 text-red-700'
}

type QuotaTone = keyof typeof badgeColors

function QuotaBalance({
  title,
  value,
  label,
  tone,
  limit
}: {
  title: string
  value: number | null
  label: string
  tone: QuotaTone
  limit: string | null
}): React.JSX.Element {
  return (
    <div className="min-w-0">
      <h2 className="text-sm font-medium text-[#555555]">{title}</h2>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 break-words text-3xl font-semibold tabular-nums">
          {formatLimit(value)}
        </p>
        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', badgeColors[tone])}>
          {label}
        </span>
      </div>
      {limit === null ? null : <p className="mt-1 text-xs text-[#666666]">{limit}</p>}
    </div>
  )
}

function UsageMetric({
  title,
  used,
  requests
}: {
  title: string
  used: number
  requests: number
}): React.JSX.Element {
  return (
    <div className="min-w-0">
      <h3 className="text-sm text-[#555555]">{title}</h3>
      <p className="mt-1 break-words text-lg font-semibold tabular-nums">{formatQuota(used)}</p>
      <p className="text-xs text-[#666666]">{wholeNumber.format(requests)} 次对话</p>
    </div>
  )
}

function QuotaProgress({
  label,
  percent,
  exhausted
}: {
  label: string
  percent: number
  exhausted: boolean
}): React.JSX.Element {
  const width = clampUsagePercent(percent)
  const text = formatPercent(percent)
  const color =
    exhausted || percent >= 90 ? 'bg-red-500' : percent >= 70 ? 'bg-[#EA580C]' : 'bg-emerald-500'
  return (
    <div className="mt-4">
      <div aria-hidden className="mb-1 flex justify-between gap-2 text-xs text-[#666666]">
        <span>{label}</span>
        <span className="tabular-nums">{text}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={width}
        aria-valuetext={text}
        className="h-2 overflow-hidden rounded-full bg-black/[0.06]"
      >
        <div className={cn('h-full rounded-full', color)} style={{ width: `${width}%` }} />
      </div>
    </div>
  )
}

function CompanyOverview({ company }: { company: UsageSummary['company'] }): React.JSX.Element {
  const badge = resolveCompanyStatusBadge(company)
  const limited = company.monthlyQuota !== null
  const percent = company.usagePercent ?? 0
  return (
    <section className={cn(cardClass, 'sm:p-5')}>
      <div className="grid gap-4 md:grid-cols-2 md:items-center">
        <QuotaBalance
          title="公司本月剩余额度"
          value={limited ? (company.remainingMonth ?? 0) : null}
          label={badge.label}
          tone={badge.tone}
          limit={limited ? `月总额度：${formatLimit(company.monthlyQuota)}` : null}
        />
        <div className="grid grid-cols-2 gap-3">
          <UsageMetric
            title="今日团队已用"
            used={company.usedToday}
            requests={company.requestsToday}
          />
          <UsageMetric
            title="本月累计已用"
            used={company.usedMonth}
            requests={company.requestsMonth}
          />
        </div>
      </div>
      {limited ? (
        <QuotaProgress
          label="本月额度使用占比"
          percent={percent}
          exhausted={badge.tone === 'danger'}
        />
      ) : null}
    </section>
  )
}

function PersonalOverview({ summary }: { summary: UsageSummary }): React.JSX.Element {
  const { personal, company } = summary
  const quota = resolveSidebarQuotaView(summary)
  const badge = resolveCompanyStatusBadge(company)
  const exhausted = quota.tone === 'danger'
  const label = quota.unlimited
    ? '不限量'
    : exhausted
      ? '今日已达上限'
      : quota.tone === 'warning'
        ? '今日额度紧张'
        : '今日充裕'
  return (
    <>
      <section className={cn(cardClass, 'sm:p-5')}>
        <div className="grid gap-4 sm:grid-cols-2 sm:items-center">
          <QuotaBalance
            title="我的今日剩余额度"
            value={quota.unlimited ? null : (personal.remainingToday ?? 0)}
            label={label}
            tone={quota.unlimited ? 'neutral' : quota.tone}
            limit={quota.unlimited ? null : `今日限额：${formatLimit(personal.dailyCap)}`}
          />
          <UsageMetric
            title="我的今日已用"
            used={personal.usedToday}
            requests={personal.requestsToday}
          />
        </div>
        {quota.unlimited ? null : (
          <QuotaProgress
            label="今日个人额度使用占比"
            percent={quota.barPercent}
            exhausted={exhausted}
          />
        )}
        {exhausted ? (
          <p className="mt-2 text-xs font-medium text-[#C2410C]">今日已达上限，可联系管理员调额</p>
        ) : null}
      </section>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section className={cardClass}>
          <UsageMetric
            title="我的本月累计已用"
            used={personal.usedMonth}
            requests={personal.requestsMonth}
          />
        </section>
        <section className={cardClass}>
          <h3 className="text-sm text-[#555555]">本公司额度状态</h3>
          <p className="mt-1 text-lg font-semibold">{badge.label}</p>
          <p className="text-xs leading-5 text-[#666666]">{badge.detail}</p>
        </section>
      </div>
    </>
  )
}

export default function UsageQuotaPage(): React.JSX.Element {
  const [period, setPeriod] = useState<UsagePeriod>('today')
  const [editing, setEditing] = useState<UsageMember | null>(null)
  const { summary, loading, loaded, error } = useUsageQuotaStore()
  const canManageTeam = summary?.canManageTeam === true
  const personal = loaded && summary?.canManageTeam === false
  const visibleSummary = !error && summary?.period === period ? summary : null

  useEffect(() => {
    void refreshUsageQuota(period)
  }, [period])

  function refresh(): void {
    void refreshUsageQuota(period)
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-white px-4 py-5 text-[#0D0D0D] sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{personal ? '我的额度' : '额度统计'}</h1>
            <p className="mt-1 text-sm text-[#666666]">
              {canManageTeam
                ? '查看公司月度余量、参谋模式消耗与成员日限'
                : personal
                  ? '查看个人每日限额与本月使用进度'
                  : '查看额度余量与使用进度'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManageTeam ? (
              <div
                role="group"
                aria-label="统计周期"
                className="flex gap-1 rounded-full bg-black/[0.04] p-0.5"
              >
                {periods.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={period === value}
                    onClick={() => setPeriod(value)}
                    className={cn(
                      'rounded-full px-3 py-1 text-sm',
                      period === value && 'bg-white font-medium shadow-sm'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 px-3 py-1.5 text-sm hover:bg-black/[0.04] disabled:opacity-50"
              onClick={refresh}
              disabled={loading}
            >
              <RefreshCw aria-hidden className="size-4" />
              刷新
            </button>
          </div>
        </header>
        {loading ? (
          <p role="status" className="text-sm text-[#666666]">
            正在读取额度统计…
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            额度统计暂时无法读取，请点击刷新重试。
          </p>
        ) : null}
        {visibleSummary ? (
          visibleSummary.canManageTeam ? (
            <>
              <CompanyOverview company={visibleSummary.company} />
              <UsageTierBreakdownCard breakdown={visibleSummary.tierBreakdown} />
              <UsageLeaderboardCard members={visibleSummary.leaderboard} onEdit={setEditing} />
            </>
          ) : (
            <PersonalOverview summary={visibleSummary} />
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
