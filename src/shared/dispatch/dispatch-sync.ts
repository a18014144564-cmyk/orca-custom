import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  clampDispatchNotebook,
  clampDispatchTask,
  clampDispatchWindow,
  clampTombstones
} from './dispatch-clamp'
import {
  DISPATCH_LIMITS,
  type DispatchNotebook,
  type DispatchState,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import { mergeDispatchNotebooks } from './dispatch-notebooks'
import { exportDispatchSentMarks, mergeDispatchSentMarks } from './dispatch-sent-marks'
import { sanitizeDispatchSyncPayload, toSyncedTask } from './dispatch-sync-sanitize'

export { sanitizeDispatchSyncPayload }

export const DISPATCH_SYNC_FILENAME = 'dispatch-state.json'
export const DISPATCH_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_TASKS = DISPATCH_LIMITS.maxTasks
const MAX_NOTEBOOKS = DISPATCH_LIMITS.maxNotebooks

/** Wire shape for a window ref: relative hostId, live status, and closed state stay local-only. */
export type SyncedDispatchWindowRef = Omit<
  DispatchWindowRef,
  'hostId' | 'status' | 'closed' | 'crossDeviceUnavailable'
>

/** Wire shape for a task: unread stays local-only so peers never overwrite read state. */
export type SyncedDispatchTask = Omit<DispatchTask, 'windows' | 'unread'> & {
  windows: SyncedDispatchWindowRef[]
}

export type DispatchSyncPayload = {
  version: 1
  tasks: SyncedDispatchTask[]
  notebooks: DispatchNotebook[]
  deletedTaskIds: Record<string, number>
  deletedNotebookIds: Record<string, number>
  returnedToGemini?: string[]
  sentToOrca?: string[]
}

export const EMPTY_DISPATCH_SYNC_PAYLOAD: DispatchSyncPayload = {
  version: 1,
  tasks: [],
  notebooks: [],
  deletedTaskIds: {},
  deletedNotebookIds: {}
}

const WindowRefSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(DISPATCH_LIMITS.id),
    kind: z.enum(['project', 'bot']),
    hostRuntimeId: z.string().min(1).max(DISPATCH_LIMITS.hostRuntimeId),
    hostLabel: z.string().max(DISPATCH_LIMITS.hostLabel),
    repoId: z.string().max(DISPATCH_LIMITS.repoId).optional(),
    repoName: z.string().max(DISPATCH_LIMITS.repoName).optional(),
    worktreeId: z.string().max(DISPATCH_LIMITS.worktreeId).optional(),
    worktreeName: z.string().max(DISPATCH_LIMITS.worktreeName).optional(),
    tabId: z.string().max(DISPATCH_LIMITS.refId).optional(),
    paneKey: z.string().max(DISPATCH_LIMITS.refId).optional(),
    terminalHandle: z.string().max(DISPATCH_LIMITS.refId).optional(),
    orcaSessionId: z.string().max(DISPATCH_LIMITS.refId).optional(),
    botId: z.string().max(DISPATCH_LIMITS.refId).optional(),
    botName: z.string().max(DISPATCH_LIMITS.refId).optional(),
    botSessionId: z.string().max(DISPATCH_LIMITS.refId).optional(),
    agent: z.string().max(DISPATCH_LIMITS.agent),
    label: z.string().max(DISPATCH_LIMITS.label),
    lastSummary: z.string().max(DISPATCH_LIMITS.lastSummary).optional()
  })
)

const TaskSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(DISPATCH_LIMITS.id),
    title: z.string().max(DISPATCH_LIMITS.title),
    geminiUrl: z.string().max(DISPATCH_LIMITS.geminiUrl),
    geminiTitle: z.string().max(DISPATCH_LIMITS.geminiTitle),
    notebookId: z.string().max(DISPATCH_LIMITS.id).optional(),
    notebookName: z.string().max(DISPATCH_LIMITS.notebookName).optional(),
    windows: z.array(WindowRefSchema).max(DISPATCH_LIMITS.maxWindows),
    activeWindowIndex: z
      .number()
      .int()
      .min(0)
      .max(DISPATCH_LIMITS.maxWindows - 1),
    createdAt: z.number().finite(),
    updatedAt: z.number().finite()
  })
)

const NotebookSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(DISPATCH_LIMITS.id),
    name: z.string().max(DISPATCH_LIMITS.notebookName),
    url: z.string().max(DISPATCH_LIMITS.geminiUrl),
    updatedAt: z.number().finite().optional()
  })
)

export const DispatchSyncPayloadSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    tasks: z.array(TaskSchema).max(MAX_TASKS),
    notebooks: z.array(NotebookSchema).max(MAX_NOTEBOOKS),
    deletedTaskIds: z.record(z.string().max(DISPATCH_LIMITS.id), z.number().finite()),
    deletedNotebookIds: z.record(z.string().max(DISPATCH_LIMITS.id), z.number().finite()),
    returnedToGemini: z.array(z.string().min(1).max(128)).max(200).optional(),
    sentToOrca: z.array(z.string().min(1).max(128)).max(200).optional()
  })
)

export const DispatchMergeParams = lazyZodSchema(() =>
  z.object({
    state: DispatchSyncPayloadSchema
  })
)

function mergeTombstones(
  a: Record<string, number>,
  b: Record<string, number>,
  now: number
): Record<string, number> {
  const cutoff = now - DISPATCH_TOMBSTONE_TTL_MS
  const merged: Record<string, number> = {}
  for (const src of [a, b]) {
    for (const [id, ts] of Object.entries(src)) {
      if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < cutoff) {
        continue
      }
      if (merged[id] === undefined || ts > merged[id]) {
        merged[id] = ts
      }
    }
  }
  return clampTombstones(merged, DISPATCH_LIMITS.maxTombstones)
}

/** Deterministic last-write-wins merge with tombstones so Win, Mac, and mobile converge safely. */
export function mergeDispatchSyncPayloads(
  base: DispatchSyncPayload,
  incoming: DispatchSyncPayload,
  now = Date.now()
): DispatchSyncPayload {
  const deletedTaskIds = mergeTombstones(base.deletedTaskIds, incoming.deletedTaskIds, now)
  const deletedNotebookIds = mergeTombstones(
    base.deletedNotebookIds,
    incoming.deletedNotebookIds,
    now
  )

  const taskMap = new Map<string, SyncedDispatchTask>()
  for (const task of [...base.tasks, ...incoming.tasks]) {
    const existing = taskMap.get(task.id)
    if (!existing || task.updatedAt >= existing.updatedAt) {
      taskMap.set(task.id, task)
    }
  }
  const tasks = Array.from(taskMap.values())
    .filter((task) => {
      const deletedAt = deletedTaskIds[task.id]
      return deletedAt === undefined || task.updatedAt > deletedAt
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_TASKS)

  const notebooks = mergeDispatchNotebooks(
    [...base.notebooks, ...incoming.notebooks],
    deletedNotebookIds
  )

  const mergeMarkList = (a?: readonly string[], b?: readonly string[]): string[] | undefined => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const item of [...(a ?? []), ...(b ?? [])]) {
      if (typeof item === 'string' && item.length > 0 && item.length <= 128 && !seen.has(item)) {
        seen.add(item)
        out.push(item)
      }
    }
    return out.length > 0 ? out.slice(-200) : undefined
  }
  const returnedToGemini = mergeMarkList(base.returnedToGemini, incoming.returnedToGemini)
  const sentToOrca = mergeMarkList(base.sentToOrca, incoming.sentToOrca)

  return {
    version: 1,
    tasks,
    notebooks,
    deletedTaskIds,
    deletedNotebookIds,
    ...(returnedToGemini ? { returnedToGemini } : {}),
    ...(sentToOrca ? { sentToOrca } : {})
  }
}

export function extractDispatchSyncPayload(state: DispatchState): DispatchSyncPayload {
  const marks = exportDispatchSentMarks()
  return {
    version: 1,
    tasks: state.tasks.slice(0, MAX_TASKS).map(toSyncedTask),
    notebooks: state.notebooks.slice(0, MAX_NOTEBOOKS).map(clampDispatchNotebook),
    deletedTaskIds: clampTombstones(state.deletedTaskIds ?? {}, DISPATCH_LIMITS.maxTombstones),
    deletedNotebookIds: clampTombstones(
      state.deletedNotebookIds ?? {},
      DISPATCH_LIMITS.maxTombstones
    ),
    ...(marks.returnedToGemini.length > 0 ? { returnedToGemini: marks.returnedToGemini } : {}),
    ...(marks.sentToOrca.length > 0 ? { sentToOrca: marks.sentToOrca } : {})
  }
}

/** Applies a merged wire payload while preserving local-only status, unread, and cached hostId. */
export function applyDispatchSyncPayload(
  prev: DispatchState,
  merged: DispatchSyncPayload,
  syncedAt = Date.now()
): DispatchState {
  mergeDispatchSentMarks({
    returnedToGemini: merged.returnedToGemini,
    sentToOrca: merged.sentToOrca
  })
  const prevTaskById = new Map(prev.tasks.map((t) => [t.id, t]))
  const tasks: DispatchTask[] = merged.tasks.map((synced) => {
    const prevTask = prevTaskById.get(synced.id)
    const prevWinById = new Map((prevTask?.windows ?? []).map((w) => [w.id, w]))
    const windows: DispatchWindowRef[] = synced.windows.map((sw) => {
      const prevWin = prevWinById.get(sw.id)
      return clampDispatchWindow({
        ...sw,
        hostId: prevWin?.hostId,
        status: prevWin?.status ?? 'idle',
        ...(prevWin?.closed ? { closed: true } : {})
      })
    })
    return clampDispatchTask({
      ...synced,
      windows,
      unread: prevTask?.unread ?? false
    })
  })
  const activeTaskId =
    prev.activeTaskId && tasks.some((t) => t.id === prev.activeTaskId)
      ? prev.activeTaskId
      : (tasks[0]?.id ?? null)
  return {
    ...prev,
    tasks,
    notebooks: merged.notebooks,
    deletedTaskIds: merged.deletedTaskIds,
    deletedNotebookIds: merged.deletedNotebookIds,
    activeTaskId,
    lastSyncedAt: syncedAt
  }
}

export function areDispatchSyncPayloadsEqual(
  a: DispatchSyncPayload,
  b: DispatchSyncPayload
): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
