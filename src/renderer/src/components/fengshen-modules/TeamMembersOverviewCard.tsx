import type { computeTeamOverviewStats } from './team-members-model'

export default function TeamMembersOverviewCard({
  stats,
  loaded
}: {
  stats: ReturnType<typeof computeTeamOverviewStats>
  loaded: boolean
}): React.JSX.Element {
  const {
    total,
    activeCount,
    pendingPasswordCount,
    disabledCount,
    companyScopeCount,
    isolatedScopeCount,
    roleDistribution
  } = stats
  const metrics = [
    { label: '在职可用', count: activeCount, dot: 'bg-emerald-500' },
    { label: '待首次改密', count: pendingPasswordCount, dot: 'bg-amber-500' },
    { label: '已停用', count: disabledCount, dot: 'bg-stone-300' }
  ]
  return (
    <section
      aria-label="团队概览"
      className="rounded-2xl border border-[#EAEAE8] bg-gradient-to-br from-white via-[#FFFCF9] to-[#FFF8F2] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-stone-600">成员总数</h2>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <p className="text-4xl font-bold tabular-nums">{loaded ? total : '—'}</p>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
              权限隔离生效中
            </span>
          </div>
        </div>
        <dl className="flex flex-wrap gap-2">
          {metrics.map(({ label, count, dot }) => (
            <div
              key={label}
              className="flex items-center gap-2 rounded-full border border-[#EFECE7] bg-white px-2.5 py-1 text-xs"
            >
              <span aria-hidden="true" className={`size-1.5 rounded-full ${dot}`} />
              <dt className="text-stone-600">{label}</dt>
              <dd className="font-semibold tabular-nums">{loaded ? count : '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
      {loaded && total > 0 && (
        <div className="mt-4 border-t border-[#EFECE7] pt-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <h3 className="font-semibold">在职岗位结构分布</h3>
            <p className="text-stone-600">
              全公司 {companyScopeCount} 人
              {isolatedScopeCount > 0 && ` · 按城市/站点隔离 ${isolatedScopeCount} 人`}
            </p>
          </div>
          <div
            aria-hidden="true"
            className="flex h-2 w-full overflow-hidden rounded-full bg-black/[0.05]"
          >
            {roleDistribution.map(({ code, barClass, percent }) => (
              <div key={code} className={barClass} style={{ width: `${percent}%` }} />
            ))}
          </div>
          <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-[#555555]">
            {roleDistribution.map(({ code, label, count, dotClass }) => (
              <li key={code} className="flex items-center gap-1.5">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${dotClass}`} />
                {label} <span className="tabular-nums">{count} 人</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
