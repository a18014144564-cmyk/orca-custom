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
