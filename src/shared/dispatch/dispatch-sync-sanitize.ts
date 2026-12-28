import {
  clampDispatchNotebook,
  clampDispatchTask,
  clampDispatchWindow,
  clampTombstones
} from './dispatch-clamp'
import {
  DISPATCH_LIMITS,
  LEGACY_UNRESOLVED_PREFIX,
  type DispatchNotebook,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import {
  EMPTY_DISPATCH_SYNC_PAYLOAD,
  mergeDispatchSyncPayloads,
  type DispatchSyncPayload,
  type SyncedDispatchTask,
  type SyncedDispatchWindowRef
} from './dispatch-sync'

export function toSyncedWindow(raw: DispatchWindowRef): SyncedDispatchWindowRef {
  const clamped = clampDispatchWindow(raw)
  const {
    hostId: _hostId,
    status: _status,
    closed: _closed,
    crossDeviceUnavailable: _unavail,
    ...rest
  } = clamped
  const hostRuntimeId =
    rest.hostRuntimeId || `${LEGACY_UNRESOLVED_PREFIX}${raw.hostId || 'unknown'}`
  return { ...rest, hostRuntimeId }
}

export function toSyncedTask(raw: DispatchTask): SyncedDispatchTask {
  const clamped = clampDispatchTask(raw)
  const {
    unread: _unread,
    geminiGenerating: _gen,
    geminiReplyReady: _ready,
    windows,
    ...rest
  } = clamped
  return { ...rest, windows: windows.map(toSyncedWindow) }
}

function strProp(obj: object, key: string): string | undefined {
  if (!(key in obj)) {
    return undefined
  }
  const v = Reflect.get(obj, key)
  return typeof v === 'string' ? v : undefined
}

function numProp(obj: object, key: string): number | undefined {
  if (!(key in obj)) {
    return undefined
  }
  const v = Reflect.get(obj, key)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function isNotebookRecord(item: unknown): item is DispatchNotebook {
  if (!item || typeof item !== 'object') {
    return false
  }
  const id = strProp(item, 'id')
  return Boolean(id) && strProp(item, 'name') !== undefined && strProp(item, 'url') !== undefined
}

function sanitizeTombstoneRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') {
    return {}
  }
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === 'string' && k && typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
    }
  }
  return clampTombstones(out, DISPATCH_LIMITS.maxTombstones)
}

function salvageWindow(raw: unknown): SyncedDispatchWindowRef | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const id = strProp(raw, 'id')
  if (!id) {
    return null
  }
  const rawHostRuntimeId = strProp(raw, 'hostRuntimeId')
  const rawHostId = strProp(raw, 'hostId')
  const hostRuntimeId = rawHostRuntimeId
    ? rawHostRuntimeId
    : rawHostId
      ? `${LEGACY_UNRESOLVED_PREFIX}${rawHostId}`
      : `${LEGACY_UNRESOLVED_PREFIX}unknown`
  const kind = strProp(raw, 'kind') === 'bot' ? 'bot' : 'project'
  const clamped = clampDispatchWindow({
    id,
    kind,
    hostRuntimeId,
    hostId: rawHostId,
    hostLabel: strProp(raw, 'hostLabel') ?? '',
    repoId: strProp(raw, 'repoId'),
    repoName: strProp(raw, 'repoName'),
    worktreeId: strProp(raw, 'worktreeId'),
    worktreeName: strProp(raw, 'worktreeName'),
    tabId: strProp(raw, 'tabId'),
    paneKey: strProp(raw, 'paneKey'),
    terminalHandle: strProp(raw, 'terminalHandle'),
    orcaSessionId: strProp(raw, 'orcaSessionId'),
    botId: strProp(raw, 'botId'),
    botName: strProp(raw, 'botName'),
    botSessionId: strProp(raw, 'botSessionId'),
    agent: strProp(raw, 'agent') ?? 'antigravity',
    label: strProp(raw, 'label') ?? '',
    lastSummary: strProp(raw, 'lastSummary'),
    status: 'idle'
  })
  return toSyncedWindow(clamped)
}

function salvageTask(raw: unknown): SyncedDispatchTask | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const id = strProp(raw, 'id')
  const title = strProp(raw, 'title')
  const geminiUrl = strProp(raw, 'geminiUrl')
  if (!id || title === undefined || geminiUrl === undefined) {
    return null
  }
  const rawWindows = 'windows' in raw ? raw.windows : undefined
  const windows = (Array.isArray(rawWindows) ? rawWindows : [])
    .map(salvageWindow)
    .filter((w): w is SyncedDispatchWindowRef => w !== null)
    .slice(0, DISPATCH_LIMITS.maxWindows)
  const maxIdx = Math.max(0, windows.length - 1)
  const idxVal = numProp(raw, 'activeWindowIndex')
  const rawIdx = idxVal !== undefined && Number.isInteger(idxVal) ? idxVal : 0
  const createdAt = numProp(raw, 'createdAt') ?? Date.now()
  const updatedAt = numProp(raw, 'updatedAt') ?? createdAt
  const notebookId = strProp(raw, 'notebookId')
  const notebookName = strProp(raw, 'notebookName')
  return {
    id: id.slice(0, DISPATCH_LIMITS.id),
    title: title.slice(0, DISPATCH_LIMITS.title),
    geminiUrl: geminiUrl.slice(0, DISPATCH_LIMITS.geminiUrl),
    geminiTitle: (strProp(raw, 'geminiTitle') ?? 'Google Gemini').slice(
      0,
      DISPATCH_LIMITS.geminiTitle
    ),
    ...(notebookId !== undefined ? { notebookId: notebookId.slice(0, DISPATCH_LIMITS.id) } : {}),
    ...(notebookName !== undefined
      ? { notebookName: notebookName.slice(0, DISPATCH_LIMITS.notebookName) }
      : {}),
    windows,
    activeWindowIndex: Math.min(maxIdx, Math.max(0, rawIdx)),
    createdAt,
    updatedAt
  }
}

/** Salvages valid tasks/notebooks individually so one bad record never wipes the whole store. */
export function sanitizeDispatchSyncPayload(raw: unknown, now = Date.now()): DispatchSyncPayload {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_DISPATCH_SYNC_PAYLOAD }
  }
  const tasksRaw = 'tasks' in raw ? raw.tasks : undefined
  const notebooksRaw = 'notebooks' in raw ? raw.notebooks : undefined
  const deletedTasksRaw = 'deletedTaskIds' in raw ? raw.deletedTaskIds : undefined
  const deletedNotebooksRaw = 'deletedNotebookIds' in raw ? raw.deletedNotebookIds : undefined
  const returnedRaw = 'returnedToGemini' in raw ? raw.returnedToGemini : undefined
  const sentRaw = 'sentToOrca' in raw ? raw.sentToOrca : undefined
  const sanitizeMarks = (val: unknown): string[] | undefined => {
    if (!Array.isArray(val)) {
      return undefined
    }
    const list = val.filter(
      (x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128
    )
    return list.length > 0 ? list.slice(-200) : undefined
  }
  const returnedToGemini = sanitizeMarks(returnedRaw)
  const sentToOrca = sanitizeMarks(sentRaw)
  const tasks = Array.isArray(tasksRaw)
    ? tasksRaw
        .map(salvageTask)
        .filter((t): t is SyncedDispatchTask => t !== null)
        .slice(0, DISPATCH_LIMITS.maxTasks)
    : []
  const notebooks = Array.isArray(notebooksRaw)
    ? notebooksRaw
        .filter(isNotebookRecord)
        .map(clampDispatchNotebook)
        .slice(0, DISPATCH_LIMITS.maxNotebooks)
    : []
  return mergeDispatchSyncPayloads(
    EMPTY_DISPATCH_SYNC_PAYLOAD,
    {
      version: 1,
      tasks,
      notebooks,
      deletedTaskIds: sanitizeTombstoneRecord(deletedTasksRaw),
      deletedNotebookIds: sanitizeTombstoneRecord(deletedNotebooksRaw),
      ...(returnedToGemini ? { returnedToGemini } : {}),
      ...(sentToOrca ? { sentToOrca } : {})
    },
    now
  )
}
