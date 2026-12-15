import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { DesktopRunningWindowItem } from './sidebar-running-tree'

type SyncTabLike = Pick<Tab, 'id' | 'entityId' | 'contentType'>

const indexedTabs = new WeakMap<readonly SyncTabLike[], Map<string, SyncTabLike[]>>()

export function matchingTabs(
  item: DesktopRunningWindowItem,
  tabs: readonly SyncTabLike[]
): readonly SyncTabLike[] {
  let index = indexedTabs.get(tabs)
  if (!index) {
    index = new Map()
    for (const tab of tabs) {
      const tokens = [tab.id, tab.entityId]
      if (tab.contentType === 'agent-session') {
        tokens.push(chatPaneKey(tab.entityId))
      }
      for (const token of new Set(tokens)) {
        const matches = index.get(token) ?? []
        matches.push(tab)
        index.set(token, matches)
      }
    }
    indexedTabs.set(tabs, index)
  }
  const thread = item.thread
  if (!thread) {
    const sid = item.bot?.chatSessionId
    return sid
      ? (index.get(sid) ?? []).filter(
          (tab) => tab.contentType === 'agent-session' && (tab.entityId === sid || tab.id === sid)
        )
      : []
  }
  return [
    ...new Set([...(index.get(thread.tab.id) ?? []), ...(index.get(thread.paneKey) ?? [])])
  ].filter(
    (tab) =>
      tab.id === thread.tab.id ||
      tab.entityId === thread.tab.id ||
      (tab.contentType === 'agent-session' && chatPaneKey(tab.entityId) === thread.paneKey)
  )
}
