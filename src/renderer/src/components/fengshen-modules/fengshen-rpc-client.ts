import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import {
  readStoredWebRuntimeEnvironment,
  type StoredWebRuntimeEnvironment
} from '@/web/pairing/web-runtime-environment'
import { isWebRuntimeUnauthorizedError } from '@/web/runtime/client/web-runtime-client-error'
import {
  DEFAULT_MANAGED_AUTH_EXPIRED_NOTICE,
  MANAGED_AUTH_NOTICE_STORAGE_KEY,
  getClientForEnvironment,
  removeActiveRuntimeEnvironment,
  triggerManagedAuthExpiredLogout,
  webRuntimeState
} from '@/web/runtime/client/web-runtime-session'
import { syncManagedWebDocumentTitle } from '@/web/pwa/managed-web-pwa'
import {
  sanitizeUiErrorMessage,
  type ManagedUserSummary,
  type UiChangePasswordInput,
  type UiChangePasswordResult,
  type UiTeamMemberCreateInput,
  type UiTeamMemberMutationResult,
  type UiTeamMemberPasswordResult,
  type UiTeamMembersOverview,
  type UiTeamMemberUpdateInput
} from './types'
import { clearStoredManagedUserSummary } from './types-helpers'

export function fetchFengshenAuthMe(): Promise<ManagedUserSummary> {
  return callFengshenRpc('fengshen.auth.me')
}

export function changeFengshenOwnPassword(
  input: UiChangePasswordInput
): Promise<UiChangePasswordResult> {
  return callFengshenRpc('fengshen.account.changePassword', input)
}

export function fetchFengshenTeamMembersOverview(): Promise<UiTeamMembersOverview> {
  return callFengshenRpc('fengshen.teamMembers.overview')
}

export function createFengshenTeamMember(
  input: UiTeamMemberCreateInput
): Promise<UiTeamMemberPasswordResult> {
  return callFengshenRpc('fengshen.teamMembers.create', input)
}

export function updateFengshenTeamMember(
  targetUserId: number,
  input: UiTeamMemberUpdateInput
): Promise<UiTeamMemberMutationResult> {
  return callFengshenRpc('fengshen.teamMembers.update', { ...input, targetUserId })
}

export function setFengshenTeamMemberStatus(
  targetUserId: number,
  isActive: boolean
): Promise<UiTeamMemberMutationResult> {
  return callFengshenRpc('fengshen.teamMembers.setStatus', { targetUserId, isActive })
}

export function resetFengshenTeamMemberPassword(
  targetUserId: number
): Promise<UiTeamMemberPasswordResult> {
  return callFengshenRpc('fengshen.teamMembers.resetPassword', { targetUserId })
}

export type UiCollectionOverallStatus =
  | 'normal'
  | 'collecting'
  | 'paused_login_expired'
  | 'paused_company_mismatch'
  | 'locked'
  | 'disabled'
  | 'unknown'

export type UiCollectionMode = 'cloud' | 'local_extension'

export type UiCollectionSuggestedAction =
  | 'relogin_required'
  | 'company_mismatch'
  | 'unlock_and_retry'
  | 'switch_to_cloud'
  | 'escalate_to_ops'
  | 'none'

export type UiCollectionTaskStatus =
  | 'success'
  | 'running'
  | 'pending'
  | 'failed'
  | 'paused'
  | 'disabled'
  | 'unknown'

export type UiCollectionScheduleMode = 'interval' | 'times' | null

export type UiCollectionTaskItem = {
  taskKey: string
  name: string
  status: UiCollectionTaskStatus
  lastSuccessAt: string | null
  failureSummary: string | null
  enabled?: boolean
  statusLabel?: string
  scheduleMode?: UiCollectionScheduleMode
  intervalMinutes?: number | null
  scheduledTimes?: string[]
}

export type UiCollectionScheduleInput = {
  taskKey: string
  accountId?: string
  enabled?: boolean
  intervalMinutes?: number
  scheduledTimes?: string[]
}

export type UiCollectionScheduleResult = {
  ok: true
  action: 'update_schedule'
  taskKey: string
  taskLabel?: string
  accountId: string | null
  schedule: {
    scheduleMode: UiCollectionScheduleMode
    enabled?: boolean
    intervalMinutes?: number
    scheduledTimes?: string[]
  }
  message?: string
  retryAfterSeconds?: number
}

export type UiCollectionDiagnosis = {
  reason: string | null
  suggestion: string | null
  suggestedAction: UiCollectionSuggestedAction
}

export type UiCollectionStatus = {
  overallStatus: UiCollectionOverallStatus
  mode: UiCollectionMode | null
  lastSuccessAt: string | null
  canManage: boolean
  diagnosis: UiCollectionDiagnosis
  tasks: UiCollectionTaskItem[]
}

export type UiCollectionActionInput =
  | { action: 'unlock_and_retry' }
  | { action: 'trigger'; taskKey?: string }
  | { action: 'switch_mode'; mode: UiCollectionMode }

export type UiCollectionActionResult = { ok: true; message?: string }

export type UiRemoteLoginTicketResult = { ticket: string; expiresInSeconds: number; wsPath: string }
export type UiRemoteLoginRecheckOutcome = 'recovered' | 'rechecking' | 'needs_attention'
export type UiRemoteLoginRecheckResult = {
  outcome: UiRemoteLoginRecheckOutcome
  message: string
  recheckTriggered: boolean
  readOnlyGrace: boolean
  diagnosis: UiCollectionDiagnosis & { code: string }
}

export type ManagedRuntimeBinding = {
  environment: StoredWebRuntimeEnvironment
  target: RuntimeClientTarget
  executionHostId: ExecutionHostId
}

export function getActiveManagedRuntimeBinding(): ManagedRuntimeBinding | null {
  const environment = webRuntimeState.activeEnvironment ?? readStoredWebRuntimeEnvironment()
  if (!environment) {
    return null
  }
  return {
    environment,
    target: { kind: 'environment', environmentId: environment.id },
    executionHostId: toRuntimeExecutionHostId(environment.id)
  }
}

export function handleManagedAuthExpired(reason?: string): boolean {
  if (!isManagedWebClient()) {
    return false
  }
  try {
    syncManagedWebDocumentTitle(null)
  } catch {
    return triggerManagedAuthExpiredLogout(reason)
  }
  return triggerManagedAuthExpiredLogout(reason)
}

export async function callFengshenRpc<TResult>(
  method: string,
  params: unknown = {},
  timeoutMs = 20_000
): Promise<TResult> {
  const binding = getActiveManagedRuntimeBinding()
  if (!binding) {
    if (isManagedWebClient()) {
      handleManagedAuthExpired()
      throw new Error(DEFAULT_MANAGED_AUTH_EXPIRED_NOTICE)
    }
    throw new Error('当前登录会话已失效，请刷新页面重新登录观澜。')
  }
  const client = getClientForEnvironment(binding.environment)
  let response: Awaited<ReturnType<typeof client.call>>
  try {
    response = await client.call(method, params, { timeoutMs })
  } catch (error) {
    if (isManagedWebClient() && isWebRuntimeUnauthorizedError(error)) {
      handleManagedAuthExpired()
      throw new Error(DEFAULT_MANAGED_AUTH_EXPIRED_NOTICE)
    }
    throw error
  }
  if (!response.ok) {
    const code = response.error?.code
    if (isManagedWebClient()) {
      if (code === 'unauthorized' || code === 'device_revoked') {
        handleManagedAuthExpired()
        throw new Error(DEFAULT_MANAGED_AUTH_EXPIRED_NOTICE)
      }
      if (code === 'service_unavailable' || code === 'auth_gate_unreachable') {
        throw new Error('服务正在短暂重启或繁忙，请稍后重试。')
      }
    }
    if (method.startsWith('fengshen.projects.')) {
      throw new Error(describeProjectError(`${code ?? ''} ${response.error?.message ?? ''}`))
    }
    throw new Error(sanitizeUiErrorMessage(response.error?.message, '服务处理失败，请稍后重试。'))
  }
  return response.result as TResult
}

export type UiEmployeePersona = {
  aiName: string
  userCallName: string
  onboardingCompleted: boolean
  updatedAt: string | null
  displayName: string
}

export type UiEmployeePersonaUpdateInput = {
  aiName?: string | null
  userCallName?: string | null
  onboardingCompleted?: boolean
}

export function fetchFengshenPersona(): Promise<UiEmployeePersona> {
  return callFengshenRpc('fengshen.persona.get')
}

export function updateFengshenPersona(
  input: UiEmployeePersonaUpdateInput
): Promise<UiEmployeePersona> {
  return callFengshenRpc('fengshen.persona.update', input)
}

export function fetchFengshenCollectionStatus(): Promise<UiCollectionStatus> {
  return callFengshenRpc('fengshen.collection.status')
}

export function diagnoseFengshenCollection(): Promise<UiCollectionDiagnosis> {
  return callFengshenRpc('fengshen.collection.diagnose')
}

export function performFengshenCollectionAction(
  input: UiCollectionActionInput
): Promise<UiCollectionActionResult> {
  return callFengshenRpc('fengshen.collection.action', input)
}

export function updateFengshenCollectionSchedule(
  input: UiCollectionScheduleInput
): Promise<UiCollectionScheduleResult> {
  return callFengshenRpc('fengshen.collection.schedule', input)
}

export function issueFengshenRemoteLoginTicket(): Promise<UiRemoteLoginTicketResult> {
  return callFengshenRpc('fengshen.collection.remoteLoginTicket')
}

export function recheckFengshenRemoteLogin(): Promise<UiRemoteLoginRecheckResult> {
  return callFengshenRpc('fengshen.collection.remoteLoginRecheck')
}

export type UiProjectGroup = {
  groupId: string
  name: string
  createdAt: string
  updatedAt: string
}

export type UiProjectRecord = {
  projectId: string
  name: string
  groupId: string | null
  instructions: string
  createdAt: string
  updatedAt: string
  relativePath?: string
  fileCount?: number
}

export type UiProjectsListResult = {
  groups: UiProjectGroup[]
  projects: UiProjectRecord[]
  sessionProjects: Record<string, string>
}

export type UiProjectFile = {
  relativePath: string
  name: string
  size: number
  updatedAt: string
  source: 'uploaded' | 'generated'
}

export type UiProjectUploadChunkResult = {
  relativePath: string
  name: string
  writtenBytes: number
  completed: boolean
}

export type UiProjectDownloadChunkResult = {
  relativePath: string
  name: string
  totalSize: number
  offset: number
  bytesRead: number
  eof: boolean
  contentBase64: string
}

export type UiProjectCreateInput = { name: string; groupId?: string | null; instructions?: string }
export type UiProjectUpdateInput = Partial<UiProjectCreateInput> & { projectId: string }

export function describeProjectError(error: unknown, fallback = '操作未完成，请稍后重试。'): string {
  const message = typeof error === 'string' ? error : error && typeof error === 'object'
    ? [
        'code' in error && typeof error.code === 'string' ? error.code : '',
        'message' in error && typeof error.message === 'string' ? error.message : ''
      ].join(' ')
    : ''
  const hints: [RegExp, string][] = [
    [/quota[_ ]exceeded|配额|空间已满/i, '个人工作区空间已满，请先清理旧文件后再上传。'],
    [/project_has_active_session|active session|正在进行的对话/i, '该项目有正在进行的对话，请先停止对话后再删除。'],
    [/too[_ ]large|30\s*m[b]?|file_size_limit|file_size_exceeded/i, '单个文件不能超过 30 MB，请压缩或拆分后再上传。'],
    [/unsupported|not allowed.*(?:file|extension)|格式|extension/i, '暂不支持该文件格式，请上传表格、文档、文本或图片文件。'],
    [/already exists|duplicate|重名|同名|名称已被使用/i, '名称已被使用，请换一个名称。'],
    [/登录|unauthorized/i, '请重新登录后再试。'],
    [/not found|not_found|不存在|找不到要操作的内容/i, '找不到要操作的内容，请刷新后再试。'],
    [/forbidden|permission denied|没有权限|账号无法进行此操作/i, '当前账号无法进行此操作。'],
    [/资料内容不完整/, '资料内容不完整，请重新下载。'],
    [/服务正在短暂重启或繁忙/, '服务正在短暂重启或繁忙，请稍后重试。']
  ]
  const hint = hints.find(([pattern]) => pattern.test(message))?.[1]
  return sanitizeUiErrorMessage(hint ?? fallback, fallback)
}

async function callProject<TResult>(
  action: string,
  input: unknown = {},
  timeoutMs?: number
): Promise<TResult> {
  try {
    return await callFengshenRpc<TResult>(`fengshen.projects.${action}`, input, timeoutMs)
  } catch (error) {
    throw new Error(describeProjectError(error))
  }
}

export async function fetchFengshenProjects(): Promise<UiProjectsListResult | undefined> {
  if (!getActiveManagedRuntimeBinding()) {
    return undefined
  }
  return callProject('list')
}

export async function createFengshenProjectGroup(name: string): Promise<UiProjectGroup> {
  const result = await callProject<UiProjectGroup | { group: UiProjectGroup }>('createGroup', { name })
  return 'group' in result ? result.group : result
}

export async function renameFengshenProjectGroup(groupId: string, name: string): Promise<UiProjectGroup> {
  const result = await callProject<UiProjectGroup | { group: UiProjectGroup }>('renameGroup', { groupId, name })
  return 'group' in result ? result.group : result
}

export function deleteFengshenProjectGroup(groupId: string): Promise<unknown> {
  return callProject('deleteGroup', { groupId })
}

export async function createFengshenProject(input: UiProjectCreateInput): Promise<UiProjectRecord> {
  const result = await callProject<UiProjectRecord | { project: UiProjectRecord }>('create', input)
  return 'project' in result ? result.project : result
}

export async function updateFengshenProject(input: UiProjectUpdateInput): Promise<UiProjectRecord> {
  const result = await callProject<UiProjectRecord | { project: UiProjectRecord }>('update', input)
  return 'project' in result ? result.project : result
}

export function deleteFengshenProject(projectId: string): Promise<unknown> {
  return callProject('delete', { projectId })
}

export function bindFengshenProjectSession(sessionId: string, projectId: string | null): Promise<unknown> {
  return callProject('bindSession', { sessionId, projectId })
}

export async function listFengshenProjectFiles(projectId: string): Promise<UiProjectFile[]> {
  const result = await callProject<UiProjectFile[] | { files: UiProjectFile[] }>('files.list', { projectId })
  return Array.isArray(result) ? result : (result?.files ?? [])
}

export function uploadFengshenProjectFileChunk(input: {
  projectId: string
  fileName: string
  contentBase64: string
  offset: number
  totalSize: number
}): Promise<UiProjectUploadChunkResult> {
  return callProject('files.uploadChunk', input, 30_000)
}

export function downloadFengshenProjectFileChunk(input: {
  projectId: string
  relativePath: string
  offset?: number
  length?: number
}): Promise<UiProjectDownloadChunkResult> {
  return callProject('files.downloadChunk', input, 30_000)
}

export function deleteFengshenProjectFile(projectId: string, relativePath: string): Promise<unknown> {
  return callProject('files.delete', { projectId, relativePath })
}

export type UiWorkspaceImageChunkResult = {
  path: string
  name: string
  mimeType: string
  totalSize: number
  offset: number
  bytesRead: number
  eof: boolean
  contentBase64: string
}

export function readFengshenWorkspaceImageChunk(input: {
  path: string
  offset?: number
  length?: number
}): Promise<UiWorkspaceImageChunkResult> {
  return callFengshenRpc('fengshen.workspace.readImage', input, 30_000)
}

export function logoutManagedWebSession(notice?: string): void {
  try {
    removeActiveRuntimeEnvironment()
  } catch {
    // Best-effort cleanup before navigating back to login.
  }
  clearStoredManagedUserSummary()
  try {
    window.sessionStorage.removeItem(MANAGED_AUTH_NOTICE_STORAGE_KEY)
    if (notice !== undefined) {
      window.sessionStorage.setItem(MANAGED_AUTH_NOTICE_STORAGE_KEY, notice)
    }
    window.sessionStorage.removeItem('orca.managedChatSessions')
  } catch {
    // Ignore storage restrictions.
  }
  try {
    syncManagedWebDocumentTitle(null)
  } catch {
    // Ignore title reset errors during teardown.
  }
  if (typeof window !== 'undefined') {
    window.location.replace('/orca/web-index.html')
  }
}
