import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  cleanGeminiPageTitle,
  findDispatchBindingForChat,
  findDispatchBindingForSession,
  type DispatchChatMatchInput,
  type DispatchSessionBinding
} from '../../../../shared/dispatch/dispatch-session-binding'
import type { DispatchGeminiImageAttachment } from '../../../../shared/dispatch/dispatch-gemini-fill-script'
import { consumeDispatchApprovalDecision } from '../../../../shared/dispatch/dispatch-return-sanitize'
import { markReturnedToGemini } from '../../../../shared/dispatch/dispatch-sent-marks'
import { acknowledgeDesktopDispatchWindow } from './dispatch-target-status'
import {
  buildReturnToGeminiMessage,
  getDispatchState,
  selectDispatchTask,
  updateDispatchTask,
  upsertDispatchNotebook,
  useDispatchState,
  type DispatchTask
} from './dispatch-model'

export function bookmarkDesktopDispatchNotebook(
  activeTask: DispatchTask | null,
  url: string,
  title: string,
  showNotice: (text: string, tone?: 'ok' | 'warn') => void
): void {
  const cleanName = title.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim() || '常用笔记本'
  const entry = upsertDispatchNotebook(cleanName, url)
  if (activeTask) {
    updateDispatchTask(activeTask.id, (prev) => ({
      ...prev,
      notebookId: entry.id,
      notebookName: entry.name
    }))
  }
  showNotice(`已收藏笔记本「${entry.name}」，下次新建任务可直接选它。`)
}

export function bindDesktopDispatchGeminiUrl(
  taskId: string,
  url: string,
  title: string,
  showNotice: (text: string, tone?: 'ok' | 'warn') => void
): void {
  if (!taskId || !url.includes('gemini.google.com')) {
    return
  }
  const cleanTitle = cleanGeminiPageTitle(title)
  updateDispatchTask(taskId, (prev) => ({
    ...prev,
    geminiUrl: url,
    geminiTitle: cleanTitle || prev.geminiTitle,
    updatedAt: Date.now()
  }))
  showNotice(cleanTitle ? `已绑定当前对话「${cleanTitle}」` : '已绑定当前 Gemini 对话')
}

export { findDispatchBindingForSession, type DispatchSessionBinding }

export type PendingDispatchReturn = {
  taskId: string
  geminiUrl: string
  message: string
  images?: DispatchGeminiImageAttachment[]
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

export function useDispatchBindingForChat(
  input: DispatchChatMatchInput
): DispatchSessionBinding | null {
  const state = useDispatchState()
  const { sessionId, botId, worktreeId, allowActiveFallback } = input
  return useMemo(
    () => findDispatchBindingForChat(state, { sessionId, botId, worktreeId, allowActiveFallback }),
    [state, sessionId, botId, worktreeId, allowActiveFallback]
  )
}

export function returnChatReplyToDispatchGemini(
  sessionId: string | null | undefined,
  replyMarkdown: string,
  match?: Omit<DispatchChatMatchInput, 'sessionId'> & {
    images?: DispatchGeminiImageAttachment[]
    messageId?: string
  }
): boolean {
  const trimmed = replyMarkdown.trim()
  const images = match?.images && match.images.length > 0 ? match.images : undefined
  if (!trimmed && !images) {
    return false
  }
  const binding = findDispatchBindingForChat(getDispatchState(), {
    sessionId,
    botId: match?.botId,
    worktreeId: match?.worktreeId,
    allowActiveFallback: match?.allowActiveFallback ?? true
  })
  if (!binding) {
    return false
  }
  const summary =
    trimmed || `（已附 ${images?.length ?? 1} 张执行效果图截图，请结合我们的需求帮我验收是否合格）`
  const approval = consumeDispatchApprovalDecision({
    taskId: binding.task.id,
    sessionId: sessionId ?? binding.window.orcaSessionId ?? binding.window.botSessionId ?? null
  })
  const payload: PendingDispatchReturn = {
    taskId: binding.task.id,
    geminiUrl: binding.task.geminiUrl,
    message: buildReturnToGeminiMessage(binding.window, summary, approval),
    ...(images ? { images } : {}),
    createdAt: Date.now()
  }
  if (trimmed || match?.messageId) {
    markReturnedToGemini(trimmed, match?.messageId)
  }
  acknowledgeDesktopDispatchWindow(binding.window)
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

export function sendPromptToDispatchGemini(
  task: Pick<DispatchTask, 'id' | 'geminiUrl'>,
  message: string,
  images?: DispatchGeminiImageAttachment[]
): boolean {
  const trimmed = message.trim()
  if (!trimmed && (!images || images.length === 0)) {
    return false
  }
  const payload: PendingDispatchReturn = {
    taskId: task.id,
    geminiUrl: task.geminiUrl,
    message: trimmed,
    ...(images && images.length > 0 ? { images } : {}),
    createdAt: Date.now()
  }
  selectDispatchTask(task.id)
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
