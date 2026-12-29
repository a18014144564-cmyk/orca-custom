import { sanitizeForGeminiReturn } from './dispatch-return-sanitize'

export type DispatchWindowStatus = 'working' | 'waiting' | 'done' | 'idle'

export type DispatchTaskFilter = 'all' | 'attention' | 'working'

export type DispatchNotebook = {
  id: string
  name: string
  url: string
  updatedAt?: number
}

export const DISPATCH_LIMITS = {
  id: 128,
  title: 256,
  geminiUrl: 2048,
  geminiTitle: 256,
  notebookName: 256,
  hostRuntimeId: 256,
  hostLabel: 128,
  repoId: 256,
  repoName: 256,
  worktreeId: 512,
  worktreeName: 256,
  refId: 256,
  agent: 64,
  label: 256,
  lastSummary: 4000,
  maxWindows: 32,
  maxTasks: 200,
  maxNotebooks: 64,
  maxTombstones: 1000
} as const

export const LEGACY_UNRESOLVED_PREFIX = 'legacy:'

export type DispatchWindowRef = {
  id: string
  kind: 'project' | 'bot'
  /** Stable host identity across devices (Orca installationId, or legacy:<hostId> if unresolvable). */
  hostRuntimeId: string
  /** Local-only cached execution host id on the current device; never synced. */
  hostId?: string
  hostLabel: string
  /** Local-only flag when a legacy window has no resolvable cross-device hostRuntimeId. */
  crossDeviceUnavailable?: boolean
  repoId?: string
  repoName?: string
  worktreeId?: string
  worktreeName?: string
  tabId?: string
  paneKey?: string
  terminalHandle?: string
  orcaSessionId?: string
  botId?: string
  botName?: string
  botSessionId?: string
  agent: string
  label: string
  /** Local-only live agent status; never synced. */
  status: DispatchWindowStatus
  /** Local-only flag when a bound session/pane is no longer open on its connected host; never synced. */
  closed?: boolean
  lastSummary?: string
}

export type DispatchTask = {
  id: string
  title: string
  geminiUrl: string
  geminiTitle: string
  notebookId?: string
  notebookName?: string
  windows: DispatchWindowRef[]
  activeWindowIndex: number
  unread: boolean
  /** Local-only live state: true while Gemini is currently thinking/streaming; never synced. */
  geminiGenerating?: boolean
  /** Local-only live state: true when Gemini just finished a reply waiting to be dispatched; never synced. */
  geminiReplyReady?: boolean
  createdAt: number
  updatedAt: number
}

export type DispatchState = {
  tasks: DispatchTask[]
  notebooks: DispatchNotebook[]
  activeTaskId: string | null
  deletedTaskIds: Record<string, number>
  deletedNotebookIds: Record<string, number>
  lastSyncedAt: number | null
  leftCollapsed: boolean
  rightCollapsed: boolean
  leftWidth: number
  rightWidth: number
}

export const DEFAULT_GEMINI_URL = 'https://gemini.google.com/app'
export const DISPATCH_STORAGE_KEY = 'orca.custom.dispatch.v1'

export const DISPATCH_AGENTS = [
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude' },
  { id: 'opencode', label: 'OpenCode' }
] as const

export const DEFAULT_DISPATCH_NOTEBOOKS: DispatchNotebook[] = []

export const DEFAULT_DISPATCH_STATE: DispatchState = {
  tasks: [],
  notebooks: DEFAULT_DISPATCH_NOTEBOOKS,
  activeTaskId: null,
  deletedTaskIds: {},
  deletedNotebookIds: {},
  lastSyncedAt: null,
  leftCollapsed: false,
  rightCollapsed: false,
  leftWidth: 224,
  rightWidth: 288
}

import {
  clampDispatchNotebook,
  clampDispatchTask,
  clampDispatchWindow,
  clampTombstones,
  isLegacyUnresolvedHostId
} from './dispatch-clamp'
import { normalizeDispatchState } from './dispatch-normalize'

export {
  clampDispatchNotebook,
  clampDispatchTask,
  clampDispatchWindow,
  clampTombstones,
  isLegacyUnresolvedHostId,
  normalizeDispatchState
}

export function createDispatchId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

export function dispatchStatusLabel(status: DispatchWindowStatus): string {
  if (status === 'working') {
    return '干活中'
  }
  if (status === 'waiting') {
    return '等你回'
  }
  if (status === 'done') {
    return '干完了'
  }
  return '空闲'
}

export function getDispatchAttentionCount(state: DispatchState): {
  waitingCount: number
  unreadCount: number
} {
  let waitingCount = 0
  let unreadCount = 0
  for (const task of state.tasks) {
    if (!task.unread) {
      continue
    }
    const activeWin = task.windows[task.activeWindowIndex] ?? task.windows[0]
    const anyWaiting = task.windows.some((w) => w.status === 'waiting')
    const anyDone = task.windows.some((w) => w.status === 'done')
    if (anyWaiting || activeWin?.status === 'waiting') {
      waitingCount += 1
      unreadCount += 1
    } else if (anyDone || activeWin?.status === 'done') {
      unreadCount += 1
    }
  }
  return { waitingCount, unreadCount }
}

import {
  resolveDispatchTaskStatus,
  sortDispatchTasksForDisplay,
  sortDispatchWindowsForDisplay
} from './dispatch-gemini-live-state'
export { resolveDispatchTaskStatus, sortDispatchTasksForDisplay, sortDispatchWindowsForDisplay }

export function filterDispatchTasks(
  tasks: readonly DispatchTask[],
  filter: DispatchTaskFilter
): DispatchTask[] {
  return tasks.filter((task) => {
    if (filter === 'working') {
      return (
        Boolean(task.geminiGenerating) ||
        task.windows.some((w) => !w.closed && w.status === 'working')
      )
    }
    if (filter === 'attention') {
      const hasWaiting = task.windows.some((w) => !w.closed && w.status === 'waiting')
      if (task.geminiGenerating && !hasWaiting) {
        return false
      }
      return (
        task.unread ||
        Boolean(task.geminiReplyReady) ||
        hasWaiting ||
        task.windows.some((w) => !w.closed && w.status === 'done')
      )
    }
    return true
  })
}

export function formatCleanBranchName(raw?: string | null): string {
  if (!raw) {
    return ''
  }
  return raw
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(/^refs\/remotes\/origin\//, '')
    .trim()
}

export function normalizeNotebookKey(name: string): string {
  return name.trim().toLowerCase()
}

export function notebookIdFromName(name: string): string {
  const key = normalizeNotebookKey(name)
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `nb_auto_${(hash >>> 0).toString(36)}`
}

export function isGeminiSpecificUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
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
    const isBlankRoot =
      cleanPath === '/' || cleanPath === '/app' || /^\/u\/\d+(\/app)?$/.test(cleanPath)
    if (isBlankRoot && parsed.search.length <= 1) {
      return false
    }
    return true
  } catch {
    return false
  }
}

export function isGeminiConversationUrl(url: string): boolean {
  return isGeminiSpecificUrl(url)
}

export function formatGeminiShortLabel(
  task: Pick<DispatchTask, 'notebookName' | 'geminiUrl' | 'geminiTitle'>
): string {
  if (task.notebookName) {
    return task.notebookName
  }
  if (task.geminiTitle && task.geminiTitle !== 'Google Gemini' && task.geminiTitle !== 'Gemini') {
    return task.geminiTitle
  }
  try {
    const parsed = new URL(task.geminiUrl)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const tail = parts.at(-1)
    if (tail && tail !== 'app') {
      return `对话 ${tail.slice(0, 8)}`
    }
  } catch {
    // Ignore malformed URL.
  }
  return '新对话'
}

export function summarizePromptTitle(prompt: string, fallback = '新任务'): string {
  const line = prompt
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean)
  if (!line) {
    return fallback
  }
  return line.length > 22 ? `${line.slice(0, 22)}…` : line
}

export function buildReturnToGeminiMessage(
  win: DispatchWindowRef,
  summary: string,
  approval?: { title: string; decision: string } | null
): string {
  const safeLabel = sanitizeForGeminiReturn(win.label)
  const safeSummary = sanitizeForGeminiReturn(summary)
  const header = approval
    ? `已按你刚才的建议确认了「${sanitizeForGeminiReturn(approval.title)}」（选择：${sanitizeForGeminiReturn(approval.decision)}），本地开发窗口（${safeLabel}）已执行完毕（状态：${dispatchStatusLabel(win.status)}，仅做方案评审，不需要你执行外部操作）：`
    : `以下是本地开发窗口（${safeLabel}）刚整理的文字进展（状态：${dispatchStatusLabel(win.status)}，仅做方案评审，不需要你执行外部操作）：`
  return [
    header,
    '',
    safeSummary,
    '',
    '请确认这一步是否已经收口，并直接告诉我下一步怎么推进（如需继续派发任务，请直接给出下一份执行指令）。'
  ].join('\n')
}

export function mapRawAgentStatus(raw: string | undefined): DispatchWindowStatus {
  if (raw === 'working') {
    return 'working'
  }
  if (raw === 'waiting' || raw === 'blocked' || raw === 'permission') {
    return 'waiting'
  }
  if (raw === 'done') {
    return 'done'
  }
  return 'idle'
}

export function isDispatchTaskClosed(task: Pick<DispatchTask, 'windows'>): boolean {
  return task.windows.length > 0 && task.windows.every((win) => win.closed === true)
}
