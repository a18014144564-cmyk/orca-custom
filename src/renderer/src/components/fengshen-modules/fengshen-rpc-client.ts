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
    throw new Error('当前登录会话已失效，请重新登录风神账号。')
  }
  const client = getClientForEnvironment(binding.environment)
  const response = await client.call(method, params, { timeoutMs })
  if (!response.ok) {
    throw new Error(
      sanitizeUiErrorMessage(response.error?.message, '服务处理失败，请稍后重试。')
    )
  }
  return response.result as TResult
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
