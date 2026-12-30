import { sanitizeUiErrorMessage } from './types'
import type { UiTeamMember, UiTeamMembersOverview, UiTeamStationItem } from './types'

export function resolveTeamErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : ''
  const clean = sanitizeUiErrorMessage(raw, fallback)
  if (
    /\p{Script=Han}/u.test(clean) &&
    !/[a-z]+_[a-z]+|source_account|station_id|role_codes|station_scope_mode/i.test(clean)
  ) {
    return clean
  }
  return fallback
}

type RoleSpec = {
  code: string
  label: string
  description: string
  chipClass: string
  avatarClass: string
  barClass: string
  dotClass: string
}

export const TEAM_ROLE_SPECS = [
  {
    code: 'boss',
    label: '老板',
    description: '全公司经营、账务与账号最高管理权限',
    chipClass: 'bg-[#FFF4ED] text-[#C2410C]',
    avatarClass: 'bg-[#FFF4ED] text-[#C2410C]',
    barClass: 'bg-[#EA580C]',
    dotClass: 'bg-[#EA580C]'
  },
  {
    code: 'caopan',
    label: '操盘',
    description: '统筹区域经营、协助开通与管理日常员工账号',
    chipClass: 'bg-indigo-50 text-indigo-700',
    avatarClass: 'bg-indigo-50 text-indigo-700',
    barClass: 'bg-indigo-500',
    dotClass: 'bg-indigo-500'
  },
  {
    code: 'op',
    label: '运营',
    description: '查看所辖区域完单、考勤、排班与日常调度数据',
    chipClass: 'bg-sky-50 text-sky-700',
    avatarClass: 'bg-sky-50 text-sky-700',
    barClass: 'bg-sky-500',
    dotClass: 'bg-sky-500'
  },
  {
    code: 'finance',
    label: '财务',
    description: '核对线上账单、维护线下成本与经营盈亏台账',
    chipClass: 'bg-amber-50 text-amber-700',
    avatarClass: 'bg-amber-50 text-amber-700',
    barClass: 'bg-amber-500',
    dotClass: 'bg-amber-500'
  },
  {
    code: 'hr',
    label: '人事',
    description: '管理骑手花名册、入离职记录与保险台账',
    chipClass: 'bg-purple-50 text-purple-700',
    avatarClass: 'bg-purple-50 text-purple-700',
    barClass: 'bg-purple-500',
    dotClass: 'bg-purple-500'
  },
  {
    code: 'station',
    label: '站长',
    description: '查看所管辖站点实时运营、考勤与排班明细',
    chipClass: 'bg-emerald-50 text-emerald-700',
    avatarClass: 'bg-emerald-50 text-emerald-700',
    barClass: 'bg-emerald-500',
    dotClass: 'bg-emerald-500'
  }
] as const satisfies readonly RoleSpec[]

const fallbackRole: RoleSpec = {
  code: '',
  label: '其他岗位',
  description: '已分配的其他岗位',
  chipClass: 'bg-stone-100 text-stone-600',
  avatarClass: 'bg-stone-100 text-stone-600',
  barClass: 'bg-stone-400',
  dotClass: 'bg-stone-400'
}

export function hasRole(codes: string[], role: string): boolean {
  const normalized = role.toLowerCase()
  return codes.some((code) => code.toLowerCase() === normalized)
}

export function isBossMember(member: UiTeamMember): boolean {
  return member.isBoss || hasRole(member.roleCodes, 'boss')
}

export function stationKey(station: UiTeamStationItem): string {
  return `${station.sourceAccount}:${station.stationId}`
}

export function resolveRoleSpec(code: string): RoleSpec {
  const normalized = code.toLowerCase()
  return TEAM_ROLE_SPECS.find((role) => role.code === normalized) ?? fallbackRole
}

export function resolvePrimaryRoleCode(member: UiTeamMember): string {
  if (member.isBoss) {
    return 'boss'
  }
  return (
    TEAM_ROLE_SPECS.find(({ code }) => hasRole(member.roleCodes, code))?.code ??
    member.roleCodes.at(0) ??
    ''
  )
}

export function resolveMemberAvatarText(displayName: string, username: string): string {
  return (
    Array.from(displayName.trim()).slice(-2).join('') ||
    username.trim().slice(0, 2).toUpperCase() ||
    '员'
  )
}

export function buildScopeDisplay(
  member: UiTeamMember,
  stationCityMap: ReadonlyMap<string, string>
): {
  isCompany: boolean
  summary: string
  detailTitle: string
} {
  if (member.stationScopeMode === 'company') {
    return { isCompany: true, summary: '全公司', detailTitle: '可查看全公司经营数据' }
  }
  if (member.stations.length === 0) {
    return { isCompany: false, summary: '未分配站点', detailTitle: '暂未指定管辖站点' }
  }
  const names = member.stations.map((station) => station.stationName || `站点 ${station.stationId}`)
  const detailTitle = names.join('、')
  const first = member.stations.at(0)
  const hint = (first && stationCityMap.get(stationKey(first))) || names.at(0)
  return {
    isCompany: false,
    summary: names.length <= 2 ? detailTitle : `指定 ${names.length} 个站点（${hint}等）`,
    detailTitle
  }
}

export function buildStationCityMap(
  tree: UiTeamMembersOverview['stationTree']
): Map<string, string> {
  const result = new Map<string, string>()
  for (const line of tree) {
    for (const { city, stations } of line.cities) {
      for (const station of stations) {
        result.set(stationKey(station), city)
      }
    }
  }
  return result
}

export function computeTeamOverviewStats(members: UiTeamMember[]) {
  const active = members.filter((member) => member.isActive)
  const companyScopeCount = active.filter((member) => member.stationScopeMode === 'company').length
  const primaryRoles = active.map(resolvePrimaryRoleCode)
  return {
    total: members.length,
    activeCount: active.length,
    pendingPasswordCount: active.filter((member) => member.mustChangePassword === true).length,
    disabledCount: members.length - active.length,
    companyScopeCount,
    isolatedScopeCount: active.length - companyScopeCount,
    roleDistribution: TEAM_ROLE_SPECS.flatMap(({ code, label, barClass, dotClass }) => {
      const count = primaryRoles.filter((role) => role === code).length
      return count > 0
        ? [{ code, label, count, percent: (count / active.length) * 100, barClass, dotClass }]
        : []
    })
  }
}

export type TeamMemberFilters = {
  status: 'all' | 'active' | 'disabled'
  roleCode: string
  query: string
}

export function filterTeamMembers(
  members: UiTeamMember[],
  { status, roleCode, query }: TeamMemberFilters,
  stationCityMap: ReadonlyMap<string, string>
): UiTeamMember[] {
  const keyword = query.trim().toLowerCase()
  return members.filter((member) => {
    if (status !== 'all' && member.isActive !== (status === 'active')) {
      return false
    }
    if (
      roleCode !== 'all' &&
      !(roleCode.toLowerCase() === 'boss'
        ? isBossMember(member)
        : hasRole(member.roleCodes, roleCode))
    ) {
      return false
    }
    if (!keyword) {
      return true
    }
    const roleNames = member.roleCodes.map((code) => resolveRoleSpec(code).label)
    if (member.isBoss) {
      roleNames.push('老板')
    }
    return (
      [member.displayName, member.username, ...roleNames].some((value) =>
        value.toLowerCase().includes(keyword)
      ) ||
      member.stations.some((station) =>
        [
          station.stationName || `站点 ${station.stationId}`,
          stationCityMap.get(stationKey(station)) ?? ''
        ].some((value) => value.toLowerCase().includes(keyword))
      )
    )
  })
}
