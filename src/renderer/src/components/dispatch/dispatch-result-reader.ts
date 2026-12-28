import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  AGENT_READ_MAX_LIMIT,
  type AgentListResult,
  type AgentReadResult,
  type AgentShowResult
} from '../../../../shared/agent-conversations/agent-conversation-contracts'
import {
  isIgnoredDispatchMarkText,
  markReturnedToGemini
} from '../../../../shared/dispatch/dispatch-sent-marks'
import { stripQuietBotMarker } from '../../../../shared/bot-quiet-result'
import {
  formatDispatchUnresolvedMessage,
  resolveDesktopDispatchHost,
  type ResolvedDesktopHost
} from '../../../../shared/dispatch/dispatch-host-route'
import type { DispatchWindowRef } from './dispatch-model'
import { ensureLocalDispatchHostId, readDesktopDispatchPeers } from './dispatch-host-identity'

export async function resolveTargetForWindow(
  hostRuntimeId: string | undefined,
  fallbackLabel: string
): Promise<
  | {
      ok: true
      target: RuntimeClientTarget
      resolved: Exclude<ResolvedDesktopHost, { kind: 'unresolved' }>
    }
  | { ok: false; note: string }
> {
  const localId = await ensureLocalDispatchHostId()
  const peers = readDesktopDispatchPeers()
  const resolved = resolveDesktopDispatchHost(hostRuntimeId, localId, peers, fallbackLabel)
  if (resolved.kind === 'unresolved') {
    return { ok: false, note: formatDispatchUnresolvedMessage(resolved) }
  }
  const target: RuntimeClientTarget =
    resolved.kind === 'local'
      ? { kind: 'local' }
      : { kind: 'environment', environmentId: resolved.environmentId }
  return { ok: true, target, resolved }
}

/** Resolves the authoritative orcaSessionId for a window via agent.list when not yet cached. */
export async function resolveWindowOrcaSessionId(
  win: DispatchWindowRef,
  target: RuntimeClientTarget
): Promise<string | null> {
  if (win.orcaSessionId) {
    return win.orcaSessionId
  }
  try {
    const res = await callRuntimeRpc<AgentListResult>(
      target,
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

/** Reads the latest assistant reply from agent.read (entries), with agent.show and terminal.read fallback. */
export async function readDispatchWindowResult(
  win: DispatchWindowRef,
  options?: { markReturned?: boolean }
): Promise<string> {
  const route = await resolveTargetForWindow(win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return `（${route.note}，暂时读不到最新输出）`
  }
  const sessionId = await resolveWindowOrcaSessionId(win, route.target)

  if (sessionId) {
    try {
      const res = await callRuntimeRpc<AgentReadResult>(route.target, 'agent.read', {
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
      const shown = await callRuntimeRpc<AgentShowResult>(route.target, 'agent.show', {
        id: sessionId
      })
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
      // Fall through to read-only terminal fallback below.
    }
  }

  if (win.terminalHandle) {
    try {
      const res = await callRuntimeRpc<{ lines?: string[]; text?: string }>(
        route.target,
        'terminal.read',
        { terminal: win.terminalHandle, limit: 120 }
      )
      const lines = Array.isArray(res.lines)
        ? res.lines
            .filter((line) => line.trim().length > 0)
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
