import { useMemo } from 'react'
import {
  buildReturnToGeminiMessage,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  findDispatchBindingForSession,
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

export function returnMobileChatReplyToDispatchGemini(
  sessionId: string,
  replyMarkdown: string,
  windowOverride?: DispatchWindowRef
): boolean {
  const trimmed = replyMarkdown.trim()
  if (!trimmed) {
    return false
  }
  const binding = findDispatchBindingForSession(getMobileDispatchState(), sessionId)
  if (!binding) {
    return false
  }
  const payload: PendingMobileDispatchReturn = {
    taskId: binding.task.id,
    geminiUrl: binding.task.geminiUrl,
    message: buildReturnToGeminiMessage(windowOverride ?? binding.window, trimmed),
    createdAt: Date.now()
  }
  selectMobileDispatchTask(binding.task.id)
  if (activeFiller) {
    activeFiller(payload)
  } else {
    pendingReturn = payload
    openDispatchTabFn?.()
  }
  return true
}
