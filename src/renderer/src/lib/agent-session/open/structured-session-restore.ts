import {
  structuredSessionOpenFailure,
  type StructuredSessionOpenDeps,
  type StructuredSessionOpenFailure,
  type StructuredSessionOpenSource,
  type StructuredSessionOpenTarget
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import { unreachableOpenFailure } from '../../../../../shared/agent-session/view/structured-session-open-failure-detail'
import { STRUCTURED_AGENT_SESSION_REVEAL_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { OrchestrationPartyLocationResult } from '../../../../../shared/orchestration/orchestration-caller-status'
import {
  throwIfSignalAborted,
  waitForPromiseWithSignal
} from '../../../../../shared/concurrency/abort-signal-reason'
import { useAppStore } from '@/store/index'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '../../workspace/ownership/worktree-runtime-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { isRuntimeCompatBlockError } from '@/runtime/rpc/compatibility/runtime-protocol-compat'
import { answersAsTeammateDevice } from '@/runtime/hosts/teammate-views/teammate-view-environment'
import { parseOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { nextReceivedSessionTabsFrame } from '@/runtime/web-session-tabs-sync/state'
import { framesDrawWorkspace } from '@/runtime/workspace-layout/frames/workspace-layout-frame-drawn-workspaces'
import { isServerFrameDrawnWorkspace } from '@/runtime/web-session-tabs-sync/frame-drawn/frame-drawn-server-workspace-set'
import { delayUnlessAborted } from '../../../../../shared/concurrency/abort-aware-delay'
import type { StructuredSessionOpenAdapterDeps } from './open-existing-structured-session'
import {
  captureWebSessionCloseIntentSequence,
  clearWebSessionCloseIntentsForSession
} from '@/runtime/web-session-tabs-sync/closing/web-session-close-intent'

export const STRUCTURED_SESSION_RESTORE_TIMEOUT_MS = 5_000

export type StructuredSessionInventoryReadOptions = {
  prefetchOnly?: boolean
  minimumReceivedFrame?: number
  timeoutMs?: number
  signal?: AbortSignal
  current?: () => boolean
}

/** Keep distinct remedies: retry unreachable hosts, stop on a confirmed missing record, or update incompatible hosts/adapters. Failure to answer never proves a chat is gone. */
export type StructuredSessionRevealOutcome =
  | StructuredSessionOpenTarget
  | StructuredSessionOpenFailure
  | 'gone'
  | 'host-cannot-open'
  | 'unreachable'

/** The chat an open is for, when the source names one before the host answers. */
export function openingSessionId(source: StructuredSessionOpenSource): string | undefined {
  return source.kind === 'history'
    ? source.structuredSession.sessionId
    : source.kind === 'notification'
      ? source.sessionId
      : (source.party.orcaSessionId ??
        source.fallback?.sessionId ??
        parseOrcaSessionAddress(source.party.address) ??
        undefined)
}

export function callStructuredSessionParty(
  owner: RuntimeClientTarget,
  method: 'orchestration.partyLocation' | 'orchestration.partyOpen',
  address: string,
  messageIds: readonly string[],
  options?: { beforeSend?: () => void; admissionSignal?: AbortSignal }
): Promise<OrchestrationPartyLocationResult> {
  return callRuntimeRpc<OrchestrationPartyLocationResult>(
    owner,
    method,
    { address, ...(messageIds.length ? { messageIds } : {}) },
    { timeoutMs: STRUCTURED_SESSION_RESTORE_TIMEOUT_MS, ...options }
  )
}

export function structuredSessionPartyRequest(
  owner: RuntimeClientTarget,
  method: 'orchestration.partyLocation' | 'orchestration.partyOpen',
  signal?: AbortSignal
): StructuredSessionOpenDeps['locate'] {
  return async (address, messageIds) => {
    try {
      return await withStructuredSessionRestoreTimeout(
        callStructuredSessionParty(
          owner,
          method,
          address,
          messageIds,
          signal ? { beforeSend: () => throwIfSignalAborted(signal) } : undefined
        ),
        { signal }
      )
    } catch (error) {
      return structuredSessionOpenFailure(error)
    }
  }
}

/** Only revealed promises a tab; preserve distinct retry/missing/update outcomes for the other replies. */
export async function revealStructuredSession(target: {
  worktreeId: string
  sessionId: string
  target?: RuntimeClientTarget
  signal?: AbortSignal
  admissionSignal?: AbortSignal
  beforeSend?: () => void
}): Promise<StructuredSessionRevealOutcome> {
  const closeIntentCutoff = captureWebSessionCloseIntentSequence()
  const host =
    target.target ??
    runtimeTargetForOwnerEnvironment(
      runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), target.worktreeId)
    )
  // Probe the answering paired host’s build; the local host shares this build and needs no probe.
  if (host.kind === 'environment') {
    let supported: boolean
    try {
      throwIfSignalAborted(target.admissionSignal)
      // Race even cached probe promises: an older unbounded probe must not hold the session’s in-flight guard forever.
      supported = await withStructuredSessionRestoreTimeout(
        runtimeEnvironmentSupportsCapability(
          host.environmentId,
          STRUCTURED_AGENT_SESSION_REVEAL_RUNTIME_CAPABILITY,
          STRUCTURED_SESSION_RESTORE_TIMEOUT_MS,
          target.admissionSignal
        ),
        { signal: target.admissionSignal ?? target.signal }
      )
    } catch (error) {
      // Only a version block proves age; other probe failures say nothing about the chat (as in remote-agent-session-launch).
      return isRuntimeCompatBlockError(error) ? 'host-cannot-open' : unreachableOpenFailure(error)
    }
    if (!supported) {
      return 'host-cannot-open'
    }
  }
  let result: AgentSessionRevealReply | undefined
  try {
    const request = callRuntimeRpc<AgentSessionRevealReply>(
      host,
      'agentSession.reveal',
      // A shared agent's host moves only the asking window, never its owner's.
      {
        sessionId: target.sessionId,
        ...(answersAsTeammateDevice(host) && { navigation: 'caller' })
      },
      {
        timeoutMs: STRUCTURED_SESSION_RESTORE_TIMEOUT_MS,
        admissionSignal: target.admissionSignal,
        beforeSend:
          target.beforeSend ??
          (target.signal ? () => throwIfSignalAborted(target.signal) : undefined)
      }
    )
    result = await (target.beforeSend
      ? request
      : withStructuredSessionRestoreTimeout(request, { signal: target.signal }))
  } catch (error) {
    return unreachableOpenFailure(error)
  }
  if (result?.ok === true) {
    const opened = {
      sessionId: result.sessionId,
      worktreeId: result.workspaceId,
      agent: result.agent
    }
    if (host.kind === 'environment') {
      clearWebSessionCloseIntentsForSession(
        { environmentId: host.environmentId },
        opened,
        closeIntentCutoff
      )
    }
    return opened
  }
  // Distinguish a missing record from an existing record the host cannot open; only the first means gone.
  if (result?.refusal?.code === 'agent_session_workspace_removed') {
    return structuredSessionOpenFailure(result.refusal)
  }
  return result?.refusal?.code === 'agent_session_identity_required'
    ? 'gone'
    : result?.refusal?.code === 'agent_session_operation_unknown'
      ? unreachableOpenFailure(result.refusal)
      : 'host-cannot-open'
}

type AgentSessionRevealReply =
  | { ok: true; sessionId: string; workspaceId: string; agent: string }
  | { ok: false; refusal: { code?: string; message?: string; details?: unknown } }

export function historyTabsDrawnByFrames(owner: RuntimeClientTarget, worktreeId: string): boolean {
  return owner.kind === 'local'
    ? framesDrawWorkspace(useAppStore.getState())(worktreeId)
    : isServerFrameDrawnWorkspace(owner.environmentId, worktreeId)
}

export async function refreshSessionInventory(
  deps: StructuredSessionOpenAdapterDeps,
  target: StructuredSessionOpenTarget,
  owner: RuntimeClientTarget,
  kind: StructuredSessionOpenSource['kind'],
  minimumReceivedFrame?: number
): Promise<void> {
  const read = { current: deps.current, signal: deps.signal, minimumReceivedFrame }
  const hasTab = () => deps.tabs(target, owner).some((tab) => tab.sessionId === target.sessionId)
  if (kind === 'history' && hasTab()) {
    return
  }
  const drawn = () => historyTabsDrawnByFrames(owner, target.worktreeId)
  if (kind !== 'history' || (owner.kind === 'local' && !drawn())) {
    await deps.refresh(target, owner, read)
    return
  }

  const arrived = new AbortController()
  const signal = deps.signal ? AbortSignal.any([deps.signal, arrived.signal]) : arrived.signal
  const deadline = Date.now() + STRUCTURED_SESSION_RESTORE_TIMEOUT_MS
  const wantsTab = () => !signal.aborted && deps.current?.() !== false && !hasTab()
  let frame = minimumReceivedFrame
  // A pushed tab can beat both the inventory RPC and the retry timer.
  const unsubscribe = subscribeAppStoreKeys(['unifiedTabsByWorktree'], () => {
    if (!wantsTab()) {
      arrived.abort()
    }
  })
  try {
    if (frame === undefined) {
      if (wantsTab() && !drawn()) {
        await deps.refresh(target, owner, { ...read, signal })
      }
      return
    }
    while (wantsTab() && Date.now() < deadline) {
      if (!drawn()) {
        try {
          await deps.refresh(target, owner, {
            ...read,
            signal,
            minimumReceivedFrame: frame,
            timeoutMs: Math.min(1_250, deadline - Date.now())
          })
        } catch {
          if (!wantsTab()) {
            return
          }
        }
        frame = nextReceivedSessionTabsFrame()
      }
      if (wantsTab()) {
        await delayUnlessAborted(Math.max(0, Math.min(120, deadline - Date.now())), signal)
      }
    }
  } finally {
    unsubscribe()
  }
}

/** Materializes the chat's tab from the paired server's own list, within the restore deadline. */
export async function refreshPairedStructuredSessionTab(
  environmentId: string,
  worktreeId: string,
  sessionId: string,
  options: StructuredSessionInventoryReadOptions
): Promise<void> {
  const timeout = new AbortController()
  const timeoutMs = options.timeoutMs ?? STRUCTURED_SESSION_RESTORE_TIMEOUT_MS
  await withStructuredSessionRestoreTimeout(
    import('@/runtime/web-session-tabs-sync/inventory/paired-chat-tab-reply').then(
      ({ readPairedChatTab }) =>
        readPairedChatTab({
          environmentId,
          worktreeId,
          sessionId,
          timeoutMs,
          prefetchOnly: options.prefetchOnly,
          minimumReceivedFrame: options.minimumReceivedFrame,
          signal: options.signal
            ? AbortSignal.any([options.signal, timeout.signal])
            : timeout.signal,
          current: options.current ?? (() => true)
        })
    ),
    { timeoutMs, signal: options.signal, onTimeout: () => timeout.abort() }
  )
}

export async function withStructuredSessionRestoreTimeout<T>(
  promise: Promise<T>,
  options?: { signal?: AbortSignal; onTimeout?: () => void; timeoutMs?: number }
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      waitForPromiseWithSignal(promise, options?.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          options?.onTimeout?.()
          reject(new Error('structured_session_restore_timeout'))
        }, options?.timeoutMs ?? STRUCTURED_SESSION_RESTORE_TIMEOUT_MS)
      })
    ])
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}
