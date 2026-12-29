import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  readStoredWebRuntimeEnvironment,
  type StoredWebRuntimeEnvironment
} from '@/web/pairing/web-runtime-environment'
import {
  getClientForEnvironment,
  removeActiveRuntimeEnvironment,
  webRuntimeState
} from '@/web/runtime/client/web-runtime-session'
import { syncManagedWebDocumentTitle } from '@/web/pwa/managed-web-pwa'
import { sanitizeUiErrorMessage } from './types'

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

export async function callFengshenRpc<TResult>(
  method: string,
  params: unknown = {},
  timeoutMs = 20_000
): Promise<TResult> {
  const binding = getActiveManagedRuntimeBinding()
  if (!binding) {
    throw new Error('当前登录会话已失效，请刷新页面重新登录观澜。')
  }
  const client = getClientForEnvironment(binding.environment)
  const response = await client.call(method, params, { timeoutMs })
  if (!response.ok) {
    throw new Error(sanitizeUiErrorMessage(response.error?.message, '服务处理失败，请稍后重试。'))
  }
  return response.result as TResult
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

export function logoutManagedWebSession(): void {
  try {
    removeActiveRuntimeEnvironment()
  } catch {
    // Best-effort cleanup before navigating back to login.
  }
  try {
    window.sessionStorage.removeItem('orca.managedUserContext')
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
