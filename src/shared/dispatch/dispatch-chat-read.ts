import type {
  AgentReadEntry,
  AgentReadResult
} from '../agent-conversations/agent-conversation-contracts'
import type { DispatchWindowStatus } from './dispatch-model'

export type DispatchChatMessageItem = {
  id: string
  role: 'user' | 'assistant'
  text: string
}

export type DispatchChatAlertItem = {
  id: string
  kind: 'approval' | 'question' | 'error'
  text: string
  pending: boolean
}

export type DispatchChatLiveStatus = 'working' | 'waiting' | 'done' | 'error' | 'idle'

export type ParsedDispatchChatRead = {
  messages: DispatchChatMessageItem[]
  alerts: DispatchChatAlertItem[]
  liveStatus: DispatchChatLiveStatus
  activityDetail: string | null
  tailDigest: string
}

const BACKGROUND_SYSTEM_RE =
  /started background command|background command|orca-worker|multiplier=/i

function hasRunningTool(entry: AgentReadEntry): entry is Extract<AgentReadEntry, { kind: 'tool' }> {
  return entry.kind === 'tool' && entry.state !== 'completed' && entry.state !== 'done'
}

function summarizeActivity(
  entries: readonly AgentReadEntry[],
  lastMsgIdx: number,
  liveStatus: DispatchChatLiveStatus,
  rawState: string | undefined,
  windowStatus?: DispatchWindowStatus
): string | null {
  const trailing = lastMsgIdx >= 0 ? entries.slice(lastMsgIdx + 1) : entries
  let activeTool: string | null = null
  let trailingTools = 0
  let lastToolName: string | null = null
  for (const entry of trailing) {
    if (entry.kind === 'tool') {
      trailingTools += 1
      lastToolName = entry.name
      if (hasRunningTool(entry)) {
        activeTool = entry.name
      }
    }
  }
  if (activeTool) {
    return `正在执行 ${activeTool}`
  }
  const nearTail = entries.slice(-6)
  const hasBackgroundHint = nearTail.some(
    (entry) =>
      entry.kind === 'message' && entry.role === 'system' && BACKGROUND_SYSTEM_RE.test(entry.text)
  )
  if (liveStatus === 'working') {
    if (trailingTools > 0 && lastToolName) {
      return `已执行 ${trailingTools} 步工具（最近：${lastToolName}）`
    }
    if (hasBackgroundHint) {
      return '后台任务运行中'
    }
    return '等待回复或后台输出'
  }
  if (liveStatus === 'done' && rawState === 'done' && windowStatus === 'working') {
    return '本轮已回复，关联后台/待办仍在进行'
  }
  return null
}

export function parseDispatchAgentRead(
  sessionId: string,
  payload: AgentReadResult,
  windowStatus?: DispatchWindowStatus
): ParsedDispatchChatRead {
  const messages: DispatchChatMessageItem[] = []
  const alerts: DispatchChatAlertItem[] = []
  let lastMsgIdx = -1

  for (let idx = 0; idx < payload.entries.length; idx += 1) {
    const entry = payload.entries[idx]
    if (entry.kind === 'message' && (entry.role === 'user' || entry.role === 'assistant')) {
      const text = entry.text.trim()
      if (text.length > 0) {
        messages.push({
          id: `${sessionId}_${messages.length}_${entry.role}`,
          role: entry.role,
          text
        })
        lastMsgIdx = idx
      }
    } else if (entry.kind === 'approval' || entry.kind === 'question') {
      const text = entry.text.trim()
      if (text.length > 0 && entry.pending) {
        alerts.push({ id: `${sessionId}_alert_${idx}`, kind: entry.kind, text, pending: true })
      }
    }
  }

  // Keep only trailing errors after the last assistant/user message so old recovered errors don't stick.
  for (let idx = Math.max(0, lastMsgIdx + 1); idx < payload.entries.length; idx += 1) {
    const entry = payload.entries[idx]
    if (entry.kind === 'error') {
      const text = entry.text.trim()
      if (text.length > 0) {
        alerts.push({ id: `${sessionId}_err_${idx}`, kind: 'error', text, pending: false })
      }
    }
  }

  const hasPendingPrompt = alerts.some((a) => a.pending)
  const rawState: string | undefined = payload.state
  let liveStatus: DispatchChatLiveStatus
  if (
    hasPendingPrompt ||
    rawState === 'waiting' ||
    rawState === 'blocked' ||
    rawState === 'permission'
  ) {
    liveStatus = 'waiting'
  } else if (rawState === 'working' || rawState === 'monitoring') {
    liveStatus = 'working'
  } else if (rawState === 'error') {
    liveStatus = 'error'
  } else if (rawState === 'done') {
    liveStatus = windowStatus === 'waiting' ? 'waiting' : 'done'
  } else if (windowStatus === 'waiting') {
    liveStatus = 'waiting'
  } else if (windowStatus === 'working') {
    liveStatus = 'working'
  } else if (windowStatus === 'done') {
    liveStatus = 'done'
  } else {
    liveStatus = 'idle'
  }

  const activityDetail = summarizeActivity(
    payload.entries,
    lastMsgIdx,
    liveStatus,
    rawState,
    windowStatus
  )
  const lastMsg = messages.at(-1)
  const tailDigest = [
    messages.length,
    lastMsg?.role ?? '',
    lastMsg?.text.length ?? 0,
    lastMsg?.text.slice(-32) ?? '',
    alerts.length,
    liveStatus,
    activityDetail ?? ''
  ].join(':')

  return { messages, alerts, liveStatus, activityDetail, tailDigest }
}

export function formatDispatchSyncClock(timestampMs: number): string {
  const d = new Date(timestampMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
