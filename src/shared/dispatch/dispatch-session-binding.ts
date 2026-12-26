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

export type DispatchChatMatchInput = {
  sessionId?: string | null
  botId?: string | null
  worktreeId?: string | null
  allowActiveFallback?: boolean
}

/** Matches a chat to a Dispatch task by sessionId -> botId -> worktreeId -> optional active task fallback. */
export function findDispatchBindingForChat(
  state: Pick<DispatchState, 'tasks' | 'activeTaskId'>,
  input: DispatchChatMatchInput
): DispatchSessionBinding | null {
  const bySession = findDispatchBindingForSession(state, input.sessionId)
  if (bySession) {
    return bySession
  }
  const botId = input.botId?.trim()
  if (botId) {
    for (const task of state.tasks) {
      const idx = task.windows.findIndex((win) => win.botId === botId)
      if (idx !== -1) {
        return { task, window: task.windows[idx]!, windowIndex: idx }
      }
    }
  }
  const worktreeId = input.worktreeId?.trim()
  if (worktreeId) {
    for (const task of state.tasks) {
      const openIdx = task.windows.findIndex((win) => win.worktreeId === worktreeId && !win.closed)
      if (openIdx !== -1) {
        return { task, window: task.windows[openIdx]!, windowIndex: openIdx }
      }
      const anyIdx = task.windows.findIndex((win) => win.worktreeId === worktreeId)
      if (anyIdx !== -1) {
        return { task, window: task.windows[anyIdx]!, windowIndex: anyIdx }
      }
    }
  }
  if (!input.allowActiveFallback || state.tasks.length === 0) {
    return null
  }
  const activeTask =
    state.tasks.find((task) => task.id === state.activeTaskId) ?? state.tasks[0] ?? null
  if (!activeTask) {
    return null
  }
  const idx = activeTask.windows[activeTask.activeWindowIndex] ? activeTask.activeWindowIndex : 0
  const fallbackWindow: DispatchWindowRef = activeTask.windows[idx] ?? {
    id: 'fallback',
    kind: 'project',
    hostRuntimeId: 'local',
    hostLabel: 'Orca',
    agent: 'agent',
    label: activeTask.title,
    status: 'idle'
  }
  return { task: activeTask, window: fallbackWindow, windowIndex: idx }
}

const GENERIC_WINDOW_TAIL_RE =
  /^(主窗口|main|antigravity|claude|codex|opencode|agent|bot|子标签\s*\d*|tab\s*\d*|新标签|待启动.*)$/i

export function isGenericDispatchWindowTitle(title: string | null | undefined): boolean {
  const trimmed = title?.trim() ?? ''
  return !trimmed || GENERIC_WINDOW_TAIL_RE.test(trimmed)
}

export function formatDispatchWindowShortTitle(
  win: Pick<
    DispatchWindowRef,
    'kind' | 'hostLabel' | 'repoName' | 'worktreeName' | 'botName' | 'agent' | 'label'
  >
): string {
  if (win.kind === 'bot') {
    return win.botName || win.label
  }
  const project = win.repoName || win.worktreeName || ''
  const parts = win.label
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
  const last = parts.at(-1) ?? ''
  const hasRealTail =
    Boolean(last) &&
    !isGenericDispatchWindowTitle(last) &&
    last !== win.hostLabel &&
    last !== project
  if (hasRealTail) {
    return project ? `${project} · ${last}` : last
  }
  return project || last || win.agent || win.label
}

export function upgradeDispatchWindowLabel(win: DispatchWindowRef, liveTitle?: string): string {
  const title = liveTitle?.trim()
  if (!title || isGenericDispatchWindowTitle(title)) {
    return win.label
  }
  const parts = win.label
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
  const last = parts.at(-1) ?? ''
  if (!isGenericDispatchWindowTitle(last) && last !== win.repoName && last !== win.worktreeName) {
    return win.label
  }
  return [win.hostLabel, win.repoName || win.worktreeName, title].filter(Boolean).join(' · ')
}
