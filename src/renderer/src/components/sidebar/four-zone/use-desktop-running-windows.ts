import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { useAllAgentPaneThreads } from '@/components/activity/threads/use-agent-pane-threads'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { AppState } from '@/store/types'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { useSidebarWorktreeChildren } from '@/components/sidebar/use-sidebar-worktree-children'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { getBotHomes, getBotChildWorktreeIdentities } from '../../../../../shared/bots/bot-homes'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { collectDispatchBoundWindowIndex } from '../../../../../shared/dispatch/dispatch-window-sync'
import { useDispatchState } from '@/components/dispatch/dispatch-model'
import { useSidebarHostInventory } from '../worktree-list/controls/use-sidebar-host-scope-options'
import { collectExcludedBotSessionIds } from './sidebar-codex-bot-filter'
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

const EMPTY_IDENTITIES: ReadonlySet<string> = new Set()

function createRunningStatusSelector() {
  let keys: ReadonlySet<string> = new Set()
  let last: AppState['agentStatusByPaneKey'] | undefined
  let selected = new Map<string, AgentStatusEntry>()
  const select = ({ agentStatusByPaneKey: statuses }: Pick<AppState, 'agentStatusByPaneKey'>) => {
    if (last !== statuses) {
      last = statuses
      let changed = selected.size > keys.size
      if (!changed) {
        for (const key of keys) {
          if (statuses.get(key) !== selected.get(key)) {
            changed = true
            break
          }
        }
      }
      if (changed) {
        const next = new Map<string, AgentStatusEntry>()
        for (const pane of keys) {
          const status = statuses.get(pane)
          if (status) {
            next.set(pane, status)
          }
        }
        selected = next
      }
    }
    return selected
  }
  return {
    select,
    updateKeys(nextKeys: ReadonlySet<string>): void {
      if (nextKeys.size === keys.size && [...nextKeys].every((key) => keys.has(key))) {
        return
      }
      keys = nextKeys
      last = undefined
    }
  }
}

function createRunningTabsSelector() {
  let ids: ReadonlySet<string> = new Set()
  let last: AppState['unifiedTabsByWorktree'] | undefined
  let selected: AppState['unifiedTabsByWorktree'] = {}
  const select = ({ unifiedTabsByWorktree: tabs }: Pick<AppState, 'unifiedTabsByWorktree'>) => {
    if (last !== tabs) {
      last = tabs
      let changed = Object.keys(selected).length !== ids.size
      if (!changed) {
        for (const id of ids) {
          if (selected[id] !== tabs[id]) {
            changed = true
            break
          }
        }
      }
      if (changed) {
        selected = Object.fromEntries(Array.from(ids, (key) => [key, tabs[key]]))
      }
    }
    return selected
  }
  return {
    select,
    updateIds(nextIds: ReadonlySet<string>): void {
      if (nextIds.size === ids.size && [...nextIds].every((id) => ids.has(id))) {
        return
      }
      ids = nextIds
      last = undefined
    }
  }
}

export function useDesktopRunningWindows(): {
  model: DesktopRunningWindowsModel
  prefs: ReturnType<typeof useDesktopRunningWindowsPrefs>
  now: number
} {
  const repos = useAppStoreKey('repos')
  const folderWorkspaces = useAppStoreFields(['folderWorkspaces'], selectFolderWorkspaces)
  const worktreeLineageById = useAppStoreKey('worktreeLineageById')
  const folderActivityStamps = useAppStoreKey('folderActivityStamps')
  const acknowledgedAgentsByPaneKey = useAppStoreKey('acknowledgedAgentsByPaneKey')
  const defaultHostId = LOCAL_EXECUTION_HOST_ID
  const runtimeStatusByEnvironmentId = useRuntimeStatusByEnvironmentId()
  const sshConnectionStates = useAppStoreKey('sshConnectionStates')
  const hostOptions = useSidebarHostInventory()

  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const botGroups = useBotGroups(botsEnabled)
  const { allThreads: liveAllThreads } = useAllAgentPaneThreads()
  const allThreads = useDeferredValue(liveAllThreads)
  const dispatchState = useDispatchState()
  const dispatchBound = useMemo(
    () => collectDispatchBoundWindowIndex(dispatchState.tasks),
    [dispatchState.tasks]
  )
  const prefs = useDesktopRunningWindowsPrefs()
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
  const childrenByParent = useSidebarWorktreeChildren(botHomeOwners.length > 0)
  const botOwnedWorktreeIdentities = useMemo(
    () =>
      botHomeOwners.length === 0
        ? EMPTY_IDENTITIES
        : getBotChildWorktreeIdentities(
            getBotHomes(botHomeOwners, folderWorkspaces).map(({ home }) => home),
            childrenByParent
          ),
    [botHomeOwners, folderWorkspaces, childrenByParent]
  )
  const excludedBotSessionIds = useMemo(
    () => collectExcludedBotSessionIds(bots, botGroups),
    [bots, botGroups]
  )

  const [statusSelector] = useState(createRunningStatusSelector)
  const statusKeys = useMemo(() => {
    const keys = new Set(allThreads.map((thread) => thread.paneKey))
    for (const sessionId of excludedBotSessionIds) {
      keys.add(chatPaneKey(sessionId))
    }
    return keys
  }, [allThreads, excludedBotSessionIds])
  statusSelector.updateKeys(statusKeys)
  const agentStatusByPaneKey = useDeferredValue(
    useAppStoreFields(['agentStatusByPaneKey'], statusSelector.select)
  )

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
        acknowledgedAgentsByPaneKey,
        folderActivityStamps,
        hostPlatformById: classified.hostPlatformById,
        hostLabelById,
        canonicalHostById: hostMeta.canonicalHostById,
        defaultHostId,
        prefs,
        dispatchBound,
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
      acknowledgedAgentsByPaneKey,
      folderActivityStamps,
      classified.hostPlatformById,
      hostLabelById,
      hostMeta.canonicalHostById,
      defaultHostId,
      prefs,
      dispatchBound,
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

  const [tabsSelector] = useState(createRunningTabsSelector)
  const tabWorktreeIds = useMemo(() => {
    const ids = new Set<string>()
    for (const item of model.items) {
      if (item.thread) {
        ids.add(item.thread.worktree.id)
      } else if (item.bot) {
        ids.add(folderWorkspaceKey(item.bot.folderWorkspaceId))
      }
    }
    return ids
  }, [model.items])
  tabsSelector.updateIds(tabWorktreeIds)
  const unifiedTabsByWorktree = useAppStoreFields(['unifiedTabsByWorktree'], tabsSelector.select)
  useEffect(() => {
    publishDesktopRunningTabIndex(model.items, unifiedTabsByWorktree)
  }, [model.items, unifiedTabsByWorktree])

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
