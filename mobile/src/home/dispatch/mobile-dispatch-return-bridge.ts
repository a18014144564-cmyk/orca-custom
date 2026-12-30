import { useMemo } from 'react'
import {
  buildReturnToGeminiMessage,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { consumeDispatchApprovalDecision } from '../../../../src/shared/dispatch/dispatch-return-sanitize'
import { markReturnedToGemini } from '../../../../src/shared/dispatch/dispatch-sent-marks'
import { markDispatchWindowDoneSeen } from '../../../../src/shared/dispatch/dispatch-seen-windows'
import {
  findDispatchBindingForChat,
  findDispatchBindingForSession,
  type DispatchChatMatchInput,
  type DispatchSessionBinding
} from '../../../../src/shared/dispatch/dispatch-session-binding'
import {
  getMobileDispatchState,
  selectMobileDispatchTask,
  useMobileDispatchState
} from './mobile-dispatch-store'

export type PendingMobileDispatchReturn = {
  taskId: string
  geminiUrl: string
  message: string
  createdAt: number
}

type ReturnFiller = (payload: PendingMobileDispatchReturn) => void

let activeFiller: ReturnFiller | null = null
let openDispatchTabFn: (() => void) | null = null
let pendingReturn: PendingMobileDispatchReturn | null = null

const PENDING_MAX_AGE_MS = 30_000

export function registerMobileOpenDispatchTab(fn: (() => void) | null): void {
  openDispatchTabFn = fn
}

export function registerMobileGeminiReturnFiller(filler: ReturnFiller | null): void {
  activeFiller = filler
}

export function consumePendingMobileDispatchReturn(): PendingMobileDispatchReturn | null {
  const cur = pendingReturn
  pendingReturn = null
  if (!cur || Date.now() - cur.createdAt > PENDING_MAX_AGE_MS) {
    return null
  }
  return cur
}

export function useMobileDispatchBindingForSession(
  sessionId: string | null | undefined
): DispatchSessionBinding | null {
  const state = useMobileDispatchState()
  return useMemo(() => findDispatchBindingForSession(state, sessionId), [state, sessionId])
}

export function useMobileDispatchBindingForChat(
  input: DispatchChatMatchInput
): DispatchSessionBinding | null {
  const state = useMobileDispatchState()
  const { sessionId, botId, worktreeId, allowActiveFallback } = input
  return useMemo(
    () => findDispatchBindingForChat(state, { sessionId, botId, worktreeId, allowActiveFallback }),
    [state, sessionId, botId, worktreeId, allowActiveFallback]
  )
}

export function returnMobileChatReplyToDispatchGemini(
  sessionId: string | null | undefined,
  replyMarkdown: string,
  windowOverride?: DispatchWindowRef,
  match?: Omit<DispatchChatMatchInput, 'sessionId'> & { messageId?: string }
): boolean {
  const trimmed = replyMarkdown.trim()
  if (!trimmed) {
    return false
  }
  const binding = findDispatchBindingForChat(getMobileDispatchState(), {
    sessionId,
    botId: match?.botId,
    worktreeId: match?.worktreeId,
    allowActiveFallback: match?.allowActiveFallback ?? true
  })
  if (!binding) {
    return false
  }
  const targetWin = windowOverride ?? binding.window
  const approval = consumeDispatchApprovalDecision({
    taskId: binding.task.id,
    sessionId: sessionId ?? targetWin.orcaSessionId ?? targetWin.botSessionId ?? null
  })
  const payload: PendingMobileDispatchReturn = {
    taskId: binding.task.id,
    geminiUrl: binding.task.geminiUrl,
    message: buildReturnToGeminiMessage(targetWin, trimmed, approval),
    createdAt: Date.now()
  }
  markReturnedToGemini(trimmed, match?.messageId)
  markDispatchWindowDoneSeen(targetWin)
  selectMobileDispatchTask(binding.task.id)
  openDispatchTabFn?.()
  if (activeFiller) {
    activeFiller(payload)
  } else {
    pendingReturn = payload
  }
  return true
}
