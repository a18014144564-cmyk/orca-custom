import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import {
  extractMobileStructuredSessionId,
  type MobileArchivedCodexThread
} from './mobile-codex-thread-archive'
import type { MobileRunningDevicePlatform, MobileRunningWindowItem } from './mobile-running-tree'

export function collectRecentRunningItems(
  rawItems: readonly MobileRunningWindowItem[],
  hidden: Iterable<MobileRunningWindowItem>,
  catalog: readonly HostCatalogEntry[],
  platformOf: (hostId: string) => MobileRunningDevicePlatform,
  archive: readonly MobileArchivedCodexThread[] = []
): MobileRunningWindowItem[] {
  const sessionKey = (item: MobileRunningWindowItem) => {
    const agent = item.agentRow?.entry.agent
    const id =
      item.botRow?.kind === 'bot'
        ? item.botRow.bot?.chatSessionId
        : extractMobileStructuredSessionId(agent?.paneKey, agent?.orcaSessionId)
    return id ? JSON.stringify([item.hostId, id]) : item.key
  }
  const seen = new Set(rawItems.map(sessionKey))
  const recentItems: MobileRunningWindowItem[] = []
  for (const item of hidden) {
    const key = sessionKey(item)
    if (!seen.has(key)) {
      seen.add(key)
      recentItems.push(item)
    }
  }
  const hosts = new Map(catalog.map((host) => [host.id, host]))
  for (const thread of archive) {
    const host = hosts.get(thread.hostId)
    const key = JSON.stringify([thread.hostId, thread.sessionId])
    if (
      !host ||
      !thread.sessionId ||
      seen.has(key) ||
      !Number.isFinite(thread.timestamp) ||
      thread.timestamp <= 0
    ) {
      continue
    }
    seen.add(key)
    recentItems.push({
      key: thread.key,
      kind: 'project',
      status: 'idle',
      title: thread.title,
      subtitle: thread.projectName,
      hostId: host.id,
      deviceName: host.name,
      platform: platformOf(host.id),
      lastActivityAt: thread.timestamp,
      unread: false,
      historyTarget: {
        host,
        worktreeId: thread.worktreeId,
        archivedSessionId: thread.sessionId,
        archivedAgentType: thread.agentType
      }
    })
  }
  return recentItems.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
}
