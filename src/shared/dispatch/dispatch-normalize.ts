import { clampDispatchNotebook, clampDispatchTask, clampTombstones } from './dispatch-clamp'
import {
  DEFAULT_DISPATCH_NOTEBOOKS,
  DEFAULT_DISPATCH_STATE,
  DISPATCH_LIMITS,
  type DispatchNotebook,
  type DispatchState,
  type DispatchTask
} from './dispatch-model'

function clampWidth(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(max, Math.max(min, Math.round(value)))
}

function toNumberRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') {
    return {}
  }
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
    }
  }
  return clampTombstones(out)
}

function isTaskLike(item: unknown): item is DispatchTask {
  if (!item || typeof item !== 'object') {
    return false
  }
  return (
    'id' in item &&
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    'title' in item &&
    typeof item.title === 'string' &&
    'geminiUrl' in item &&
    typeof item.geminiUrl === 'string' &&
    'windows' in item &&
    Array.isArray(item.windows)
  )
}

function isNotebookLike(item: unknown): item is DispatchNotebook {
  if (!item || typeof item !== 'object') {
    return false
  }
  return (
    'id' in item &&
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    'name' in item &&
    typeof item.name === 'string' &&
    'url' in item &&
    typeof item.url === 'string'
  )
}

export function normalizeDispatchState(raw: unknown): DispatchState {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_DISPATCH_STATE }
  }
  const tasksRaw = 'tasks' in raw ? raw.tasks : undefined
  const notebooksRaw = 'notebooks' in raw ? raw.notebooks : undefined
  const activeRaw = 'activeTaskId' in raw ? raw.activeTaskId : undefined
  const deletedTasksRaw = 'deletedTaskIds' in raw ? raw.deletedTaskIds : undefined
  const deletedNotebooksRaw = 'deletedNotebookIds' in raw ? raw.deletedNotebookIds : undefined
  const lastSyncedRaw = 'lastSyncedAt' in raw ? raw.lastSyncedAt : undefined
  const leftCollapsedRaw = 'leftCollapsed' in raw ? raw.leftCollapsed : undefined
  const rightCollapsedRaw = 'rightCollapsed' in raw ? raw.rightCollapsed : undefined
  const leftWidthRaw = 'leftWidth' in raw ? raw.leftWidth : undefined
  const rightWidthRaw = 'rightWidth' in raw ? raw.rightWidth : undefined

  const tasks = Array.isArray(tasksRaw)
    ? tasksRaw.filter(isTaskLike).slice(0, DISPATCH_LIMITS.maxTasks).map(clampDispatchTask)
    : []
  const notebooks = Array.isArray(notebooksRaw)
    ? notebooksRaw
        .filter(isNotebookLike)
        .slice(0, DISPATCH_LIMITS.maxNotebooks)
        .map(clampDispatchNotebook)
    : DEFAULT_DISPATCH_NOTEBOOKS
  const activeTaskId =
    typeof activeRaw === 'string' && tasks.some((t) => t.id === activeRaw)
      ? activeRaw
      : (tasks[0]?.id ?? null)

  return {
    tasks,
    notebooks: notebooks.length > 0 ? notebooks : DEFAULT_DISPATCH_NOTEBOOKS,
    activeTaskId,
    deletedTaskIds: toNumberRecord(deletedTasksRaw),
    deletedNotebookIds: toNumberRecord(deletedNotebooksRaw),
    lastSyncedAt:
      typeof lastSyncedRaw === 'number' && Number.isFinite(lastSyncedRaw) ? lastSyncedRaw : null,
    leftCollapsed: leftCollapsedRaw === true,
    rightCollapsed: rightCollapsedRaw === true,
    leftWidth: clampWidth(leftWidthRaw, DEFAULT_DISPATCH_STATE.leftWidth, 180, 420),
    rightWidth: clampWidth(rightWidthRaw, DEFAULT_DISPATCH_STATE.rightWidth, 240, 480)
  }
}
