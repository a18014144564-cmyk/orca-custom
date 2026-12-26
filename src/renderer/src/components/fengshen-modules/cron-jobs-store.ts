import { useSyncExternalStore } from 'react'
import {
  buildCronExpressionFromPreset,
  readStoredManagedUserSummary,
  type ManagedCronJob,
  type ManagedCronRunRecord
} from './types'

function storageKey(): string {
  const user = readStoredManagedUserSummary()
  const tenant = (user.tenantName || 'default').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '')
  const uid = user.user_id ?? user.username ?? 'anon'
  return `orca.managedCronJobs.${tenant}.${uid}`
}

function defaultJobs(): ManagedCronJob[] {
  const morningPreset = {
    mode: 'zero_token' as const,
    frequency: 'daily' as const,
    time: '08:00',
    intervalMinutes: 1440
  }
  return [
    {
      id: 'cron_morning_0tok',
      name: '早 8 点经营日盘速览',
      mode: 'zero_token',
      cronExpr: buildCronExpressionFromPreset(morningPreset),
      preset: morningPreset,
      moduleTitle: '站点日运营概览汇总',
      enabled: true,
      lastStatus: 'idle',
      runs: []
    }
  ]
}

function loadJobs(): ManagedCronJob[] {
  if (typeof window === 'undefined') {
    return defaultJobs()
  }
  try {
    const raw = window.sessionStorage.getItem(storageKey())
    if (!raw) {
      return defaultJobs()
    }
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return defaultJobs()
    }
    return parsed.filter(
      (item): item is ManagedCronJob =>
        Boolean(item) && typeof item === 'object' && typeof (item as ManagedCronJob).id === 'string'
    )
  } catch {
    return defaultJobs()
  }
}

function saveJobs(jobs: readonly ManagedCronJob[]): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    // Strip heavy runResult rows before persisting to sessionStorage.
    const slim = jobs.map((job) => ({
      ...job,
      runs: job.runs.slice(0, 20).map(({ runResult: _omit, ...rest }) => rest)
    }))
    window.sessionStorage.setItem(storageKey(), JSON.stringify(slim))
  } catch {
    // Ignore storage quota or private mode failures.
  }
}

let cachedKey = ''
let jobsState: ManagedCronJob[] = []
const listeners = new Set<() => void>()

function ensureLoaded(): ManagedCronJob[] {
  const key = typeof window !== 'undefined' ? storageKey() : 'ssr'
  if (key !== cachedKey) {
    cachedKey = key
    jobsState = loadJobs()
  }
  return jobsState
}

function updateJobs(updater: (prev: ManagedCronJob[]) => ManagedCronJob[]): void {
  const next = updater(ensureLoaded())
  jobsState = next
  saveJobs(next)
  for (const listener of listeners) {
    listener()
  }
}

export function useManagedCronJobs(): ManagedCronJob[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => ensureLoaded(),
    () => defaultJobs()
  )
}

export function upsertManagedCronJob(job: ManagedCronJob): void {
  updateJobs((prev) => {
    const idx = prev.findIndex((item) => item.id === job.id)
    if (idx === -1) {
      return [job, ...prev]
    }
    const next = [...prev]
    next[idx] = { ...prev[idx], ...job }
    return next
  })
}

export function toggleManagedCronJob(jobId: string): void {
  updateJobs((prev) =>
    prev.map((item) => (item.id === jobId ? { ...item, enabled: !item.enabled } : item))
  )
}

export function deleteManagedCronJob(jobId: string): void {
  updateJobs((prev) => prev.filter((item) => item.id !== jobId))
}

export function appendManagedCronRun(jobId: string, record: ManagedCronRunRecord): void {
  updateJobs((prev) =>
    prev.map((item) =>
      item.id === jobId
        ? {
            ...item,
            lastStatus: record.ok ? 'ok' : 'error',
            runs: [record, ...item.runs].slice(0, 20)
          }
        : item
    )
  )
}
