import { ORCA_BROWSER_BLANK_URL } from '../browser/browser-blank-page'
import type { BrowserWorkspace } from '../browser/workspaces/browser-workspace-types'
import type { PersistedBrowserPage, WorkspaceSessionState } from './workspace-session-state-types'

/** A saved layout stub without a tab or a page would be minted into the active group on every load. */
export function withoutAbandonedBrowserShells(
  session: WorkspaceSessionState,
  worktreeId: string,
  records: BrowserWorkspace[]
): BrowserWorkspace[] {
  const entries = session.unifiedTabs?.[worktreeId]
  if (!entries?.length || !session.tabGroups?.[worktreeId]?.length) {
    return records
  }
  const placed = new Set(
    entries.filter((tab) => tab.contentType === 'browser').map((tab) => tab.entityId)
  )
  const kept = records.filter(
    (record) =>
      placed.has(record.id) ||
      record.clientHost ||
      record.docLocation ||
      record.label ||
      record.loading ||
      record.loadError ||
      record.canGoBack ||
      record.canGoForward ||
      (record.title && record.title !== 'New Tab') ||
      (record.url && record.url !== 'about:blank' && record.url !== ORCA_BROWSER_BLANK_URL) ||
      session.browserPagesByWorkspace?.[record.id]?.length
  )
  return kept.length === records.length ? records : kept
}

function isSubsetOf(subset: ReadonlySet<string>, superset: ReadonlySet<string>): boolean {
  if (subset.size > superset.size) {
    return false
  }
  for (const id of subset) {
    if (!superset.has(id)) {
      return false
    }
  }
  return true
}

/**
 * Finds duplicate workspaces whose saved page records are a subset of a surviving workspace's
 * page records. Rows without page records are left untouched so no record is ever dropped.
 */
export function findDroppedDuplicateWorkspaces(
  workspaces: readonly BrowserWorkspace[],
  pagesByWorkspace: Record<string, PersistedBrowserPage[]> | undefined
): Map<string, string> {
  const droppedToWinner = new Map<string, string>()
  if (!pagesByWorkspace) {
    return droppedToWinner
  }
  const seenPageIds = new Set<string>()
  let hasOverlap = false
  const entries = workspaces.flatMap((ws, index) => {
    const pages = pagesByWorkspace[ws.id]
    if (!pages?.length) {
      return []
    }
    const pageIds = new Set(pages.map((page) => page.id))
    for (const id of pageIds) {
      hasOverlap ||= seenPageIds.has(id)
      seenPageIds.add(id)
    }
    return [
      {
        ws,
        pageIds,
        hostNamed: pageIds.has(ws.id),
        hasRemoteEnv: pages.some((page) => Boolean(page.browserRuntimeEnvironmentId?.trim())),
        index
      }
    ]
  })
  if (!hasOverlap || entries.length < 2) {
    return droppedToWinner
  }
  entries.sort(
    (a, b) =>
      b.pageIds.size - a.pageIds.size ||
      Number(b.hostNamed) - Number(a.hostNamed) ||
      Number(b.hasRemoteEnv) - Number(a.hasRemoteEnv) ||
      a.index - b.index
  )
  const kept: typeof entries = []
  for (const entry of entries) {
    const winner = kept.find((candidate) => isSubsetOf(entry.pageIds, candidate.pageIds))
    if (winner) {
      droppedToWinner.set(entry.ws.id, winner.ws.id)
    } else {
      kept.push(entry)
    }
  }
  return droppedToWinner
}
