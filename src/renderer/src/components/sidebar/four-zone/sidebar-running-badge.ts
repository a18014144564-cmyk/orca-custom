import { useEffect, useSyncExternalStore } from 'react'
import type { DesktopRunningWindowsModel } from './sidebar-running-windows'

type Counts = Pick<DesktopRunningWindowsModel, 'activeCount' | 'attentionCount'>
let counts: Counts | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(next: Counts | null): void {
  counts = next
  for (const listener of listeners) {
    listener()
  }
}

export function usePublishRunningCounts({ activeCount, attentionCount }: Counts): void {
  useEffect(() => {
    publish({ activeCount, attentionCount })
  }, [activeCount, attentionCount])
  useEffect(() => () => publish(null), [])
}

export function useRunningPaneCounts(): Counts | null {
  return useSyncExternalStore(
    subscribe,
    () => counts,
    () => null
  )
}
