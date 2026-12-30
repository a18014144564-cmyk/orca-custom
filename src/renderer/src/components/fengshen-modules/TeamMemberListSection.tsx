import { Building2, MapPin, Search } from 'lucide-react'
import { teamButtonClass } from './TeamMembersConfirmModal'
import {
  TEAM_ROLE_SPECS,
  buildScopeDisplay,
  hasRole,
  isBossMember,
  resolveMemberAvatarText,
  resolvePrimaryRoleCode,
  resolveRoleSpec
} from './team-members-model'
import type { TeamMemberFilters, computeTeamOverviewStats } from './team-members-model'
import type { UiTeamMember } from './types'

const filterClass =
  'w-full rounded-lg border border-[#EAEAE8] bg-white py-2 text-sm text-stone-800 sm:w-auto'
const chipClass = 'inline-flex rounded-full px-2 py-0.5 text-xs font-medium'
const actionClass =
  'rounded px-1.5 py-1 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-45'
const columns = [
  ['identity', '成员与账号', 'w-[28%] p-3 font-medium'],
  ['roleBadges', '岗位角色', 'w-[16%] p-3 font-medium'],
  ['scopeLabel', '管辖范围', 'w-[22%] p-3 font-medium'],
  ['status', '状态', 'w-[11%] p-3 font-medium'],
  ['actions', '操作', 'p-3 font-medium']
] as const

type MemberAction = { kind: 'edit' | 'reset' | 'status'; member: UiTeamMember }

export function TeamFilters({
  filters,
  stats,
  onChange
}: {
  filters: TeamMemberFilters
  stats: ReturnType<typeof computeTeamOverviewStats>
  onChange: (next: TeamMemberFilters) => void
}): React.JSX.Element {
  const tabs = [
    { status: 'all', label: '全部', count: stats.total },
    { status: 'active', label: '在职', count: stats.activeCount },
    { status: 'disabled', label: '已停用', count: stats.disabledCount }
  ] as const
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div
        role="group"
        aria-label="成员状态筛选"
        className="flex flex-wrap gap-1 rounded-xl bg-stone-100 p-1"
      >
        {tabs.map(({ status, label, count }) => (
          <button
            key={status}
            type="button"
            aria-pressed={filters.status === status}
            className={`rounded-lg px-2.5 py-1.5 text-sm tabular-nums ${filters.status === status ? 'bg-white font-semibold shadow-sm' : 'text-stone-600 hover:bg-white/70'}`}
            onClick={() => onChange({ ...filters, status })}
          >
            {label} {count}
          </button>
        ))}
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <select
          className={`${filterClass} px-2.5`}
          aria-label="按岗位筛选"
          value={filters.roleCode}
          onChange={(event) => onChange({ ...filters, roleCode: event.target.value })}
        >
          <option value="all">全部岗位</option>
          {TEAM_ROLE_SPECS.map(({ code, label }) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <div className="relative w-full sm:w-60">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-stone-400"
          />
          <input
            type="search"
            aria-label="搜索成员"
            placeholder="搜索姓名、登录账号或站点…"
            className={`${filterClass} w-full pl-8 pr-2.5 sm:w-full`}
            value={filters.query}
            onChange={(event) => onChange({ ...filters, query: event.target.value })}
          />
        </div>
      </div>
    </div>
  )
}

export function TeamMemberList({
  members,
  stationCityMap,
  locked,
  isSelf,
  actorIsBoss,
  activeBosses,
  onOpen,
  onReset
}: {
  members: UiTeamMember[]
  stationCityMap: ReadonlyMap<string, string>
  locked: boolean
  isSelf: (member: UiTeamMember) => boolean
  actorIsBoss: boolean
  activeBosses: number
  onOpen: (next: MemberAction, trigger: HTMLButtonElement) => void
  onReset: (() => void) | undefined
}): React.JSX.Element {
  if (members.length === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#EAEAE8] px-4 py-8 text-center text-sm text-stone-600">
        <p>{onReset ? '未找到符合条件的成员' : '暂无团队成员，点击右上角「新增员工」开始开通。'}</p>
        {onReset && (
          <button type="button" className={teamButtonClass} onClick={onReset}>
            重置筛选
          </button>
        )}
      </div>
    )
  }
  const rows = members.map((member) => {
    const current = isSelf(member)
    const boss = isBossMember(member)
    const bossProtected = boss && !actorIsBoss ? '仅老板可操作老板账号。' : undefined
    const selfBlocked = current ? '不能停用当前账号。' : undefined
    const lastBossBlocked = boss && activeBosses === 1 ? '至少保留一位在职老板。' : undefined
    const disableBlocked = selfBlocked ?? lastBossBlocked
    const statusBlocked = bossProtected ?? (member.isActive ? disableBlocked : undefined)
    const scope = buildScopeDisplay(member, stationCityMap)
    const ScopeIcon = scope.isCompany ? Building2 : MapPin
    const primaryRole = resolveRoleSpec(resolvePrimaryRoleCode(member))
    const roleCodes =
      boss && !hasRole(member.roleCodes, 'boss') ? ['boss', ...member.roleCodes] : member.roleCodes
    const roles = [...new Set(roleCodes.map((code) => resolveRoleSpec(code)))]
    const displayName = member.displayName || '未填写姓名'
    const identity = (
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className={`flex size-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold ${member.isActive ? primaryRole.avatarClass : 'bg-stone-100 text-stone-500'}`}
        >
          {resolveMemberAvatarText(member.displayName, member.username)}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 break-words font-semibold">{displayName}</span>
            {current && (
              <span className={`${chipClass} bg-[#FFF4ED] text-[#C2410C]`}>当前账号</span>
            )}
            {member.mustChangePassword && (
              <span className={`${chipClass} bg-amber-50 text-amber-700`}>待改密</span>
            )}
          </div>
          <div className="mt-0.5 break-all font-mono text-xs text-stone-500">
            @{member.username}
          </div>
        </div>
      </div>
    )
    const roleBadges = (
      <div className="flex flex-wrap items-center gap-1">
        {roles.length === 0 && <span className="text-stone-500">未分配岗位</span>}
        {roles.map(({ code, label, chipClass: tone }) => (
          <span key={code} className={`${chipClass} ${tone}`}>
            {label}
          </span>
        ))}
      </div>
    )
    const scopeLabel = (
      <span title={scope.detailTitle} className="flex min-w-0 items-start gap-1.5 text-stone-600">
        <ScopeIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">{scope.summary}</span>
      </span>
    )
    const status = (
      <span
        className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${member.isActive ? 'text-emerald-700' : 'text-stone-600'}`}
      >
        <span
          aria-hidden="true"
          className={`size-1.5 rounded-full ${member.isActive ? 'bg-emerald-500' : 'bg-stone-300'}`}
        />
        {member.isActive ? '在职' : '已停用'}
      </span>
    )
    const statusClass = `${actionClass} ${member.isActive ? 'text-[#C2410C]' : 'text-emerald-700'}`
    const rowActions = [
      ['edit', '编辑', bossProtected, actionClass],
      ['reset', '重置密码', bossProtected, actionClass],
      ['status', member.isActive ? '停用' : '启用', statusBlocked, statusClass]
    ] as const
    const actions = (
      <div className="flex flex-wrap gap-1 text-xs font-medium">
        {rowActions.map(([kind, label, blocked, className]) => (
          <button
            key={kind}
            type="button"
            className={className}
            disabled={locked || Boolean(blocked)}
            title={blocked}
            onClick={(event) => onOpen({ kind, member }, event.currentTarget)}
          >
            {label}
          </button>
        ))}
      </div>
    )
    return { member, identity, roleBadges, scopeLabel, status, actions }
  })
  return (
    <>
      <div className="hidden overflow-hidden rounded-2xl border border-[#EAEAE8] bg-white md:block">
        <table aria-label="团队成员" className="w-full table-fixed text-left text-sm">
          <thead className="bg-stone-50 text-stone-600">
            <tr>
              {columns.map(([key, label, className]) => (
                <th key={key} scope="col" className={className}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ member, ...cells }) => (
              <tr
                key={member.userId}
                className={`border-t border-stone-100 ${member.isActive ? '' : 'bg-stone-50/60 text-stone-600'}`}
              >
                {columns.map(([key]) => (
                  <td key={key} className="px-3 py-3">
                    {cells[key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label="团队成员" className="space-y-2.5 md:hidden">
        {rows.map(({ member, identity, roleBadges, scopeLabel, status, actions }) => (
          <li
            key={member.userId}
            className={`min-w-0 space-y-3 rounded-2xl border border-[#EAEAE8] p-3 text-sm ${member.isActive ? 'bg-white' : 'bg-stone-50/60 text-stone-600'}`}
          >
            <div className="flex items-start justify-between gap-2">
              {identity}
              {status}
            </div>
            {roleBadges}
            {scopeLabel}
            <div className="border-t border-stone-100 pt-2">{actions}</div>
          </li>
        ))}
      </ul>
    </>
  )
}
