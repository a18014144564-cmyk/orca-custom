import { useAppStore } from '@/store'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { AgentSendResult } from '../../../../shared/agent-conversations/agent-conversation-contracts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openBotChatTab } from '@/components/bots/bot-session-open'
import { readHostBots } from '@/lib/bot-catalog-snapshot'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { activateStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { openAiVaultSessionLazily } from '@/lib/agent-session/open/open-ai-vault-session-lazily'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { AgentLaunchResult } from '../../../../shared/agent-launch/contracts/agent-launch-intent'
import {
  chatPaneKey,
  chatPaneKeySessionId,
  structuredAgentSessionTabId
} from '../../../../shared/agent-session/view/chat-pane-address'
import { createDispatchId, summarizePromptTitle, type DispatchWindowRef } from './dispatch-model'
import {
  readDispatchWindowResult,
  resolveTargetForWindow,
  resolveWindowOrcaSessionId
} from './dispatch-result-reader'

export { readDispatchWindowResult, resolveWindowOrcaSessionId }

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

/** Sends text strictly via agent.send using orcaSessionId — never falls back to raw shell input. */
export async function sendToDispatchWindow(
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
  const route = await resolveTargetForWindow(win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return { ok: false, note: route.note }
  }
  const sessionId = await resolveWindowOrcaSessionId(win, route.target)
  if (!sessionId) {
    return {
      ok: false,
      note: '窗口里的 agent 已不在运行或尚未就绪，请用「新开标签页派发」',
      missingSession: !win.orcaSessionId && win.kind === 'project' && Boolean(win.worktreeId)
    }
  }
  try {
    const sendResult = await callRuntimeRpc<AgentSendResult>(
      route.target,
      'agent.send',
      { id: sessionId, text: prompt },
      { orchestrationRequestId: createNonSecureContextUuid() }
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
    surface: 'chat',
    presentation: 'background',
    launchSource: 'dispatch',
    ...(prompt ? { prompt: { text: prompt, delivery: 'submit' } } : {})
  })

  const o = result.outcome
  let orcaSessionId = o.kind === 'structured' ? o.sessionId : undefined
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

/** Opens a brand-new independent Bot side-chat via bots.session.start and optionally sends prompt. */
export async function openNewBotTabAndDispatch(input: {
  hostRuntimeId: string
  hostLabel: string
  botId: string
  botName: string
  worktreeId?: string
  prompt: string
  label?: string
}): Promise<LaunchDispatchResult> {
  const route = await resolveTargetForWindow(input.hostRuntimeId, input.hostLabel)
  if (!route.ok) {
    throw new Error(route.note)
  }
  const { sessionId } = await callRuntimeRpc<{ sessionId: string }>(
    route.target,
    'bots.session.start',
    { botId: input.botId }
  )
  const prompt = input.prompt.trim()
  let promptOutcome: LaunchDispatchResult['promptOutcome'] = 'none'
  let warning: string | undefined
  if (prompt) {
    try {
      const sendRes = await callRuntimeRpc<AgentSendResult>(
        route.target,
        'agent.send',
        { id: sessionId, text: prompt },
        { orchestrationRequestId: createNonSecureContextUuid() }
      )
      if (sendRes.status === 'refused') {
        promptOutcome = 'not-delivered'
        warning = sendRes.message || '新 Bot 子对话已创建，但首条消息被拒收，请手动重发。'
      } else {
        promptOutcome = 'journaled'
      }
    } catch (err) {
      promptOutcome = 'not-delivered'
      warning =
        err instanceof Error
          ? `新 Bot 子对话已创建，但首条消息未送达：${err.message}`
          : '新 Bot 子对话已创建，但首条消息未送达。'
    }
  }
  const suffix = prompt ? summarizePromptTitle(prompt, '子对话') : '子对话'
  const windowRef: DispatchWindowRef = {
    id: createDispatchId('win'),
    kind: 'bot',
    hostRuntimeId: input.hostRuntimeId,
    hostId: route.resolved.hostId,
    hostLabel: route.resolved.hostLabel,
    worktreeId: input.worktreeId,
    botId: input.botId,
    botName: input.botName,
    botSessionId: sessionId,
    orcaSessionId: sessionId,
    paneKey: chatPaneKey(sessionId),
    tabId: structuredAgentSessionTabId(sessionId),
    agent: 'bot',
    label: input.label || `${route.resolved.hostLabel} · ${input.botName} · ${suffix}`,
    status: promptOutcome === 'journaled' ? 'working' : 'idle'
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
    const sessionId =
      win.orcaSessionId ??
      (win.paneKey ? chatPaneKeySessionId(win.paneKey) : null) ??
      (await resolveWindowOrcaSessionId(win, route.target))
    activateAndRevealWorkspace(win.worktreeId, {
      executionHostId: hostId,
      revealInSidebar: false,
      clearSidebarFilters: false,
      ...(sessionId ? { providesInitialSurface: true } : {})
    })
    if (sessionId) {
      const activated = activateStructuredAgentSessionTab({
        worktreeId: win.worktreeId,
        tabId: win.tabId ?? structuredAgentSessionTabId(sessionId),
        sessionId,
        target: structuredAgentSessionTargetForHost(hostId) ?? undefined,
        flashPane: true
      })
      if (!activated) {
        await openAiVaultSessionLazily({
          structuredSession: { workspaceId: win.worktreeId, sessionId },
          executionHostId: hostId
        })
      }
    } else {
      store.setActiveTabType('terminal', win.worktreeId)
      if (win.tabId) {
        store.setActiveTab(win.tabId)
      }
    }
    return {
      ok: true,
      note: `已切到「${route.resolved.hostLabel} · ${win.repoName || win.worktreeName || win.label}」`
    }
  }

  return { ok: false, note: '没找到对应的窗口，可能已经被关闭' }
}
