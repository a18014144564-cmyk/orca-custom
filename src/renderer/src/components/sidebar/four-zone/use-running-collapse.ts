import { useCallback, useState } from 'react'
import type { DesktopRunningSectionBucket } from './sidebar-running-filters'

export function useRunningCollapse() {
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [collapsedSections, setCollapsedSections] = useState<
    ReadonlySet<DesktopRunningSectionBucket>
  >(() => new Set())

  const toggleKeyInSet = <T>(prev: ReadonlySet<T>, key: T): ReadonlySet<T> => {
    const next = new Set(prev)
    if (next.has(key)) {
      next.delete(key)
    } else {
      next.add(key)
    }
    return next
  }

  const toggleGroupCollapsed = useCallback(
    (groupKey: string) => setCollapsedGroups((prev) => toggleKeyInSet(prev, groupKey)),
    []
  )

  const toggleSectionCollapsed = useCallback(
    (bucket: DesktopRunningSectionBucket) =>
      setCollapsedSections((prev) => toggleKeyInSet(prev, bucket)),
    []
  )

  return { collapsedGroups, collapsedSections, toggleGroupCollapsed, toggleSectionCollapsed }
}
