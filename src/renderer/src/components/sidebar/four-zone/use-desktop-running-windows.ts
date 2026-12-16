import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { useAllAgentPaneThreads } from '@/components/activity/threads/use-agent-pane-threads'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  useAppStoreWithHostStatuses,
  useRuntimeStatusByEnvironmentId
} from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { getBotHomes, getBotListedWorktreeIdentities } from '../../../../../shared/bots/bot-homes'
import {
  getSettingsFocusedExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { Worktree } from '../../../../../shared/worktree/types'
import { useSidebarHostScopeOptions } from '../worktree-list/controls/use-sidebar-host-scope-options'
import { collectExcludedBotSessionIds } from './sidebar-codex-bot-filter'
import { closeExpiredDesktopRunningChatTabs } from './sidebar-codex-idle-cleanup'
import { resolveCodexZoneHostMeta } from './sidebar-codex-host-groups'
import { classifySidebarHostsByPlatform } from './sidebar-four-zone-model'
import {
  restoreDesktopRunningWindows,
  useDesktopRunningWindowsPrefs
} from './sidebar-running-prefs'
import { publishDesktopRunningTabIndex } from './sidebar-running-tab-sync'
import {
  buildDesktopRunningWindows,
  type DesktopRunningWindowsModel
} from './sidebar-running-windows'

const NO_CHILDREN: ReadonlyMap<string, readonly Worktree[]> = new Map()
const EMPTY_IDENTITIES: ReadonlySet<string> = new Set()

function runningStatusSelector(keys: Set<string>) {
  let last: AppState['agentStatusByPaneKey'] | undefined
  let selected = new Map<string, AgentStatusEntry>()
  return ({ agentStatusByPaneKey: statuses }: AppState) => {
    if (last !== statuses) {
      last = statuses
      for (const key of keys) {
        if (statuses.get(key) !== selected.get(key)) {
          const next = new Map<string, AgentStatusEntry>()
          for (const pane of keys) {
            const status = statuses.get(pane)
            if (status) {
              next.set(pane, status)
            }
          }
          selected = next
          break
        }
      }
    }
    return selected
  }
}

function runningTabsSelector(items: DesktopRunningWindowsModel['items']) {
  const ids = new Set<string>()
  for (const item of items) {
    if (item.thread) {
      ids.add(item.thread.worktree.id)
    } else if (item.bot) {
      ids.add(folderWorkspaceKey(item.bot.folderWorkspaceId))
    }
  }
  let last: AppState['unifiedTabsByWorktree'] | undefined
  let selected: AppState['unifiedTabsByWorktree'] = {}
  return ({ unifiedTabsByWorktree: tabs }: AppState) => {
    if (last !== tabs) {
      last = tabs
      for (const id of ids) {
        if (selected[id] !== tabs[id]) {
          selected = Object.fromEntries(Array.from(ids, (key) => [key, tabs[key]]))
          break
        }
      }
    }
    return selected
  }
}

export function useDesktopRunningWindows(): {
  model: DesktopRunningWindowsModel
  prefs: ReturnType<typeof useDesktopRunningWindowsPrefs>
  now: number
} {
  const repos = useAppStore((s) => s.repos)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const worktreeLineageById = useAppStore((s) => s.worktreeLineageById)
  const folderActivityStamps = useDeferredValue(useAppStore((s) => s.folderActivityStamps))
  const defaultHostId = useAppStore((s) => getSettingsFocusedExecutionHostId(s.settings))
  const runtimeStatusByEnvironmentId = useDeferredValue(useRuntimeStatusByEnvironmentId())
  const sshConnectionStates = useAppStore((s) => s.sshConnectionStates)
  const { hostOptions } = useSidebarHostScopeOptions()

  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const botGroups = useBotGroups(botsEnabled)
  const { allThreads: liveAllThreads } = useAllAgentPaneThreads()
  const allThreads = useDeferredValue(liveAllThreads)
  const prefs = useDeferredValue(useDesktopRunningWindowsPrefs())
  const [now, setNow] = useState(() => Date.now())

  const classified = useMemo(
    () =>
      classifySidebarHostsByPlatform({
        hostOptions,
        localPlatform: getRendererAppPlatform(),
        runtimeStatusByEnvironmentId,
        sshConnectionStates
      }),
    [hostOptions, runtimeStatusByEnvironmentId, sshConnectionStates]
  )

  const allHostIds = useMemo(() => {
    const merged = [...classified.winHostIds, ...classified.macHostIds, ...classified.otherHostIds]
    return merged.length > 0 ? merged : (['local'] as ExecutionHostId[])
  }, [classified.macHostIds, classified.otherHostIds, classified.winHostIds])

  const hostMeta = useMemo(
    () => resolveCodexZoneHostMeta(hostOptions, allHostIds),
    [hostOptions, allHostIds]
  )
  const hostLabelById = useMemo(() => {
    const map = new Map<ExecutionHostId, string>()
    for (const [id, info] of hostMeta.hostInfoById) {
      map.set(id, info.label)
    }
    return map
  }, [hostMeta.hostInfoById])

  const botHomeOwners = useMemo(() => [...bots, ...botGroups], [bots, botGroups])
  const childrenByParent = useAppStoreWithHostStatuses((s, statuses) =>
    botHomeOwners.length === 0 ? NO_CHILDREN : selectSidebarChildrenByParentIdentity(s, statuses)
  )
  const botOwnedWorktreeIdentities = useMemo(
    () =>
      botHomeOwners.length === 0
        ? EMPTY_IDENTITIES
        : getBotListedWorktreeIdentities(
            getBotHomes(botHomeOwners, folderWorkspaces).map(({ home }) => home),
            childrenByParent
          ),
    [botHomeOwners, folderWorkspaces, childrenByParent]
  )
  const excludedBotSessionIds = useMemo(
    () => collectExcludedBotSessionIds(bots, botGroups),
    [bots, botGroups]
  )

  const selectStatuses = useMemo(() => {
    const keys = new Set(allThreads.map((thread) => thread.paneKey))
    for (const sessionId of excludedBotSessionIds) {
      keys.add(chatPaneKey(sessionId))
    }
    return runningStatusSelector(keys)
  }, [allThreads, excludedBotSessionIds])
  const agentStatusByPaneKey = useDeferredValue(useAppStore(selectStatuses))

  const model = useMemo(
    () =>
      buildDesktopRunningWindows({
        allThreads,
        repos,
        folderWorkspaces,
        bots,
        botGroups,
        botOwnedWorktreeIdentities,
        excludedBotSessionIds,
        worktreeLineageById,
        agentStatusByPaneKey,
        folderActivityStamps,
        hostPlatformById: classified.hostPlatformById,
        hostLabelById,
        canonicalHostById: hostMeta.canonicalHostById,
        defaultHostId,
        prefs,
        now
      }),
    [
      allThreads,
      repos,
      folderWorkspaces,
      bots,
      botGroups,
      botOwnedWorktreeIdentities,
      excludedBotSessionIds,
      worktreeLineageById,
      agentStatusByPaneKey,
      folderActivityStamps,
      classified.hostPlatformById,
      hostLabelById,
      hostMeta.canonicalHostById,
      defaultHostId,
      prefs,
      now
    ]
  )

  useEffect(() => {
    if (prefs.idleHideMs === null || prefs.idleHideMs <= 0) {
      return
    }
    const staleActiveKeys: string[] = []
    for (const item of model.items) {
      if (
        (item.status === 'working' || item.status === 'attention') &&
        now - item.lastActivityAt >= prefs.idleHideMs
      ) {
        staleActiveKeys.push(item.key)
      }
    }
    if (staleActiveKeys.length > 0) {
      restoreDesktopRunningWindows(staleActiveKeys, Date.now())
    }
  }, [model.items, now, prefs.idleHideMs])

  const selectTabs = useMemo(() => runningTabsSelector(model.items), [model.items])
  const unifiedTabsByWorktree = useDeferredValue(useAppStore(selectTabs))
  useEffect(() => {
    publishDesktopRunningTabIndex(model.items, unifiedTabsByWorktree)
  }, [model.items, unifiedTabsByWorktree])

  useEffect(() => {
    if (prefs.idleHideMs === null || model.expiredItems.length === 0) {
      return
    }
    closeExpiredDesktopRunningChatTabs(model.expiredItems, now)
  }, [model.expiredItems, now, prefs.idleHideMs])

  useEffect(() => {
    if (model.idleCount === 0) {
      return undefined
    }
    return installWindowVisibilityInterval({
      run: () => setNow(Date.now()),
      intervalMs: 15_000,
      slowWhileUnfocused: true
    })
  }, [model.idleCount])

  return { model, now, prefs }
}
