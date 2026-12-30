import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, UserPlus } from 'lucide-react'
import {
  createFengshenTeamMember,
  fetchFengshenTeamMembersOverview,
  resetFengshenTeamMemberPassword,
  setFengshenTeamMemberStatus,
  updateFengshenTeamMember
} from './fengshen-rpc-client'
import TeamMemberDrawer from './TeamMemberDrawer'
import type { TeamMemberDrawerProps } from './TeamMemberDrawer'
import { TeamFilters, TeamMemberList } from './TeamMemberListSection'
import TeamMembersConfirmModal, {
  teamButtonClass,
  teamPrimaryClass,
  teamWarningClass
} from './TeamMembersConfirmModal'
import type { TeamMembersConfirmation } from './TeamMembersConfirmModal'
import TeamMembersOverviewCard from './TeamMembersOverviewCard'
import {
  buildStationCityMap,
  computeTeamOverviewStats,
  filterTeamMembers,
  hasRole,
  isBossMember,
  resolveTeamErrorMessage
} from './team-members-model'
import type { TeamMemberFilters } from './team-members-model'
import { readStoredManagedUserSummary } from './types'
import type { UiTeamMember, UiTeamMemberCreateInput, UiTeamMembersOverview } from './types'

type DrawerMode = TeamMemberDrawerProps['mode']
type MemberDialog = DrawerMode | TeamMembersConfirmation
type Mutation = Exclude<MemberDialog, { kind: 'delivery' }>

const defaultFilters: TeamMemberFilters = { status: 'all', roleCode: 'all', query: '' }

export default function TeamMembersPage(): React.JSX.Element {
  const [user] = useState(readStoredManagedUserSummary)
  const [overview, setOverview] = useState<UiTeamMembersOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailure, setLoadFailure] = useState<string | null>(null)
  const [filters, setFilters] = useState(defaultFilters)
  const [notice, setNotice] = useState<{ message: string } | null>(null)
  const [dialog, setDialog] = useState<MemberDialog | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const loadVersion = useRef(0)
  const dialogTrigger = useRef<HTMLButtonElement>(null)
  const pageTitle = useRef<HTMLHeadingElement>(null)
  const reload = useCallback(async () => {
    const version = ++loadVersion.current
    setLoading(true)
    setLoadFailure(null)
    try {
      const result = await fetchFengshenTeamMembersOverview()
      if (version === loadVersion.current) {
        setOverview(result)
      }
    } catch (error) {
      if (version === loadVersion.current) {
        setLoadFailure(resolveTeamErrorMessage(error, '暂时无法读取团队账号，请刷新后重试。'))
      }
    } finally {
      if (version === loadVersion.current) {
        setLoading(false)
      }
    }
  }, [])
  useEffect(() => {
    void reload()
    return () => {
      loadVersion.current += 1
    }
  }, [reload])
  useEffect(() => {
    if (!notice) {
      return
    }
    const timeout = window.setTimeout(() => setNotice(null), 3500)
    return () => window.clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    const trigger = dialogTrigger.current
    if (dialog || !trigger) {
      return
    }
    dialogTrigger.current = null
    if (trigger.isConnected && !trigger.disabled) {
      trigger.focus()
    }
    if (document.activeElement !== trigger) {
      pageTitle.current?.focus()
    }
  }, [dialog])

  const stats = useMemo(() => computeTeamOverviewStats(overview?.members ?? []), [overview])
  const stationCityMap = useMemo(() => buildStationCityMap(overview?.stationTree ?? []), [overview])
  const visibleMembers = useMemo(
    () => filterTeamMembers(overview?.members ?? [], filters, stationCityMap),
    [overview, filters, stationCityMap]
  )
  const isSelf = (member: UiTeamMember): boolean =>
    user.user_id
      ? member.userId === user.user_id
      : Boolean(user.username && member.username === user.username)
  const self = overview?.members.find(isSelf)
  const actorIsBoss = self
    ? isBossMember(self)
    : user.is_boss === true || user.role === 'owner' || hasRole(user.role_codes ?? [], 'boss')
  const activeBosses =
    overview?.members.filter((member) => member.isActive && isBossMember(member)).length ?? 0
  const locked = loading || loadFailure !== null

  const closeDialog = useCallback(() => setDialog(null), [])
  function openDialog(next: Mutation, trigger: HTMLButtonElement): void {
    dialogTrigger.current = trigger
    setDialogError(null)
    setDialog(next)
  }
  async function runMutation(current: Mutation, input?: UiTeamMemberCreateInput): Promise<void> {
    if (inFlight.current || ((current.kind === 'create' || current.kind === 'edit') && !input)) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setDialogError(null)
    setNotice(null)
    try {
      let next: DrawerMode | null = null
      let pending: true | undefined
      let success = '修改已保存。'
      if (current.kind === 'create' && input) {
        const { tempPassword, accessSyncPending } = await createFengshenTeamMember(input)
        pending = accessSyncPending
        const { displayName, username } = input
        next = {
          kind: 'delivery',
          delivery: { displayName, username, tempPassword, reason: 'create' }
        }
        success = '员工账号已创建。'
      } else if (current.kind === 'edit' && input) {
        const { member } = current
        const rolesChanged =
          input.roleCodes.length !== member.roleCodes.length ||
          input.roleCodes.some((code) => !member.roleCodes.includes(code))
        const result = await updateFengshenTeamMember(member.userId, {
          displayName: input.displayName,
          ...(rolesChanged ? { roleCodes: input.roleCodes } : {}),
          stationScopeMode: input.stationScopeMode,
          stations: input.stations
        })
        pending = result.accessSyncPending
      } else if (current.kind === 'reset') {
        const { userId, displayName, username } = current.member
        const { tempPassword, accessSyncPending } = await resetFengshenTeamMemberPassword(userId)
        pending = accessSyncPending
        next = {
          kind: 'delivery',
          delivery: { displayName, username, tempPassword, reason: 'reset' }
        }
        success = '登录密码已重置。'
      } else if (current.kind === 'status') {
        const { userId, isActive } = current.member
        const result = await setFengshenTeamMemberStatus(userId, !isActive)
        pending = result.accessSyncPending
        success = isActive ? '员工账号已停用。' : '员工账号已启用。'
      }
      setDialog(next)
      setNotice({ message: pending ? '已保存，账号权限稍后生效。' : success })
      void reload()
    } catch (error) {
      setDialogError(resolveTeamErrorMessage(error, '操作未完成，请稍后重试。'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const dialogProps = { busy, error: dialogError, onClose: closeDialog }
  const confirmation =
    dialog && (dialog.kind === 'reset' || dialog.kind === 'status') ? dialog : null
  const drawer =
    dialog && (dialog.kind === 'create' || dialog.kind === 'edit' || dialog.kind === 'delivery')
      ? dialog
      : null
  return (
    <div className="min-w-0 flex-1 overflow-y-auto bg-[#FFFFFF] text-stone-900">
      <div inert={Boolean(dialog)} className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 ref={pageTitle} tabIndex={-1} className="text-2xl font-semibold">
              团队账号
            </h1>
            <p className="mt-1 text-sm text-stone-600">
              为员工开通账号并分配岗位，按公司、城市或站点隔离经营数据范围。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={teamButtonClass}
              disabled={loading}
              onClick={() => void reload()}
            >
              <RefreshCw aria-hidden="true" className={`size-4 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button
              type="button"
              className={teamPrimaryClass}
              disabled={!overview || locked}
              onClick={(event) => openDialog({ kind: 'create' }, event.currentTarget)}
            >
              <UserPlus aria-hidden="true" className="size-4" />
              新增员工
            </button>
          </div>
        </header>
        <TeamMembersOverviewCard stats={stats} loaded={overview !== null} />
        {loading && (
          <p role="status" className="text-sm text-stone-600">
            正在读取成员信息…
          </p>
        )}
        {loadFailure !== null && (
          <p role="alert" className={teamWarningClass}>
            {loadFailure}
          </p>
        )}
        {overview && (
          <>
            <TeamFilters filters={filters} stats={stats} onChange={setFilters} />
            <TeamMemberList
              members={visibleMembers}
              stationCityMap={stationCityMap}
              locked={locked}
              isSelf={isSelf}
              actorIsBoss={actorIsBoss}
              activeBosses={activeBosses}
              onOpen={openDialog}
              onReset={stats.total > 0 ? () => setFilters(defaultFilters) : undefined}
            />
          </>
        )}
      </div>
      {notice && (
        <p
          role="status"
          className="pointer-events-none fixed right-4 top-16 z-[70] max-w-[calc(100%_-_2rem)] rounded-xl border border-emerald-100 bg-white px-4 py-2.5 text-sm text-emerald-800 shadow-lg"
        >
          {notice.message}
        </p>
      )}
      {confirmation && (
        <TeamMembersConfirmModal
          {...dialogProps}
          confirmation={confirmation}
          onConfirm={() => void runMutation(confirmation)}
        />
      )}
      {drawer && (
        <TeamMemberDrawer
          {...dialogProps}
          mode={drawer}
          overview={overview}
          onSubmit={(input) => void (drawer.kind !== 'delivery' && runMutation(drawer, input))}
        />
      )}
    </div>
  )
}
