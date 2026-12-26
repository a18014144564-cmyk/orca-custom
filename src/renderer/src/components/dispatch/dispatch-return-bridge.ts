import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  findDispatchBindingForSession,
  type DispatchSessionBinding
} from '../../../../shared/dispatch/dispatch-session-binding'
import {
  buildReturnToGeminiMessage,
  getDispatchState,
  selectDispatchTask,
  useDispatchState
} from './dispatch-model'

export { findDispatchBindingForSession, type DispatchSessionBinding }

export type PendingDispatchReturn = {
  taskId: string
  geminiUrl: string
  message: string
  createdAt: number
}

type ReturnFiller = (payload: PendingDispatchReturn) => void

let activeFiller: ReturnFiller | null = null
let pendingReturn: PendingDispatchReturn | null = null

const PENDING_MAX_AGE_MS = 30_000

export function registerDispatchGeminiReturnFiller(filler: ReturnFiller | null): void {
  activeFiller = filler
}

export function consumePendingDispatchReturn(): PendingDispatchReturn | null {
  const cur = pendingReturn
  pendingReturn = null
  if (!cur || Date.now() - cur.createdAt > PENDING_MAX_AGE_MS) {
    return null
  }
  return cur
}

export function useDispatchBindingForSession(
  sessionId: string | null | undefined
): DispatchSessionBinding | null {
  const state = useDispatchState()
  return useMemo(() => findDispatchBindingForSession(state, sessionId), [state, sessionId])
}

export function returnChatReplyToDispatchGemini(sessionId: string, replyMarkdown: string): boolean {
  const trimmed = replyMarkdown.trim()
  if (!trimmed) {
    return false
  }
  const binding = findDispatchBindingForSession(getDispatchState(), sessionId)
  if (!binding) {
    return false
  }
  const payload: PendingDispatchReturn = {
    taskId: binding.task.id,
    geminiUrl: binding.task.geminiUrl,
    message: buildReturnToGeminiMessage(binding.window, trimmed),
    createdAt: Date.now()
  }
  selectDispatchTask(binding.task.id)
  if (useAppStore.getState().activeView !== 'dispatch') {
    useAppStore.getState().openDispatchPage()
  }
  if (activeFiller) {
    activeFiller(payload)
  } else {
    pendingReturn = payload
  }
  return true
}
