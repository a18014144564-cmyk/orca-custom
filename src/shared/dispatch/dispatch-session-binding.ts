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
  const parts = win.label
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
  const last = parts.at(-1) ?? ''
  if (win.kind === 'bot') {
    const botName = win.botName || ''
    const isBotTail =
      !last ||
      last === win.hostLabel ||
      last === botName ||
      last === `Bot ${botName}` ||
      isGenericDispatchWindowTitle(last)
    if (!isBotTail && botName) {
      return `${botName} · ${last}`
    }
    return botName || win.label
  }
  const project = win.repoName || win.worktreeName || ''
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

export function isGeminiChatConversationUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    const host = parsed.hostname.toLowerCase()
    if (host !== 'gemini.google.com' && !host.endsWith('.gemini.google.com')) {
      return false
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/'
    if (/^(\/u\/\d+)?\/notebooks?(\/|$)/i.test(cleanPath)) {
      return false
    }
    if (/^(\/u\/\d+)?\/app\/[^/]+$/i.test(cleanPath)) {
      return true
    }
    if (/^(\/u\/\d+)?\/gem\/[^/]+\/[^/]+$/i.test(cleanPath)) {
      return true
    }
    return false
  } catch {
    return false
  }
}

export function normalizeGeminiUrlPath(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    const host = parsed.hostname.toLowerCase()
    if (host !== 'gemini.google.com' && !host.endsWith('.gemini.google.com')) {
      return null
    }
    const cleanPath = (parsed.pathname.replace(/\/+$/, '') || '/').replace(/^\/u\/\d+(?=\/)/i, '')
    return `${host}${cleanPath}`
  } catch {
    return null
  }
}

export function isSameGeminiUrl(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const normA = normalizeGeminiUrlPath(a)
  const normB = normalizeGeminiUrlPath(b)
  return Boolean(normA && normB && normA === normB)
}

export function cleanGeminiPageTitle(title: string | null | undefined): string {
  return (title ?? '').replace(/\s*[-|·]\s*Google Gemini$/i, '').trim()
}

export type DispatchGeminiUrlDecision =
  | { kind: 'ignore' }
  | { kind: 'update-title' }
  | { kind: 'auto-bind' }
  | { kind: 'diverged' }
  | { kind: 'owned-by-other'; ownerTask: Pick<DispatchTask, 'id' | 'title' | 'geminiUrl'> }

export function decideDispatchGeminiUrlAutoBind(args: {
  tasks: readonly Pick<DispatchTask, 'id' | 'title' | 'geminiUrl'>[]
  task: Pick<DispatchTask, 'id' | 'title' | 'geminiUrl'>
  url: string
}): DispatchGeminiUrlDecision {
  const { tasks, task, url } = args
  if (!isGeminiSpecificUrl(url)) {
    return { kind: 'ignore' }
  }
  if (isSameGeminiUrl(url, task.geminiUrl)) {
    return { kind: 'update-title' }
  }
  const urlIsChat = isGeminiChatConversationUrl(url)
  if (urlIsChat) {
    const ownerTask = tasks.find(
      (other) => other.id !== task.id && isSameGeminiUrl(other.geminiUrl, url)
    )
    if (ownerTask) {
      return { kind: 'owned-by-other', ownerTask }
    }
  }
  if (isGeminiChatConversationUrl(task.geminiUrl)) {
    return { kind: 'diverged' }
  }
  if (urlIsChat) {
    return { kind: 'auto-bind' }
  }
  return { kind: 'diverged' }
}

export function upgradeDispatchWindowLabel(win: DispatchWindowRef, liveTitle?: string): string {
  const title = liveTitle?.trim()
  if (
    !title ||
    isGenericDispatchWindowTitle(title) ||
    /^(new chat|子对话|新子对话)$/i.test(title)
  ) {
    return win.label
  }
  const owner = win.kind === 'bot' ? win.botName || 'Bot' : win.repoName || win.worktreeName
  if (
    title === owner ||
    title === win.hostLabel ||
    (win.botName && title === `Bot ${win.botName}`)
  ) {
    return win.label
  }
  return [win.hostLabel, owner, title].filter(Boolean).join(' · ')
}
