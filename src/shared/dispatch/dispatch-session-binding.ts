import { chatPaneKeySessionId } from '../agent-session/view/chat-pane-address'
import type { DispatchState, DispatchTask, DispatchWindowRef } from './dispatch-model'

export type DispatchSessionBinding = {
  task: DispatchTask
  window: DispatchWindowRef
  windowIndex: number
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
