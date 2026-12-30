import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, X } from 'lucide-react'
import {
  TeamModalSurface,
  teamButtonClass,
  teamPrimaryClass,
  teamWarningClass
} from './TeamMembersConfirmModal'
import { PasswordDelivery, StationScopePicker } from './TeamStationAndPasswordParts'
import type { PasswordDeliveryInfo } from './TeamStationAndPasswordParts'
import { TEAM_ROLE_SPECS, hasRole, resolveRoleSpec } from './team-members-model'
import type { UiTeamMember, UiTeamMemberCreateInput, UiTeamMembersOverview } from './types'

export type { PasswordDeliveryInfo } from './TeamStationAndPasswordParts'

export type TeamMemberDrawerProps = {
  mode:
    | { kind: 'create' }
    | { kind: 'edit'; member: UiTeamMember }
    | { kind: 'delivery'; delivery: PasswordDeliveryInfo }
  overview: UiTeamMembersOverview | null
  busy: boolean
  error: string | null
  onSubmit: (input: UiTeamMemberCreateInput) => void
  onClose: () => void
}

const inputClass =
  'mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 font-normal read-only:bg-stone-100'
const optionClass =
  'flex items-start gap-2 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-orange-200'
const optionClassName = (checked: boolean): string =>
  `${optionClass} ${checked ? 'border-[#EA580C] bg-[#FFF8F4]' : 'border-stone-200 bg-white'}`

type MemberFormProps = Omit<TeamMemberDrawerProps, 'mode'> & { member: UiTeamMember | undefined }

function MemberForm(props: MemberFormProps): React.JSX.Element {
  const { member, overview, busy, error, onSubmit, onClose } = props
  const roleGroup = useId()
  const scopeGroup = useId()
  const accountHint = useId()
  const roleOptions = TEAM_ROLE_SPECS.flatMap((spec) => {
    const role = overview?.roles.find(
      ({ code, assignableByActor }) =>
        assignableByActor === true && code.toLowerCase() === spec.code
    )
    return role ? [{ spec, code: role.code }] : []
  })
  const originalRoles = member?.roleCodes ?? []
  const lockedRoleCodes = originalRoles.filter(
    (code) => !roleOptions.some(({ spec }) => code.toLowerCase() === spec.code)
  )
  const firstSelected = roleOptions.find(({ code }) => hasRole(originalRoles, code))?.code ?? ''
  const [selectedRole, setSelectedRole] = useState(firstSelected)
  const [displayName, setDisplayName] = useState(member?.displayName ?? '')
  const [username, setUsername] = useState(member?.username ?? '')
  const [mode, setMode] = useState(member?.stationScopeMode ?? 'company')
  const [stations, setStations] = useState(member?.stations ?? [])
  function rolesFor(code: string): string[] {
    if (code === firstSelected) {
      return originalRoles
    }
    return code ? [...lockedRoleCodes, code] : lockedRoleCodes
  }
  const roleCodes = rolesFor(selectedRole)
  const needsStations = hasRole(roleCodes, 'station')
  const effectiveMode = needsStations ? 'stations' : mode
  function chooseRole(code: string): void {
    setSelectedRole(code)
    if (hasRole(rolesFor(code), 'station')) {
      setMode('stations')
    } else if (needsStations && stations.length === 0) {
      setMode('company')
    } else if (needsStations) {
      setMode('stations')
    }
  }
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (busy || !displayName.trim() || !username.trim() || roleCodes.length === 0) {
      return
    }
    onSubmit({
      displayName: displayName.trim(),
      username: username.trim(),
      roleCodes,
      stationScopeMode: effectiveMode,
      stations: effectiveMode === 'stations' ? stations : []
    })
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col text-sm">
      <div className="flex-1 overflow-y-auto px-5 py-4">
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 font-medium">
              员工姓名
              <input
                required
                maxLength={30}
                className={inputClass}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </label>
            <div className="min-w-0">
              <label className="font-medium">
                登录账号
                <input
                  required
                  maxLength={40}
                  pattern={member ? undefined : '[a-zA-Z][a-zA-Z0-9_.\\x2D]{2,39}'}
                  aria-describedby={accountHint}
                  className={inputClass}
                  value={username}
                  readOnly={Boolean(member)}
                  autoComplete="off"
                  onInvalid={(event) => {
                    const input = event.currentTarget
                    input.setCustomValidity(
                      input.validity.valueMissing
                        ? '请填写登录账号。'
                        : '登录账号格式不正确，请按下方提示填写。'
                    )
                  }}
                  onChange={(event) => {
                    event.currentTarget.setCustomValidity('')
                    setUsername(event.currentTarget.value)
                  }}
                />
              </label>
              <p id={accountHint} className="mt-1 text-xs leading-relaxed text-stone-600">
                {member
                  ? '登录账号不可修改。'
                  : '以字母开头，填写 3～40 位字母、数字、点、下划线或短横线。'}
              </p>
            </div>
          </div>
          <fieldset className="min-w-0">
            <legend className="mb-2 font-semibold">岗位角色</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {roleOptions.map(({ code, spec }) => {
                const checked = selectedRole === code
                const descriptionId = `${roleGroup}-${spec.code}`
                return (
                  <label key={code} className={`${optionClassName(checked)} cursor-pointer`}>
                    <input
                      type="radio"
                      name={roleGroup}
                      className="sr-only"
                      aria-label={spec.label}
                      aria-describedby={descriptionId}
                      checked={checked}
                      onChange={() => chooseRole(code)}
                    />
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${spec.dotClass}`}
                    />
                    <span className="flex-1">
                      <span className="block font-semibold">{spec.label}</span>
                      <span
                        id={descriptionId}
                        className="mt-1 block text-xs leading-relaxed text-stone-600"
                      >
                        {spec.description}
                      </span>
                    </span>
                    {checked && (
                      <Check aria-hidden="true" className="size-4 shrink-0 text-[#C2410C]" />
                    )}
                  </label>
                )
              })}
              {lockedRoleCodes.map((code) => {
                const spec = resolveRoleSpec(code)
                return (
                  <div key={code} className={`${optionClass} bg-stone-50 border-stone-200`}>
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${spec.dotClass}`}
                    />
                    <div>
                      <span className="font-semibold">{spec.label}</span>
                      <p className="mt-1 text-xs text-stone-600">已绑定 · 不可更改</p>
                    </div>
                  </div>
                )
              })}
            </div>
            {roleOptions.length === 0 && lockedRoleCodes.length === 0 && (
              <p>当前没有可分配的岗位。</p>
            )}
          </fieldset>
          <StationScopePicker
            name={scopeGroup}
            mode={effectiveMode}
            needsStations={needsStations}
            optionClassName={optionClassName}
            onModeChange={setMode}
            tree={overview?.stationTree ?? []}
            selected={stations}
            onChange={setStations}
          />
        </fieldset>
        {error && (
          <p role="alert" className={`mt-4 ${teamWarningClass}`}>
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-stone-100 bg-white px-5 py-3">
        <button type="button" className={teamButtonClass} disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          type="submit"
          className={teamPrimaryClass}
          disabled={busy || !displayName.trim() || roleCodes.length === 0}
        >
          {busy ? '正在保存…' : member ? '保存修改' : '创建账号'}
        </button>
      </div>
    </form>
  )
}

export default function TeamMemberDrawer({
  mode,
  overview,
  busy,
  error,
  onSubmit,
  onClose
}: TeamMemberDrawerProps): React.JSX.Element {
  const id = useId()
  const heading = `${id}-${mode.kind}`
  const title =
    mode.kind === 'delivery' ? '初始密码已生成' : mode.kind === 'edit' ? '编辑员工' : '新增员工'
  return (
    <TeamModalSurface placement="side" heading={heading} busy={busy} onClose={onClose}>
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-100 px-5 py-4">
        <div>
          <h2 id={heading} className="text-lg font-semibold">
            {title}
          </h2>
          {mode.kind !== 'delivery' && (
            <p className="mt-1 text-sm text-stone-600">
              填写员工资料，设置岗位和可查看的数据范围。
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="关闭"
          className="rounded-lg p-2 text-stone-600 hover:bg-stone-100 disabled:opacity-45"
          disabled={busy}
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </header>
      {mode.kind === 'delivery' ? (
        <PasswordDelivery delivery={mode.delivery} onClose={onClose} />
      ) : (
        <MemberForm
          member={mode.kind === 'edit' ? mode.member : undefined}
          overview={overview}
          busy={busy}
          error={error}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      )}
    </TeamModalSurface>
  )
}
