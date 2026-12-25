import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openBotChatTab } from '@/components/bots/bot-session-open'
import { readHostBots } from '@/lib/bot-catalog-snapshot'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentLaunchResult } from '../../../../shared/agent-launch/contracts/agent-launch-intent'
import type {
  AgentListResult,
  AgentReadResult
} from '../../../../shared/agent-conversations/agent-conversation-contracts'
import {
  formatDispatchUnresolvedMessage,
  resolveDesktopDispatchHost,
  type ResolvedDesktopHost
} from '../../../../shared/dispatch/dispatch-host-route'
import { createDispatchId, type DispatchWindowRef } from './dispatch-model'
import { ensureLocalDispatchHostId, readDesktopDispatchPeers } from './dispatch-host-identity'

export type LaunchBoundWindowInput = {
  hostRuntimeId: string
  hostLabel: string
  repoId?: string
  repoName?: string
  worktreeId: string
  worktreeName: string
  agent: string
  prompt: string
  label?: string
}

export type LaunchDispatchResult = {
  window: DispatchWindowRef
  promptOutcome: 'journaled' | 'handed-to-terminal' | 'not-delivered' | 'unconfirmed' | 'none'
  warning?: string
}

async function resolveTargetForWindow(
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

/** Sends text strictly via agent.send using orcaSessionId — never falls back to raw shell input. */
export async function sendToDispatchWindow(
  win: DispatchWindowRef,
  text: string
): Promise<{ ok: boolean; note: string; resolvedSessionId?: string }> {
  const prompt = text.trim()
  if (!prompt) {
    return { ok: false, note: '请先输入要发送的内容' }
  }
  const route = await resolveTargetForWindow(win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return { ok: false, note: route.note }
  }
  const sessionId = await resolveWindowOrcaSessionId(win, route.target)
  if (!sessionId) {
    return {
      ok: false,
      note: '窗口里的 agent 已不在运行或尚未就绪，请用「新开标签页派发」'
    }
  }
  try {
    await callRuntimeRpc(route.target, 'agent.send', { id: sessionId, text: prompt })
    return {
      ok: true,
      note: `已发给「${route.resolved.hostLabel} · ${win.repoName || win.worktreeName || win.botName || win.label}」`,
      resolvedSessionId: sessionId
    }
  } catch {
    return {
      ok: false,
      note: '窗口里的 agent 已不在运行，请用「新开标签页派发」',
      resolvedSessionId: sessionId
    }
  }
}

/** Opens a new agent tab inside the same project/worktree and reads the real AgentLaunchResult. */
export async function openNewTabAndDispatch(
  input: LaunchBoundWindowInput
): Promise<LaunchDispatchResult> {
  const route = await resolveTargetForWindow(input.hostRuntimeId, input.hostLabel)
  if (!route.ok) {
    throw new Error(route.note)
  }
  const prompt = input.prompt.trim()
  const result = await callRuntimeRpc<AgentLaunchResult>(route.target, 'agent.launch', {
    agent: input.agent,
    target: { kind: 'existing', worktree: `id:${input.worktreeId}` },
    surface: 'terminal',
    presentation: 'background',
    launchSource: 'dispatch',
    ...(prompt ? { prompt: { text: prompt, delivery: 'submit' } } : {})
  })

  const o = result.outcome
  const paneKey = o.kind === 'terminal' ? o.paneKey : undefined
  const tabId = o.kind === 'structured' ? o.tabId : undefined
  const terminalHandle = o.handle
  let orcaSessionId = o.kind === 'structured' ? o.sessionId : undefined

  const promptOutcome = result.prompt?.outcome ?? 'none'
  const delivered = promptOutcome === 'journaled' || promptOutcome === 'handed-to-terminal'

  const windowRef: DispatchWindowRef = {
    id: createDispatchId('win'),
    kind: 'project',
    hostRuntimeId: input.hostRuntimeId,
    hostId: route.resolved.hostId,
    hostLabel: route.resolved.hostLabel,
    repoId: input.repoId,
    repoName: input.repoName,
    worktreeId: result.worktreeId || input.worktreeId,
    worktreeName: input.worktreeName,
    tabId,
    paneKey,
    terminalHandle,
    orcaSessionId,
    agent: input.agent,
    label:
      input.label ||
      `${route.resolved.hostLabel} · ${input.repoName || input.worktreeName} · 新标签`,
    status: delivered ? 'working' : 'idle'
  }

  // Best-effort resolve orcaSessionId right after terminal launch.
  if (!orcaSessionId && paneKey) {
    const resolvedSession = await resolveWindowOrcaSessionId(windowRef, route.target)
    if (resolvedSession) {
      orcaSessionId = resolvedSession
      windowRef.orcaSessionId = resolvedSession
    }
  }

  let warning = result.warning
  if (prompt && promptOutcome === 'not-delivered') {
    warning = '新窗口已打开，但首条消息未送达，请手动核对后决定是否再发（未自动重发）。'
  } else if (prompt && promptOutcome === 'unconfirmed') {
    warning = '新窗口已打开，首条消息送达状态待确认，请先看窗口避免重复发送。'
  }

  return { window: windowRef, promptOutcome, warning }
}

/** Jumps out of the Dispatch page straight to the bound workspace tab or bot chat. */
export async function focusDispatchWindow(
  win: DispatchWindowRef
): Promise<{ ok: boolean; note: string }> {
  const route = await resolveTargetForWindow(win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return { ok: false, note: route.note }
  }
  const hostId: ExecutionHostId =
    route.resolved.kind === 'local'
      ? LOCAL_EXECUTION_HOST_ID
      : toRuntimeExecutionHostId(route.resolved.environmentId)
  const store = useAppStore.getState()
  store.closeDispatchPage()

  if (win.kind === 'bot' && win.botId) {
    const bots = readHostBots(hostId)
    const bot = bots.find((item) => item.id === win.botId)
    if (bot) {
      const sessionId = win.botSessionId ?? win.orcaSessionId ?? bot.chatSessionId
      if (sessionId) {
        await openBotChatTab(bot, sessionId)
        return { ok: true, note: `已切到 Bot「${bot.name}」` }
      }
    }
  }

  if (win.worktreeId) {
    activateAndRevealWorktree(win.worktreeId, { executionHostId: hostId })
    if (win.tabId) {
      store.setActiveTab(win.tabId)
    }
    return {
      ok: true,
      note: `已切到「${route.resolved.hostLabel} · ${win.repoName || win.worktreeName || win.label}」`
    }
  }

  return { ok: false, note: '没找到对应的窗口，可能已经被关闭' }
}

/** Reads the latest assistant reply from agent.read (entries), with terminal.read fallback. */
export async function readDispatchWindowResult(win: DispatchWindowRef): Promise<string> {
  const route = await resolveTargetForWindow(win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return `（${route.note}，暂时读不到最新输出）`
  }
  const sessionId = await resolveWindowOrcaSessionId(win, route.target)

  if (sessionId) {
    try {
      const res = await callRuntimeRpc<AgentReadResult>(route.target, 'agent.read', {
        id: sessionId,
        limit: 20
      })
      const tail = res.entries
        .filter(
          (e): e is Extract<AgentReadResult['entries'][number], { kind: 'message' }> =>
            e.kind === 'message' && e.role === 'assistant'
        )
        .slice(-3)
        .map((e) => e.text.trim())
        .filter(Boolean)
        .join('\n\n')
      if (tail) {
        const prefix = res.state === 'working' ? '（agent 还在干活，结果可能不完整）\n\n' : ''
        const body = tail.length > 2000 ? `…\n${tail.slice(-2000)}` : tail
        return `${prefix}${body}`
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
