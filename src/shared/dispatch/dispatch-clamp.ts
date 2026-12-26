import {
  createDispatchId,
  DEFAULT_GEMINI_URL,
  DISPATCH_LIMITS,
  LEGACY_UNRESOLVED_PREFIX,
  type DispatchNotebook,
  type DispatchTask,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from './dispatch-model'

function clampString(value: unknown, max: number, fallback = ''): string {
  if (typeof value !== 'string') {
    return fallback
  }
  return value.length > max ? value.slice(0, max) : value
}

function clampOptionalString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  return value.length > max ? value.slice(0, max) : value
}

export function isLegacyUnresolvedHostId(hostRuntimeId: string | undefined): boolean {
  return !hostRuntimeId || hostRuntimeId.startsWith(LEGACY_UNRESOLVED_PREFIX)
}

function pickOptionalString(obj: object, key: string, max: number): Record<string, string> {
  if (!(key in obj)) {
    return {}
  }
  const val = clampOptionalString(Reflect.get(obj, key), max)
  return val !== undefined ? { [key]: val } : {}
}

export function clampDispatchWindow(raw: DispatchWindowRef): DispatchWindowRef {
  const hostRuntimeId = clampString(raw.hostRuntimeId, DISPATCH_LIMITS.hostRuntimeId)
  const crossDeviceUnavailable =
    raw.crossDeviceUnavailable === true || isLegacyUnresolvedHostId(hostRuntimeId)
  const status: DispatchWindowStatus =
    raw.status === 'working' || raw.status === 'waiting' || raw.status === 'done'
      ? raw.status
      : 'idle'
  return {
    id: clampString(raw.id, DISPATCH_LIMITS.id, createDispatchId('win')),
    kind: raw.kind === 'bot' ? 'bot' : 'project',
    hostRuntimeId,
    ...(typeof raw.hostId === 'string' && raw.hostId
      ? { hostId: clampString(raw.hostId, DISPATCH_LIMITS.refId) }
      : {}),
    hostLabel: clampString(raw.hostLabel, DISPATCH_LIMITS.hostLabel),
    ...(crossDeviceUnavailable ? { crossDeviceUnavailable: true } : {}),
    ...pickOptionalString(raw, 'repoId', DISPATCH_LIMITS.repoId),
    ...pickOptionalString(raw, 'repoName', DISPATCH_LIMITS.repoName),
    ...pickOptionalString(raw, 'worktreeId', DISPATCH_LIMITS.worktreeId),
    ...pickOptionalString(raw, 'worktreeName', DISPATCH_LIMITS.worktreeName),
    ...pickOptionalString(raw, 'tabId', DISPATCH_LIMITS.refId),
    ...pickOptionalString(raw, 'paneKey', DISPATCH_LIMITS.refId),
    ...pickOptionalString(raw, 'terminalHandle', DISPATCH_LIMITS.refId),
    ...pickOptionalString(raw, 'orcaSessionId', DISPATCH_LIMITS.refId),
    ...pickOptionalString(raw, 'botId', DISPATCH_LIMITS.refId),
    ...pickOptionalString(raw, 'botName', DISPATCH_LIMITS.refId),
    ...pickOptionalString(raw, 'botSessionId', DISPATCH_LIMITS.refId),
    agent: clampString(raw.agent, DISPATCH_LIMITS.agent, 'antigravity'),
    label: clampString(raw.label, DISPATCH_LIMITS.label),
    status,
    ...(raw.closed === true ? { closed: true } : {}),
    ...pickOptionalString(raw, 'lastSummary', DISPATCH_LIMITS.lastSummary)
  }
}

export function clampDispatchTask(raw: DispatchTask): DispatchTask {
  const windows = (Array.isArray(raw.windows) ? raw.windows : [])
    .filter(
      (w): w is DispatchWindowRef => Boolean(w) && typeof w === 'object' && typeof w.id === 'string'
    )
    .slice(0, DISPATCH_LIMITS.maxWindows)
    .map(clampDispatchWindow)
  const maxIndex = Math.max(0, windows.length - 1)
  const rawIndex =
    typeof raw.activeWindowIndex === 'number' && Number.isInteger(raw.activeWindowIndex)
      ? raw.activeWindowIndex
      : 0
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now()
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt
  return {
    id: clampString(raw.id, DISPATCH_LIMITS.id, createDispatchId('task')),
    title: clampString(raw.title, DISPATCH_LIMITS.title, '新任务'),
    geminiUrl: clampString(raw.geminiUrl, DISPATCH_LIMITS.geminiUrl, DEFAULT_GEMINI_URL),
    geminiTitle: clampString(raw.geminiTitle, DISPATCH_LIMITS.geminiTitle, 'Google Gemini'),
    ...pickOptionalString(raw, 'notebookId', DISPATCH_LIMITS.id),
    ...pickOptionalString(raw, 'notebookName', DISPATCH_LIMITS.notebookName),
    windows,
    activeWindowIndex: Math.min(maxIndex, Math.max(0, rawIndex)),
    unread: raw.unread === true,
    createdAt,
    updatedAt
  }
}

export function clampDispatchNotebook(raw: DispatchNotebook): DispatchNotebook {
  return {
    id: clampString(raw.id, DISPATCH_LIMITS.id, createDispatchId('nb')),
    name: clampString(raw.name, DISPATCH_LIMITS.notebookName, '未命名笔记本'),
    url: clampString(raw.url, DISPATCH_LIMITS.geminiUrl, ''),
    ...(typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? { updatedAt: raw.updatedAt }
      : {})
  }
}

export function clampTombstones(
  raw: Record<string, number>,
  maxEntries: number = DISPATCH_LIMITS.maxTombstones
): Record<string, number> {
  const entries = Object.entries(raw)
    .filter(
      ([key, value]) =>
        key.length > 0 &&
        key.length <= DISPATCH_LIMITS.id &&
        typeof value === 'number' &&
        Number.isFinite(value)
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxEntries)
  const result: Record<string, number> = {}
  for (const [key, value] of entries) {
    result[key] = value
  }
  return result
}
