import { signHmacHeaders } from './internal-hmac-server'
import type { FengshenUserContext } from './types'

export class TeamMembersBridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message)
    this.name = 'TeamMembersBridgeError'
  }
}

export function isOpsReadonlyUser(user: FengshenUserContext): boolean {
  return (
    user.role.trim().toLowerCase() === 'ops_readonly' ||
    user.roleCodes.some((code) => code.trim().toLowerCase() === 'ops_readonly')
  )
}

export function canManageTeamMembersUser(user: FengshenUserContext): boolean {
  return (
    !isOpsReadonlyUser(user) &&
    (user.isBoss === true || user.role === 'owner' || user.canManageAccounts === true)
  )
}

export function buildAuthMeSummary(
  user: FengshenUserContext,
  extra?: { mustChangePassword?: boolean; tenantName?: string }
) {
  return {
    user_id: user.userId,
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role,
    role_codes: [...user.roleCodes],
    is_boss: user.isBoss === true,
    can_manage_accounts: canManageTeamMembersUser(user),
    is_superadmin: user.isSuperAdmin === true,
    ops_readonly: isOpsReadonlyUser(user),
    mustChangePassword: extra?.mustChangePassword ?? (user.mustChangePassword === true),
    scope_mode: user.scopeMode,
    ...(extra?.tenantName ? { tenantName: extra.tenantName } : {})
  }
}

export function requireTeamMembersManager(user: FengshenUserContext): void {
  if (!canManageTeamMembersUser(user)) {
    throw new TeamMembersBridgeError(
      'forbidden',
      '仅企业管理员或具备账号管理权限的成员可管理团队账号。',
      403
    )
  }
}

const roleError = '请至少选择一个有效的岗位角色。'
const stationError = '管辖站点配置无效，请重新勾选后再试。'
const denied = '当前账号无权操作该员工。'
const unavailable = '团队账号服务暂不可用，请稍后重试。'
const messages = new Map([
  ['invalid_display_name', '员工姓名格式不正确，请输入 1～30 个合规字符。'],
  ['invalid_username', '登录账号须以字母开头，3～40 位字母、数字或 ._ - 组合。'],
  ['duplicate_username', '该登录账号已被使用，请换一个账号名。'],
  ['invalid_role_codes', roleError],
  ['unknown_role', roleError],
  ['role_not_assignable', '当前账号无权分配所选岗位角色。'],
  ['invalid_station_scope_mode', stationError],
  ['invalid_stations', stationError],
  ['invalid_source_account', stationError],
  ['invalid_station_name', stationError],
  ['cannot_disable_self', '不能停用当前正在使用的登录账号。'],
  ['last_active_boss', '至少保留一位在职老板账号，无法停用或取消其老板身份。'],
  ['target_not_manageable', denied],
  ['actor_not_manageable', denied],
  ['tenant_mismatch', denied],
  ['shared_account', denied],
  ['team_request_denied', denied],
  ['member_state_changed', '成员信息刚刚被其他人更新，请刷新列表后重试。'],
  ['invalid_target_user_id', '未找到要操作的员工，请刷新列表后重试。'],
  ['invalid_is_active', '请选择要设置的员工状态。']
])

function requestError(code: unknown, status: number): TeamMembersBridgeError {
  const message = typeof code === 'string' ? messages.get(code) : undefined
  if (typeof code === 'string' && message) {
    return new TeamMembersBridgeError(code, message, status)
  }
  switch (status) {
    case 400:
      return new TeamMembersBridgeError('invalid_params', '填写的信息有误，请检查后重试。', status)
    case 403:
      return new TeamMembersBridgeError('forbidden', denied, status)
    case 409:
      return new TeamMembersBridgeError('conflict', '员工信息已有变动，请刷新列表后重试。', status)
    default:
      return new TeamMembersBridgeError('team_members_unavailable', unavailable, status)
  }
}

export type TeamMembersLoopbackOptions = {
  actor: FengshenUserContext
  authGateUrl: string
  hmacSecret: string
  fetchImpl?: typeof fetch
}

type Fields = Record<string, unknown>
const internalPath = '/internal/team-members'
const ownPasswordPath = '/internal/account/change-password'
const passwordControlRe = /[\p{Cc}\u2028\u2029]/u
const invalidNewPassword = '新密码长度须为 6～128 位，且不能包含换行或控制字符。'
const unchangedPassword = '新密码不能与当前密码相同。'
const inactiveActor = '当前账号已停用或无权操作，请联系管理员。'
const passwordStateChanged = '密码状态刚刚发生变更，请重新登录后再试。'
const accountMessages = new Map([
  ['invalid_current_password', '当前密码不正确，请重新输入。'],
  ['invalid_new_password', invalidNewPassword],
  ['password_unchanged', unchangedPassword],
  ['password_state_changed', passwordStateChanged],
  ['actor_inactive_or_unauthorized', inactiveActor]
])

function ownPasswordRequestError(code: unknown, status: number): TeamMembersBridgeError {
  const message = typeof code === 'string' ? accountMessages.get(code) : undefined
  if (typeof code === 'string' && message) {
    return new TeamMembersBridgeError(code, message, status)
  }
  switch (status) {
    case 400:
      return new TeamMembersBridgeError('invalid_params', '填写的密码有误，请检查后重试。', status)
    case 403:
      return new TeamMembersBridgeError('forbidden', inactiveActor, status)
    case 409:
      return new TeamMembersBridgeError('conflict', passwordStateChanged, status)
    default:
      return new TeamMembersBridgeError('account_unavailable', '修改密码失败，请稍后重试。', status)
  }
}

function record(value: unknown): Fields | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null
}

function isUserId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function requireTarget(value: unknown): number {
  if (!isUserId(value)) {
    throw requestError('invalid_target_user_id', 400)
  }
  return value
}

function invalidate(code: string): never {
  throw requestError(code, 400)
}

const unsafeText = /[\p{Cc}\u2028\u2029'"`;\\\u2018\u2019\u201c\u201d\uff02\uff07\uff1b\uff3c\uff40]/u
const loginPattern = /^[a-zA-Z][a-zA-Z0-9_.-]{2,39}$/

function safeText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    Array.from(value).length <= max &&
    !unsafeText.test(value)
  )
}

function numericId(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  return typeof text === 'string' && text.length > 0 && !/[^0-9]/.test(text) ? text : null
}

function validateInput(input: unknown, create: boolean): Fields {
  const fields = record(input)
  if (!fields) {
    invalidate('invalid_params')
  }
  const safe: Fields = {}
  if (create || fields.displayName !== undefined) {
    if (!safeText(fields.displayName, 30)) {
      invalidate('invalid_display_name')
    }
    safe.displayName = fields.displayName.trim()
  }
  if (create) {
    const username = fields.username
    if (typeof username !== 'string' || !loginPattern.test(username) || /\s/.test(username)) {
      invalidate('invalid_username')
    }
    safe.username = username
  }
  if (create || fields.roleCodes !== undefined) {
    const codes = fields.roleCodes
    if (
      !Array.isArray(codes) ||
      codes.length === 0 ||
      Array.from(codes).some((code) => typeof code !== 'string' || !code.trim())
    ) {
      invalidate('invalid_role_codes')
    }
    safe.roleCodes = [...new Set(codes.map((code: string) => code.trim()))]
  }
  if (create || fields.stationScopeMode !== undefined) {
    const mode = fields.stationScopeMode
    if (mode !== 'company' && mode !== 'stations') {
      invalidate('invalid_station_scope_mode')
    }
    safe.stationScopeMode = mode
  }
  if (create || fields.stations !== undefined) {
    if (!Array.isArray(fields.stations)) {
      invalidate('invalid_stations')
    }
    safe.stations = Array.from(fields.stations, (value: unknown) => {
      const station = record(value)
      const sourceAccount = numericId(station?.sourceAccount)
      const stationId = numericId(station?.stationId)
      if (!station || stationId === null) {
        invalidate('invalid_stations')
      }
      if (sourceAccount === null) {
        invalidate('invalid_source_account')
      }
      const { stationName } = station
      if (stationName === undefined) {
        return { sourceAccount, stationId }
      }
      if (stationName !== '' && !safeText(stationName, 120)) {
        invalidate('invalid_station_name')
      }
      return { sourceAccount, stationId, stationName: stationName.trim() }
    })
  }
  return safe
}

async function request(
  options: TeamMembersLoopbackOptions,
  path: string,
  fields?: Fields
): Promise<Fields> {
  const { authGateUrl, hmacSecret, actor } = options
  const toError = path === ownPasswordPath ? ownPasswordRequestError : requestError
  const address = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/.exec(authGateUrl)
  if (!address || address[0] !== authGateUrl || Number(address[1]) > 65535 || !hmacSecret.trim()) {
    throw toError(undefined, 503)
  }
  const identity = { tenant_id: actor.tenantId, tenant_slug: actor.tenantSlug, user_id: actor.userId }
  const method = fields === undefined ? 'GET' : 'POST'
  let response: Response
  let data: Fields | null
  try {
    const url = new URL(path, authGateUrl)
    if (method === 'GET') {
      url.search = new URLSearchParams({ ...identity, user_id: String(identity.user_id) }).toString()
    }
    const body = fields === undefined
      ? Buffer.alloc(0)
      : Buffer.from(JSON.stringify({ ...fields, ...identity }))
    const headers = new Headers(signHmacHeaders(hmacSecret, method, `${path}${url.search}`, body))
    if (fields !== undefined) {
      headers.set('content-type', 'application/json')
    }
    response = await (options.fetchImpl ?? fetch)(url.toString(), {
      method,
      headers,
      ...(fields !== undefined ? { body: body.toString('utf8') } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    data = await response.json().then(record, () => null)
  } catch {
    throw toError(undefined, 503)
  }
  if (!response.ok || data?.ok !== true) {
    throw toError(data?.code ?? data?.error, response.ok ? 503 : response.status)
  }
  return data
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function rows<T>(value: unknown, project: (row: Fields) => T | null): T[] {
  return Array.isArray(value)
    ? value.flatMap((item: unknown) => {
        const row = record(item)
        const result = row ? project(row) : null
        return result === null ? [] : [result]
      })
    : []
}

function projectStation(row: Fields) {
  const sourceAccount = numericId(row.sourceAccount)
  const stationId = numericId(row.stationId)
  if (sourceAccount === null || stationId === null) {
    return null
  }
  const stationName = text(row.stationName)
  return { sourceAccount, stationId, ...(stationName ? { stationName } : {}) }
}

function projectOverview(data: Fields) {
  return {
    ok: true as const,
    members: rows(data.members, (row) =>
      isUserId(row.userId)
        ? {
            userId: row.userId,
            username: text(row.username),
            displayName: text(row.displayName),
            roleCodes: strings(row.roleCodes),
            roleLabels: strings(row.roleLabels),
            isBoss: row.isBoss === true,
            isActive: row.isActive === true,
            stationScopeMode: row.stationScopeMode === 'company' ? 'company' : 'stations',
            stations: rows(row.stations, projectStation),
            lastLoginAt: typeof row.lastLoginAt === 'string' ? row.lastLoginAt : null,
            mustChangePassword: row.mustChangePassword === true
          }
        : null
    ),
    roles: rows(data.roles, (row) => {
      const code = text(row.code ?? row.roleCode)
      const label = text(row.name ?? row.label ?? row.roleLabel)
      return code && label ? { code, label, assignableByActor: row.assignableByActor === true } : null
    }),
    activeSourceAccounts: Array.isArray(data.activeSourceAccounts)
      ? data.activeSourceAccounts.flatMap((value: unknown): (string | { sourceAccount: string })[] => {
          const row = record(value)
          const sourceAccount = numericId(row ? row.sourceAccount : value)
          return sourceAccount === null ? [] : [row ? { sourceAccount } : sourceAccount]
        })
      : [],
    stationTree: rows(data.stationTree, (line) => ({
      deliveryLine: text(line.deliveryLine ?? line.deliveryLineName),
      cities: rows(line.cities, (city) => ({
        city: text(city.city ?? city.cityName),
        stations: rows(city.stations, projectStation)
      }))
    }))
  }
}

function projectMutation(data: Fields) {
  if (!isUserId(data.userId)) {
    throw requestError(undefined, 503)
  }
  return {
    ok: true as const,
    userId: data.userId,
    ...(data.accessSyncPending === true ? { accessSyncPending: true as const } : {})
  }
}

function projectPassword(data: Fields) {
  const tempPassword = data.tempPassword
  if (typeof tempPassword !== 'string' || !tempPassword.trim()) {
    throw requestError(undefined, 503)
  }
  return { ...projectMutation(data), tempPassword }
}

function validateOwnPasswords(currentPassword: unknown, newPassword: unknown) {
  if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
    throw new TeamMembersBridgeError('invalid_current_password', '请输入当前密码。', 400)
  }
  const length = typeof newPassword === 'string' ? Array.from(newPassword).length : 0
  if (
    typeof newPassword !== 'string' ||
    length < 6 ||
    length > 128 ||
    passwordControlRe.test(newPassword)
  ) {
    throw ownPasswordRequestError('invalid_new_password', 400)
  }
  if (newPassword === currentPassword) {
    throw ownPasswordRequestError('password_unchanged', 400)
  }
  return { currentPassword, newPassword }
}

export function validateOwnPasswordRpcParams(actor: FengshenUserContext, params: unknown) {
  const fields = record(params) ?? {}
  if (
    ['targetUserId', 'target_user_id'].some(
      (key) => Object.hasOwn(fields, key) && fields[key] !== actor.userId
    )
  ) {
    throw new TeamMembersBridgeError('forbidden', '仅允许修改本人密码。', 403)
  }
  return validateOwnPasswords(fields.currentPassword, fields.newPassword)
}

export async function changeOwnPasswordLoopback(
  options: TeamMembersLoopbackOptions & { currentPassword: unknown; newPassword: unknown }
) {
  const { actor, currentPassword, newPassword } = options
  if (
    !isUserId(actor.userId) ||
    typeof actor.tenantId !== 'string' ||
    !actor.tenantId.trim() ||
    typeof actor.tenantSlug !== 'string' ||
    !actor.tenantSlug.trim()
  ) {
    throw ownPasswordRequestError('actor_inactive_or_unauthorized', 403)
  }
  const passwords = validateOwnPasswords(currentPassword, newPassword)
  const data = await request(options, ownPasswordPath, passwords)
  return {
    ok: true as const,
    reloginRequired: true as const,
    ...(data.accessSyncPending === true ? { accessSyncPending: true as const } : {})
  }
}

export async function fetchTeamMembersOverviewLoopback(options: TeamMembersLoopbackOptions) {
  requireTeamMembersManager(options.actor)
  return projectOverview(await request(options, `${internalPath}/overview`))
}

export async function createTeamMemberLoopback(options: TeamMembersLoopbackOptions & { input: unknown }) {
  requireTeamMembersManager(options.actor)
  return projectPassword(await request(options, `${internalPath}/create`, validateInput(options.input, true)))
}

export async function updateTeamMemberLoopback(
  options: TeamMembersLoopbackOptions & { targetUserId: unknown; input: unknown }
) {
  requireTeamMembersManager(options.actor)
  const target = requireTarget(options.targetUserId)
  return projectMutation(await request(options, `${internalPath}/${target}/update`, validateInput(options.input, false)))
}

export async function setTeamMemberStatusLoopback(
  options: TeamMembersLoopbackOptions & { targetUserId: unknown; isActive: unknown }
) {
  requireTeamMembersManager(options.actor)
  const target = requireTarget(options.targetUserId)
  if (typeof options.isActive !== 'boolean') {
    invalidate('invalid_is_active')
  }
  return projectMutation(await request(options, `${internalPath}/${target}/status`, { isActive: options.isActive }))
}

export async function resetTeamMemberPasswordLoopback(
  options: TeamMembersLoopbackOptions & { targetUserId: unknown }
) {
  requireTeamMembersManager(options.actor)
  const target = requireTarget(options.targetUserId)
  return projectPassword(await request(options, `${internalPath}/${target}/reset-password`, {}))
}
