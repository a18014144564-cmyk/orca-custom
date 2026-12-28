import { useSyncExternalStore } from 'react'
import type { DispatchTask, DispatchWindowStatus } from './dispatch-model'

/** Resolves the combined task status across both Gemini (left) and bound Orca windows (right). */
export function resolveDispatchTaskStatus(task: DispatchTask): DispatchWindowStatus {
  const liveWindows = task.windows.filter((w) => !w.closed)
  if (liveWindows.some((w) => w.status === 'waiting')) {
    return 'waiting'
  }
  if (task.geminiGenerating || liveWindows.some((w) => w.status === 'working')) {
    return 'working'
  }
  if (task.geminiReplyReady || liveWindows.some((w) => w.status === 'done')) {
    return 'done'
  }
  const activeWin = task.windows[task.activeWindowIndex] ?? task.windows[0]
  return activeWin?.closed ? 'idle' : (activeWin?.status ?? 'idle')
}

const generatingTaskIds = new Set<string>()
const replyReadyTaskIds = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version += 1
  listeners.forEach((fn) => fn())
}

/** Updates a task's live Gemini generating status and flags `geminiReplyReady` on completion. */
export function setDispatchGeminiGenerating(
  taskId: string | null | undefined,
  generating: boolean
): void {
  if (!taskId) {
    return
  }
  const wasGenerating = generatingTaskIds.has(taskId)
  if (generating) {
    const removedReady = replyReadyTaskIds.delete(taskId)
    if (!wasGenerating || removedReady) {
      generatingTaskIds.add(taskId)
      emit()
    }
    return
  }
  if (wasGenerating) {
    generatingTaskIds.delete(taskId)
    replyReadyTaskIds.add(taskId)
    emit()
  }
}

/** Clears `geminiReplyReady` once the user dispatches a prompt from Gemini to Orca. */
export function clearDispatchGeminiReplyReady(taskId: string | null | undefined): void {
  if (!taskId) {
    return
  }
  if (replyReadyTaskIds.delete(taskId)) {
    emit()
  }
}

export function isDispatchGeminiGenerating(taskId: string | null | undefined): boolean {
  return Boolean(taskId && generatingTaskIds.has(taskId))
}

export function isDispatchGeminiReplyReady(taskId: string | null | undefined): boolean {
  return Boolean(taskId && replyReadyTaskIds.has(taskId))
}

export function useDispatchGeminiLiveVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => version,
    () => version
  )
}

/** Overlays local-only live Gemini generating/reply-ready flags onto dispatch tasks. */
export function enrichTasksWithGeminiLiveState(
  tasks: readonly DispatchTask[],
  _version?: number
): DispatchTask[] {
  if (generatingTaskIds.size === 0 && replyReadyTaskIds.size === 0) {
    return tasks.some((t) => t.geminiGenerating || t.geminiReplyReady)
      ? tasks.map((t) =>
          t.geminiGenerating || t.geminiReplyReady
            ? { ...t, geminiGenerating: undefined, geminiReplyReady: undefined }
            : t
        )
      : [...tasks]
  }
  return tasks.map((t) => {
    const gen = generatingTaskIds.has(t.id) || undefined
    const ready = !gen && replyReadyTaskIds.has(t.id) ? true : undefined
    if (t.geminiGenerating === gen && t.geminiReplyReady === ready) {
      return t
    }
    return { ...t, geminiGenerating: gen, geminiReplyReady: ready }
  })
}
