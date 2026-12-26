import { chatPaneKeySessionId } from '../agent-session/view/chat-pane-address'
import {
  isGeminiSpecificUrl,
  type DispatchState,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'

export type DispatchSessionBinding = {
  task: DispatchTask
  window: DispatchWindowRef
  windowIndex: number
}

/** Detects when a task shares a specific Gemini URL with another task bound to a different notebook. */
export function hasDuplicateDispatchGeminiUrl(
  tasks: readonly Pick<DispatchTask, 'id' | 'geminiUrl' | 'notebookName'>[],
  task: Pick<DispatchTask, 'id' | 'geminiUrl' | 'notebookName'> | null | undefined
): boolean {
  if (!task || !isGeminiSpecificUrl(task.geminiUrl)) {
    return false
  }
  const ownNb = (task.notebookName ?? '').trim().toLowerCase()
  return tasks.some((other) => {
    if (other.id === task.id || other.geminiUrl !== task.geminiUrl) {
      return false
    }
    const otherNb = (other.notebookName ?? '').trim().toLowerCase()
    return otherNb !== ownNb
  })
}

export function shouldActivateNotebookOnTaskSwitch(
  targetUrl: string,
  notebookName: string | null | undefined,
  hasDuplicateUrl: boolean
): boolean {
  return Boolean(notebookName?.trim()) && (!isGeminiSpecificUrl(targetUrl) || hasDuplicateUrl)
}

/** Finds the dispatch task and bound window matching a structured or bot chat sessionId. */
export function findDispatchBindingForSession(
  state: Pick<DispatchState, 'tasks'>,
  sessionId: string | null | undefined
): DispatchSessionBinding | null {
  const id = sessionId?.trim()
  if (!id) {
    return null
  }
  for (const task of state.tasks) {
    for (let i = 0; i < task.windows.length; i += 1) {
      const win = task.windows[i]
      if (
        win.orcaSessionId === id ||
        win.botSessionId === id ||
        (win.paneKey ? chatPaneKeySessionId(win.paneKey) === id : false)
      ) {
        return { task, window: win, windowIndex: i }
      }
    }
  }
  return null
}
