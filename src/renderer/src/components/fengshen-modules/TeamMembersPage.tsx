import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  createFengshenTeamMember,
  fetchFengshenTeamMembersOverview,
  resetFengshenTeamMemberPassword,
  setFengshenTeamMemberStatus,
  updateFengshenTeamMember
} from './fengshen-rpc-client'
import {
  readStoredManagedUserSummary,
  sanitizeUiErrorMessage,
  type UiTeamMember,
  type UiTeamMemberCreateInput,
  type UiTeamMembersOverview,
  type UiTeamStationItem
} from './types'

const button = 'rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-45'
const primary = 'rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-45'
const inputClass = 'w-full rounded-lg border border-stone-200 px-3 py-2 read-only:bg-stone-100'
const chip = 'inline-block rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700'
const warning = 'rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900'
const loadError = '暂时无法读取团队账号，请刷新后重试。'
const saveError = '操作未完成，请稍后重试。'
const scopeName = (member: UiTeamMember): string =>
  member.stationScopeMode === 'company' ? '全公司' : `指定 ${member.stations.length} 个站点`
const stationKey = (station: UiTeamStationItem): string => `${station.sourceAccount}:${station.stationId}`
const hasRole = (codes: string[], role: string): boolean => codes.some((code) => code.toLowerCase() === role)
const isBossMember = (member: UiTeamMember): boolean => member.isBoss || hasRole(member.roleCodes, 'boss')

function TeamDialog({ title, onClose, busy = false, children }: {
  title: string
  onClose: () => void
  busy?: boolean
  children: ReactNode
}): React.JSX.Element {
  const heading = useId()
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    panel.current?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus()
      }
    }
  }, [])
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!busy) {
          onClose()
        }
      }
      if (event.key === 'Tab' && panel.current) {
        const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled)'
        ))
        const first = focusable.at(0)
        const last = focusable.at(-1)
        const active = document.activeElement
        if (!first || !last) {
          event.preventDefault()
          panel.current.focus()
        } else if (!focusable.some((item) => item === active) || active === (event.shiftKey ? first : last)) {
          event.preventDefault()
          const next = event.shiftKey ? last : first
          next.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-stone-900/35 p-3 sm:p-6"
      onClick={(event) => { if (!busy && event.target === event.currentTarget) onClose() }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={heading} tabIndex={-1}
        className="max-h-full w-full max-w-xl overflow-y-auto rounded-2xl bg-[#FFFEFC] p-4 text-stone-900 shadow-xl outline-none sm:p-6">
        <h2 id={heading} className="mb-4 text-xl font-semibold">{title}</h2>
        {children}
      </div>
    </div>,
    document.body
  )
}

function StationPicker({ tree, selected, onChange }: {
  tree: UiTeamMembersOverview['stationTree']
  selected: UiTeamStationItem[]
  onChange: (next: UiTeamStationItem[]) => void
}): React.JSX.Element {
  const keys = new Set(selected.map(stationKey))
  function selectStations(stations: UiTeamStationItem[], checked: boolean): void {
    const next = new Map(selected.map((station) => [stationKey(station), station]))
    for (const station of stations) {
      if (checked) next.set(stationKey(station), station)
      else next.delete(stationKey(station))
    }
    onChange([...next.values()])
  }
  return (
    <section aria-label="选择管辖站点" className="space-y-2">
      <p className="text-sm font-medium">已选 {keys.size} 个站点</p>
      {!tree.some((line) => line.cities.some((city) => city.stations.length > 0)) ? (
        <p className="rounded-lg bg-stone-100 p-3 text-sm text-stone-700">当前暂无已同步的站点清单，可先创建账号，待数据同步后再来分配管辖站点</p>
      ) : tree.map((line) => (
        <section key={line.deliveryLine} className="space-y-2 rounded-lg border border-stone-200 p-3">
          <h3 className="text-sm font-semibold">{line.deliveryLine || '未分组配送线'}</h3>
          {line.cities.filter(({ stations }) => stations.length > 0).map(({ city, stations }) => {
            const all = stations.every((station) => keys.has(stationKey(station)))
            return (
              <div key={city} className="space-y-2 border-t border-stone-100 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm">{city || '未分组城市'}</h4>
                  <button type="button" className={button} onClick={() => selectStations(stations, !all)}>
                    {all ? '取消全选' : '全选'}
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {stations.map((station) => (
                    <label key={stationKey(station)} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={keys.has(stationKey(station))}
                        onChange={(event) => selectStations([station], event.target.checked)} />
                      <span className="break-all">{station.stationName || `站点 ${station.stationId}`}</span>
                    </label>
                  ))}
                </div>
              </div>
            )
          })}
        </section>
      ))}
    </section>
  )
}

function MemberForm({ member, overview, busy, error, onSubmit, onClose }: {
  member?: UiTeamMember
  overview: UiTeamMembersOverview
  busy: boolean
  error: string | null
  onSubmit: (input: UiTeamMemberCreateInput) => void
  onClose: () => void
}): React.JSX.Element {
  const [displayName, setDisplayName] = useState(member?.displayName ?? '')
  const [username, setUsername] = useState(member?.username ?? '')
  const [roleCodes, setRoleCodes] = useState(member?.roleCodes ?? [])
  const [mode, setMode] = useState(member?.stationScopeMode ?? 'company')
  const [stations, setStations] = useState(member?.stations ?? [])
  const needsStations = hasRole(roleCodes, 'station')
  const effectiveMode = needsStations ? 'stations' : mode
  const roleOptions = overview.roles.filter((role) => role.assignableByActor || member?.roleCodes.includes(role.code))
  const unlistedRoleLabels = member?.roleCodes.flatMap((code, index) =>
    roleOptions.some((role) => role.code === code) ? [] : [member.roleLabels[index] || '已分配岗位']
  ) ?? []
  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!busy && roleCodes.length > 0 && displayName.trim()) {
      onSubmit({ displayName: displayName.trim(), username: username.trim(), roleCodes,
        stationScopeMode: effectiveMode, stations: effectiveMode === 'stations' ? stations : [] })
    }
  }

  return (
    <TeamDialog title={member ? '编辑员工' : '新增员工'} busy={busy} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 text-sm">
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">员工姓名
              <input required maxLength={30} className={inputClass} value={displayName}
                onChange={(event) => setDisplayName(event.target.value)} />
            </label>
            <label className="space-y-1">登录账号
              <input required maxLength={40} pattern={member ? undefined : '[a-zA-Z][a-zA-Z0-9_.\\x2D]{2,39}'}
                title="以字母开头，填写 3～40 位字母、数字、点、下划线或短横线"
                className={inputClass} value={username} readOnly={Boolean(member)}
                autoComplete="off" onChange={(event) => setUsername(event.target.value)} />
            </label>
          </div>
          <fieldset>
            <legend className="mb-2 font-medium">岗位角色</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {roleOptions.map(({ code, label, assignableByActor }) => (
                <label key={code} className="flex items-center gap-2 rounded-lg border border-stone-200 p-2">
                  <input type="checkbox" checked={roleCodes.includes(code)} disabled={!assignableByActor}
                    onChange={(event) => {
                      const next = event.target.checked ? [...roleCodes, code] : roleCodes.filter((item) => item !== code)
                      setRoleCodes(next)
                      if (hasRole(next, 'station')) setMode('stations')
                    }} />
                  {label}{!assignableByActor && <small className="text-stone-600">不可更改</small>}
                </label>
              ))}
              {unlistedRoleLabels.map((label, index) => (
                <label key={`${label}-${index}`} className="flex items-center gap-2 rounded-lg border border-stone-200 p-2">
                  <input type="checkbox" checked disabled />{label}<small>不可更改</small>
                </label>
              ))}
            </div>
            {roleOptions.length === 0 && unlistedRoleLabels.length === 0 && <p>当前没有可分配的岗位。</p>}
          </fieldset>
          <fieldset>
            <legend className="mb-2 font-medium">管辖范围</legend>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <input type="radio" name="team-scope" checked={effectiveMode === 'company'}
                  disabled={needsStations} onChange={() => setMode('company')} />全公司数据
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="team-scope" checked={effectiveMode === 'stations'}
                  disabled={needsStations} onChange={() => setMode('stations')} />仅指定站点
              </label>
            </div>
            {needsStations && <p className="mt-2 text-stone-600">站长岗位默认仅可查看所管辖站点的数据</p>}
          </fieldset>
          {effectiveMode === 'stations' && <StationPicker tree={overview.stationTree} selected={stations} onChange={setStations} />}
        </fieldset>
        {error && <p role="alert" className={warning}>{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className={primary} disabled={busy || !displayName.trim() || roleCodes.length === 0}>
            {busy ? '正在保存…' : member ? '保存修改' : '创建账号'}
          </button>
        </div>
      </form>
    </TeamDialog>
  )
}

type Delivery = { displayName: string; username: string; tempPassword: string }

function PasswordDelivery({ delivery, onClose }: { delivery: Delivery; onClose: () => void }): React.JSX.Element {
  const [copyStatus, setCopyStatus] = useState('')
  const loginUrl = typeof window !== 'undefined' && window.location?.origin ? `${window.location.origin}/orca/` : '/orca/'
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText([
        `员工姓名：${delivery.displayName}`,
        `登录网址：${loginUrl}`,
        `登录账号：${delivery.username}`,
        `初始密码：${delivery.tempPassword}`,
        '请在首次登录后更改密码。'
      ].join('\n'))
      setCopyStatus('已复制')
    } catch {
      setCopyStatus('未能自动复制，请选中文字手动复制。')
    }
  }
  return (
    <TeamDialog title="交付初始密码" onClose={onClose}>
      <p className={warning}>初始密码仅显示这一次，关闭后无法再次查看，请立即复制发给员工</p>
      <dl className="my-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt>员工姓名</dt><dd>{delivery.displayName}</dd>
        <dt>登录网址</dt><dd className="break-all">{loginUrl}</dd>
        <dt>登录账号</dt><dd className="break-all">{delivery.username}</dd>
        <dt>初始密码</dt><dd className="select-all break-all font-mono font-bold">{delivery.tempPassword}</dd>
      </dl>
      <p role="status" className="text-sm text-stone-600">{copyStatus}</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className={button} onClick={() => void copy()}>一键复制交付文案</button>
        <button type="button" className={primary} onClick={onClose}>我已保存并关闭</button>
      </div>
    </TeamDialog>
  )
}

type Editor = { kind: 'create' } | { kind: 'edit'; member: UiTeamMember }
type Confirmation = { kind: 'reset' | 'status'; member: UiTeamMember }

export default function TeamMembersPage(): React.JSX.Element {
  const [user] = useState(readStoredManagedUserSummary)
  const [overview, setOverview] = useState<UiTeamMembersOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailure, setLoadFailure] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Editor | Confirmation | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [delivery, setDelivery] = useState<Delivery | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const loadVersion = useRef(0)
  const reload = useCallback(async () => {
    const version = ++loadVersion.current
    setLoading(true)
    setLoadFailure(null)
    try {
      const result = await fetchFengshenTeamMembersOverview()
      if (version === loadVersion.current) setOverview(result)
    } catch (error) {
      if (version === loadVersion.current) setLoadFailure(sanitizeUiErrorMessage(error instanceof Error ? error.message : '', loadError))
    } finally {
      if (version === loadVersion.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    void reload()
    return () => { loadVersion.current += 1 }
  }, [reload])

  const members = overview?.members ?? []
  const active = members.filter((member) => member.isActive)
  const activeBosses = active.filter(isBossMember).length
  const isSelf = (member: UiTeamMember): boolean =>
    user.user_id ? member.userId === user.user_id : Boolean(user.username && member.username === user.username)
  const self = members.find(isSelf)
  const actorIsBoss = self ? isBossMember(self) : user.is_boss === true || user.role === 'owner' || hasRole(user.role_codes ?? [], 'boss')

  const closeDialog = useCallback(() => setDialog(null), [])
  const closeDelivery = useCallback(() => setDelivery(null), [])
  function openDialog(next: Editor | Confirmation): void {
    setDialogError(null)
    setDialog(next)
  }
  async function runMutation(current: Editor | Confirmation, input?: UiTeamMemberCreateInput): Promise<void> {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setDialogError(null)
    setNotice(null)
    try {
      let pending: true | undefined
      if (current.kind === 'create' && input) {
        const { tempPassword, accessSyncPending } = await createFengshenTeamMember(input)
        pending = accessSyncPending
        setDelivery({ displayName: input.displayName, username: input.username, tempPassword })
      } else if (current.kind === 'edit' && input) {
        const { member } = current
        const rolesChanged = input.roleCodes.length !== member.roleCodes.length ||
          input.roleCodes.some((code) => !member.roleCodes.includes(code))
        const result = await updateFengshenTeamMember(member.userId, {
          displayName: input.displayName,
          ...(rolesChanged ? { roleCodes: input.roleCodes } : {}),
          stationScopeMode: input.stationScopeMode,
          stations: input.stations
        })
        pending = result.accessSyncPending
      } else if (current.kind === 'reset') {
        const { member } = current
        const { tempPassword, accessSyncPending } = await resetFengshenTeamMemberPassword(member.userId)
        pending = accessSyncPending
        setDelivery({ displayName: member.displayName, username: member.username, tempPassword })
      } else if (current.kind === 'status') {
        const result = await setFengshenTeamMemberStatus(current.member.userId, !current.member.isActive)
        pending = result.accessSyncPending
      }
      setNotice(pending ? '已保存，账号权限稍后生效。' : '操作已完成。')
      closeDialog()
      void reload()
    } catch (error) {
      setDialogError(sanitizeUiErrorMessage(error instanceof Error ? error.message : '', saveError))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const editor = dialog?.kind === 'create' || dialog?.kind === 'edit' ? dialog : null
  const confirmation = dialog?.kind === 'reset' || dialog?.kind === 'status' ? dialog : null
  const confirmedAction = confirmation?.kind === 'reset' ? '重置密码' : confirmation?.member.isActive ? '停用' : '启用'
  return (
    <div className="flex-1 overflow-y-auto bg-[#FAF9F6] text-stone-900">
      <div inert={Boolean(dialog || delivery)} className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">团队账号</h1>
            <p className="mt-1 text-sm text-stone-600">为员工开通账号，分配岗位和可以查看的数据范围。</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={button} disabled={loading} onClick={() => void reload()}>刷新</button>
            <button type="button" className={primary} disabled={!overview || loading || Boolean(loadFailure)}
              onClick={() => openDialog({ kind: 'create' })}>新增员工</button>
          </div>
        </header>
        <dl className="grid grid-cols-3 gap-2 sm:gap-3">
          {[
            { label: '成员总数', count: members.length },
            { label: '在职人数', count: active.length },
            { label: '已停用', count: members.length - active.length }
          ].map(({ label, count }) => (
            <div key={label} className="rounded-xl border border-stone-200 bg-white p-3 sm:p-4">
              <dt className="text-sm text-stone-600">{label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">{overview ? count : '—'}</dd>
            </div>
          ))}
        </dl>
        {loading && <p role="status" className="text-sm text-stone-600">正在读取成员信息…</p>}
        {loadFailure && <p role="alert" className={warning}>{loadFailure}</p>}
        {notice && <p role="status" className="text-sm text-stone-700">{notice}</p>}
        {overview && (members.length === 0 ? <p className="text-sm text-stone-600">暂无成员。</p> : (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
            <table aria-label="团队成员" className="w-full min-w-[690px] text-left text-sm">
              <thead className="bg-stone-50 text-stone-600">
                <tr>{['姓名', '登录账号', '岗位角色', '管辖范围', '状态', '操作'].map((column) => (
                  <th scope="col" key={column} className="px-3 py-3 font-medium">{column}</th>
                ))}</tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const current = isSelf(member)
                  const boss = isBossMember(member)
                  const bossProtected = boss && !actorIsBoss ? '仅老板可操作老板账号。' : undefined
                  const statusBlocked = bossProtected ?? (member.isActive
                    ? current ? '不能停用当前账号。' : boss && activeBosses === 1 ? '至少保留一位在职老板。' : undefined
                    : undefined)
                  const locked = loading || Boolean(loadFailure)
                  return (
                    <tr key={member.userId} className="border-t border-stone-100 align-middle">
                      <td className="px-3 py-3 font-medium">
                        {member.displayName || '未填写姓名'}
                        <div className="flex flex-wrap gap-1">
                          {current && <span className={chip}>当前账号</span>}
                          {member.mustChangePassword && <span className={chip}>待改密</span>}
                        </div>
                      </td>
                      <td className="break-all px-3 py-3">{member.username}</td>
                      <td className="px-3 py-3"><div className="flex flex-wrap gap-1">
                        {member.roleLabels.map((label) => <span key={label} className={chip}>{label}</span>)}
                        {member.roleLabels.length === 0 && '未分配'}
                      </div></td>
                      <td className="whitespace-nowrap px-3 py-3">{scopeName(member)}</td>
                      <td className="whitespace-nowrap px-3 py-3"><span className={chip}>{member.isActive ? '在职' : '已停用'}</span></td>
                      <td className="px-3 py-3"><div className="flex flex-wrap gap-1">
                        <button type="button" className={button} disabled={locked || Boolean(bossProtected)}
                          title={bossProtected} onClick={() => openDialog({ kind: 'edit', member })}>编辑</button>
                        <button type="button" className={button} disabled={locked || Boolean(bossProtected)}
                          title={bossProtected} onClick={() => openDialog({ kind: 'reset', member })}>重置密码</button>
                        <button type="button" className={button} disabled={locked || Boolean(statusBlocked)}
                          title={statusBlocked} onClick={() => openDialog({ kind: 'status', member })}>
                          {member.isActive ? '停用' : '启用'}
                        </button>
                      </div></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      {editor && overview && <MemberForm member={editor.kind === 'edit' ? editor.member : undefined}
        overview={overview} busy={busy} error={dialogError} onClose={closeDialog}
        onSubmit={(input) => void runMutation(editor, input)} />}
      {confirmation && (
        <TeamDialog title={`确认${confirmedAction}`} busy={busy} onClose={closeDialog}>
          <p className="mb-3 text-sm">确定要{confirmedAction}「{confirmation.member.displayName || confirmation.member.username}」吗？</p>
          {confirmation.kind === 'reset' && <p className="mb-3 text-sm text-stone-600">旧密码将失效，请把新的初始密码交给员工。</p>}
          {confirmation.kind === 'status' && confirmation.member.isActive && <p className="mb-3 text-sm text-stone-600">停用后，该员工将无法登录。</p>}
          {dialogError && <p role="alert" className={warning}>{dialogError}</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className={button} disabled={busy} onClick={closeDialog}>取消</button>
            <button type="button" className={primary} disabled={busy} onClick={() => void runMutation(confirmation)}>
              {busy ? '正在处理…' : `确认${confirmedAction}`}
            </button>
          </div>
        </TeamDialog>
      )}
      {delivery && <PasswordDelivery delivery={delivery} onClose={closeDelivery} />}
    </div>
  )
}
