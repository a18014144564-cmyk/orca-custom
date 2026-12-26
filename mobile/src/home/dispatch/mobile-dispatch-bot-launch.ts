import {
  createDispatchId,
  summarizePromptTitle,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  formatDispatchUnresolvedMessage,
  resolveMobileDispatchHost
} from '../../../../src/shared/dispatch/dispatch-host-route'
import {
  chatPaneKey,
  structuredAgentSessionTabId
} from '../../../../src/shared/agent-session/view/chat-pane-address'
import type { AgentSendResult } from '../../../../src/shared/agent-conversations/agent-conversation-contracts'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { applyDispatchWindowCustomTitle } from '../../../../src/shared/dispatch/dispatch-window-sync'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers, resolveMobileOrcaSessionId } from './mobile-dispatch-actions'
import { updateMobileDispatchTask } from './mobile-dispatch-store'

export async function openNewMobileBotTabAndDispatch(args: {
  data: MobileHomeData
  hostRuntimeId: string
  hostLabel: string
  botId: string
  botName: string
  worktreeId?: string
  prompt: string
  label?: string
}): Promise<{ window: DispatchWindowRef; promptOutcome: string; warning?: string }> {
  const resolved = resolveMobileDispatchHost(
    args.hostRuntimeId,
    readMobileDispatchPeers(args.data),
    args.hostLabel
  )
  if (resolved.kind === 'unresolved') {
    throw new Error(formatDispatchUnresolvedMessage(resolved))
  }
  const client = args.data.allClients.find((entry) => entry.hostId === resolved.hostId)?.client
  if (!client) {
    throw new Error(`未连接到「${resolved.hostLabel}」，先等它连上再开子对话`)
  }
  const started = await client.sendRequest('bots.session.start', { botId: args.botId })
  if (!started.ok) {
    throw new Error(started.error?.message || 'bots.session.start failed')
  }
  const res = started.result as { sessionId?: string } | undefined
  const sessionId = res?.sessionId
  if (!sessionId) {
    throw new Error('未返回新的 Bot 子对话 ID')
  }
  const prompt = args.prompt.trim()
  let promptOutcome = 'none'
  let warning: string | undefined
  if (prompt) {
    const sent = await client.sendRequest(
      'agent.send',
      { id: sessionId, text: prompt },
      { envelope: { orchestrationRequestId: createNonSecureContextUuid() } }
    )
    if (!sent.ok) {
      promptOutcome = 'not-delivered'
      warning = sent.error?.message || '新 Bot 子对话已创建，但首条消息未送达。'
    } else {
      const sendResult = sent.result as AgentSendResult | undefined
      if (sendResult?.status === 'refused') {
        promptOutcome = 'not-delivered'
        warning = sendResult.message || '新 Bot 子对话已创建，但首条消息被拒收。'
      } else {
        promptOutcome = 'journaled'
      }
    }
  }
  const suffix = prompt ? summarizePromptTitle(prompt, '子对话') : '子对话'
  const windowRef: DispatchWindowRef = {
    id: createDispatchId('win'),
    kind: 'bot',
    hostRuntimeId: args.hostRuntimeId,
    hostId: resolved.hostId,
    hostLabel: resolved.hostLabel,
    worktreeId: args.worktreeId,
    botId: args.botId,
    botName: args.botName,
    botSessionId: sessionId,
    orcaSessionId: sessionId,
    paneKey: chatPaneKey(sessionId),
    tabId: structuredAgentSessionTabId(sessionId),
    agent: 'bot',
    label: args.label || `${resolved.hostLabel} · ${args.botName} · ${suffix}`,
    status: promptOutcome === 'journaled' ? 'working' : 'idle'
  }
  return { window: windowRef, promptOutcome, warning }
}

export async function renameMobileDispatchWindowSession(
  data: MobileHomeData,
  taskId: string,
  win: DispatchWindowRef,
  nextName: string
): Promise<{ ok: boolean; note?: string }> {
  const trimmed = nextName.trim()
  if (!trimmed) {
    return { ok: false }
  }
  updateMobileDispatchTask(taskId, (prev) => ({
    ...prev,
    windows: prev.windows.map((item) =>
      item.id === win.id ? { ...item, label: applyDispatchWindowCustomTitle(item, trimmed) } : item
    ),
    updatedAt: Date.now()
  }))
  const resolved = resolveMobileDispatchHost(
    win.hostRuntimeId,
    readMobileDispatchPeers(data),
    win.hostLabel
  )
  if (resolved.kind === 'unresolved') {
    return { ok: false, note: formatDispatchUnresolvedMessage(resolved) }
  }
  const client = data.allClients.find((entry) => entry.hostId === resolved.hostId)?.client
  if (!client) {
    return { ok: false, note: `未连接到「${resolved.hostLabel}」` }
  }
  const sessionId = await resolveMobileOrcaSessionId(client, win)
  if (!sessionId) {
    return { ok: true }
  }
  const res = await client.sendRequest('agentSession.rename', { sessionId, name: trimmed })
  if (!res.ok) {
    return { ok: false, note: res.error?.message || '同步重命名到主机失败' }
  }
  return { ok: true }
}

export function renameMobileDispatchWindowAndNotify(
  data: MobileHomeData,
  taskId: string | undefined,
  win: DispatchWindowRef,
  nextName: string,
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
): void {
  if (!taskId) {
    return
  }
  void renameMobileDispatchWindowSession(data, taskId, win, nextName).then((res) => {
    if (!res.ok && res.note) {
      setNotice({ tone: 'warn', text: res.note })
    }
  })
}
