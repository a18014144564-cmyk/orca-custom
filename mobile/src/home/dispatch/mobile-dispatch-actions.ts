import {
  createDispatchId,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  formatDispatchUnresolvedMessage,
  resolveMobileDispatchHost,
  type DispatchPeerIdentity,
  type ResolvedMobileHost
} from '../../../../src/shared/dispatch/dispatch-host-route'
import type { AgentLaunchResult } from '../../../../src/shared/agent-launch/contracts/agent-launch-intent'
import {
  chatPaneKey,
  structuredAgentSessionTabId
} from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  AGENT_READ_MAX_LIMIT,
  type AgentListResult,
  type AgentReadResult,
  type AgentSendResult,
  type AgentShowResult
} from '../../../../src/shared/agent-conversations/agent-conversation-contracts'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import {
  isIgnoredDispatchMarkText,
  markReturnedToGemini
} from '../../../../src/shared/dispatch/dispatch-sent-marks'
import { stripQuietBotMarker } from '../../../../src/shared/bot-quiet-result'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { SendRequestOptions } from '../../transport/rpc/unvalidated-rpc-request-port'
import type { MobileHomeData } from '../use-mobile-home-data'
import { getCachedMobileHostRuntimeId } from './mobile-dispatch-store'

export function readMobileDispatchPeers(data: MobileHomeData): DispatchPeerIdentity[] {
  return data.sortedHostCatalog.map((h) => ({
    id: h.id,
    name: h.name,
    installationId: h.lastKnownInstallationId ?? getCachedMobileHostRuntimeId(h.id) ?? null,
    runtimeId: getCachedMobileHostRuntimeId(h.id) ?? null
  }))
}

function resolveClient(
  data: MobileHomeData,
  hostRuntimeId: string | undefined,
  fallbackLabel: string
):
  | { ok: true; client: RpcClient; resolved: Exclude<ResolvedMobileHost, { kind: 'unresolved' }> }
  | { ok: false; note: string } {
  const resolved = resolveMobileDispatchHost(
    hostRuntimeId,
    readMobileDispatchPeers(data),
    fallbackLabel
  )
  if (resolved.kind === 'unresolved') {
    return { ok: false, note: formatDispatchUnresolvedMessage(resolved) }
  }
  const client = data.allClients.find((entry) => entry.hostId === resolved.hostId)?.client ?? null
  if (!client) {
    return { ok: false, note: `未连接到「${resolved.hostLabel}」，先等它连上再发` }
  }
  return { ok: true, client, resolved }
}

async function rpcCall<T>(
  client: RpcClient,
  method: string,
  params: unknown,
  options?: SendRequestOptions
): Promise<T> {
  const response = await client.sendRequest(method, params, options)
  if (!response.ok) {
    throw new Error(response.error?.message || `${method} failed`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers supply the RPC contract type returned by sendRequest.
  return response.result as T
}

export async function resolveMobileOrcaSessionId(
  client: RpcClient,
  win: DispatchWindowRef
): Promise<string | null> {
  if (win.orcaSessionId) {
    return win.orcaSessionId
  }
  try {
    const res = await rpcCall<AgentListResult>(
      client,
      'agent.list',
      win.worktreeId ? { worktreeId: win.worktreeId } : {}
    )
    const match = res.agents.find((row) => {
      if (!row.orcaSessionId) {
        return false
      }
      if (win.paneKey && row.paneKey === win.paneKey) {
        return true
      }
      if (win.botSessionId && row.orcaSessionId === win.botSessionId) {
        return true
      }
      return false
    })
    return match?.orcaSessionId ?? null
  } catch {
    return null
  }
}

/** Strictly calls agent.send with orcaSessionId; never falls back to raw shell input. */
export async function sendToMobileDispatchWindow(
  data: MobileHomeData,
  win: DispatchWindowRef,
  text: string
): Promise<{
  ok: boolean
  note: string
  resolvedSessionId?: string
  missingSession?: boolean
}> {
  const prompt = text.trim()
  if (!prompt) {
    return { ok: false, note: '请先输入要发送的内容' }
  }
  const route = resolveClient(data, win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return { ok: false, note: route.note }
  }
  const sessionId = await resolveMobileOrcaSessionId(route.client, win)
  if (!sessionId) {
    return {
      ok: false,
      note: '窗口里的 agent 已不在运行或未就绪，请用「新开标签页派发」',
      missingSession: !win.orcaSessionId && win.kind === 'project' && Boolean(win.worktreeId)
    }
  }
  try {
    const sendResult = await rpcCall<AgentSendResult>(
      route.client,
      'agent.send',
      { id: sessionId, text: prompt },
      { envelope: { orchestrationRequestId: createNonSecureContextUuid() } }
    )
    if (sendResult.status === 'refused') {
      return {
        ok: false,
        note: sendResult.message || '窗口里的 agent 暂时拒收消息，请用「新开标签页派发」',
        resolvedSessionId: sessionId
      }
    }
    return {
      ok: true,
      note: `已发给「${route.resolved.hostLabel} · ${win.repoName || win.worktreeName || win.botName || win.label}」`,
      resolvedSessionId: sessionId
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : ''
    return {
      ok: false,
      note: detail ? `发送失败：${detail}` : '窗口里的 agent 已不在运行，请用「新开标签页派发」',
      resolvedSessionId: sessionId
    }
  }
}

export async function openNewMobileTabAndDispatch(args: {
  data: MobileHomeData
  hostRuntimeId: string
  hostLabel: string
  worktreeId: string
  worktreeName: string
  repoName?: string
  agent: string
  prompt: string
  label: string
}): Promise<{ window: DispatchWindowRef; promptOutcome: string; warning?: string }> {
  const route = resolveClient(args.data, args.hostRuntimeId, args.hostLabel)
  if (!route.ok) {
    throw new Error(route.note)
  }
  const prompt = args.prompt.trim()
  const result = await rpcCall<AgentLaunchResult>(route.client, 'agent.launch', {
    agent: args.agent,
    target: { kind: 'existing', worktree: `id:${args.worktreeId}` },
    surface: 'chat',
    presentation: 'background',
    launchSource: 'dispatch',
    ...(prompt ? { prompt: { text: prompt, delivery: 'submit' } } : {})
  })

  const o = result.outcome
  const orcaSessionId = o.kind === 'structured' ? o.sessionId : undefined
  const paneKey =
    o.kind === 'terminal'
      ? o.paneKey
      : o.kind === 'structured'
        ? chatPaneKey(o.sessionId)
        : undefined
  const tabId =
    o.kind === 'structured' ? (o.tabId ?? structuredAgentSessionTabId(o.sessionId)) : undefined
  const terminalHandle = o.handle
  const promptOutcome = result.prompt?.outcome ?? 'none'
  const delivered = promptOutcome === 'journaled' || promptOutcome === 'handed-to-terminal'

  const windowRef: DispatchWindowRef = {
    id: createDispatchId('win'),
    kind: 'project',
    hostRuntimeId: args.hostRuntimeId,
    hostId: route.resolved.hostId,
    hostLabel: route.resolved.hostLabel,
    repoName: args.repoName,
    worktreeId: result.worktreeId || args.worktreeId,
    worktreeName: args.worktreeName,
    tabId,
    paneKey,
    terminalHandle,
    orcaSessionId,
    agent: args.agent,
    label: args.label,
    status: delivered ? 'working' : 'idle'
  }

  let warning = result.warning
  if (prompt && promptOutcome === 'not-delivered') {
    warning = '新窗口已打开，但首条消息未送达，请手动核对后再发（未自动重发）。'
  } else if (prompt && promptOutcome === 'unconfirmed') {
    warning = '新窗口已打开，首条消息送达状态待确认，请先看窗口避免重复发送。'
  }

  return { window: windowRef, promptOutcome, warning }
}

export async function readMobileDispatchWindowResult(
  data: MobileHomeData,
  win: DispatchWindowRef,
  options?: { markReturned?: boolean }
): Promise<string> {
  const route = resolveClient(data, win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return `（${route.note}，暂时读不到最新输出）`
  }
  const sessionId = await resolveMobileOrcaSessionId(route.client, win)
  if (sessionId) {
    try {
      const res = await rpcCall<AgentReadResult>(route.client, 'agent.read', {
        id: sessionId,
        limit: AGENT_READ_MAX_LIMIT
      })
      const recentAssistantTexts = res.entries
        .filter(
          (e): e is Extract<AgentReadResult['entries'][number], { kind: 'message' }> =>
            e.kind === 'message' && e.role === 'assistant'
        )
        .map((e) => e.text.trim())
        .filter((t) => !isIgnoredDispatchMarkText(t))
        .map((t) => stripQuietBotMarker(t).trim())
        .filter(Boolean)
        .slice(-3)
      const tail = recentAssistantTexts.join('\n\n')
      if (tail) {
        if (options?.markReturned) {
          for (const rawText of recentAssistantTexts) {
            markReturnedToGemini(rawText)
          }
        }
        const prefix = res.state === 'working' ? '（agent 还在干活，结果可能不完整）\n\n' : ''
        const body = tail.length > 2000 ? `…\n${tail.slice(-2000)}` : tail
        return `${prefix}${body}`
      }
      const shown = await rpcCall<AgentShowResult>(route.client, 'agent.show', { id: sessionId })
      const fallbackMsg = shown.places?.find((p) =>
        p.lastAssistantMessage?.trim()
      )?.lastAssistantMessage
      if (fallbackMsg?.trim() && !isIgnoredDispatchMarkText(fallbackMsg)) {
        const body = stripQuietBotMarker(fallbackMsg.trim()).trim()
        if (options?.markReturned) {
          markReturnedToGemini(body)
        }
        return body.length > 2000 ? `…\n${body.slice(-2000)}` : body
      }
    } catch {
      // Fall through to read-only terminal.read below.
    }
  }
  if (win.terminalHandle) {
    try {
      const res = await rpcCall<{ lines?: string[]; text?: string }>(
        route.client,
        'terminal.read',
        {
          terminal: win.terminalHandle,
          limit: 120
        }
      )
      const lines = Array.isArray(res.lines)
        ? res.lines
            .filter((l) => l.trim().length > 0)
            .slice(-30)
            .join('\n')
        : (res.text ?? '').trim()
      if (lines) {
        return lines.length > 2000 ? `…\n${lines.slice(-2000)}` : lines
      }
    } catch {
      // Ignore and return status summary.
    }
  }
  return win.lastSummary || `（当前状态：${win.status}；未能自动读取最新输出，可点「看窗口」确认）`
}
