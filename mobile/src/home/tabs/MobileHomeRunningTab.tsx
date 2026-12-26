import { useFocusEffect } from 'expo-router'
import { Alert } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileArchivedCodexThreads } from './mobile-codex-thread-archive'
import { useMobileProjectHistoryIntent } from './mobile-codex-vault-sync'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { collectDispatchBoundWindowIndex } from '../../../../src/shared/dispatch/dispatch-window-sync'
import { useMobileDispatchState } from '../dispatch/mobile-dispatch-store'
import { useOpenRunningBotItem } from './use-open-running-bot-item'
import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { triggerMediumImpact } from '../../platform/haptics/haptics'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { FoldableStageTarget } from '../foldable/foldable-stage-types'
import type { MobileHomeData } from '../use-mobile-home-data'
import { collectBotHomeWorktreeIds } from './mobile-four-zone'
import {
  buildMobileRunningWindows,
  dismissMobileRunningWindows,
  formatIdleHideShortLabel,
  isMobileRunningItemSelected,
  markMobileRunningWindowSeen,
  restoreMobileRunningWindows,
  toggleMobileRunningWindowPinned,
  useMobileRunningWindowsPrefs,
  useTrackMobileRunningCompletion,
  type MobileRunningWindowItem,
  type MobileRunningWindowsModel
} from './mobile-running-windows'
import { MobileRunningClassic } from './MobileRunningClassic'
import { MobileRunningDeviceTree } from './MobileRunningDeviceTree'
import { useRunningLayout } from './MobileRunningHeader'
import { MobileRunningSheets } from './MobileRunningSheets'

export type RunningViewProps = {
  clients: MobileHomeData['allClients']
  runningHomeRef: React.RefObject<(() => void) | null>
  compact?: boolean
  model: MobileRunningWindowsModel
  prefs: ReturnType<typeof useMobileRunningWindowsPrefs>
  now: number
  timeoutLabel: string
  bottomInset: number
  isSelected: (item: MobileRunningWindowItem) => boolean
  handleOpenItem: (item: MobileRunningWindowItem) => void
  handleTogglePin: (item: MobileRunningWindowItem) => void
  handleLongPressItems: (
    primary: MobileRunningWindowItem,
    dismissItems: readonly MobileRunningWindowItem[]
  ) => void
  handleDismissItems: (items: readonly MobileRunningWindowItem[]) => void
  clearableIdleItems: readonly MobileRunningWindowItem[]
  handleClearIdle: (items: readonly MobileRunningWindowItem[]) => void
  onExpired: () => void
  onRestore: (item: MobileRunningWindowItem) => void
  onTimeout: () => void
  onOpenSettings: () => void
  onSwitch: () => void
}

export function MobileHomeRunningTab(props: {
  runningHomeRef: RunningViewProps['runningHomeRef']
  data: MobileHomeData
  winHosts: readonly HostCatalogEntry[]
  macHosts: readonly HostCatalogEntry[]
  bottomInset: number
  compact?: boolean
  selectedTarget?: FoldableStageTarget | null
  onOpenAgent: (row: AgentListRow) => void
  onOpenBot: (row: HomeBotRow) => void
  onOpenSettings: () => void
}) {
  const { classic, onSwitch } = useRunningLayout()
  const t = useMobileTranslation()
  const archivedThreads = useMobileArchivedCodexThreads()
  const openHistory = useMobileProjectHistoryIntent(
    'running',
    (hostId) => props.data.allClients.find((entry) => entry.hostId === hostId)?.client ?? null,
    (href) => props.data.router.push(href),
    () =>
      Alert.alert(
        t(
          'fourZone.historyOpenFailed',
          'Could not open this chat. Check the connection and try again.'
        )
      )
  )
  const prefs = useMobileRunningWindowsPrefs()
  const [now, setNow] = useState(() => Date.now())
  const [expiredModalOpen, setExpiredModalOpen] = useState(false)
  const [timeoutSheetOpen, setTimeoutSheetOpen] = useState(false)
  const [menuTarget, setMenuTarget] = useState<{
    primary: MobileRunningWindowItem
    dismissItems: readonly MobileRunningWindowItem[]
  } | null>(null)
  const isSelected = useCallback(
    (item: MobileRunningWindowItem) => isMobileRunningItemSelected(item, props.selectedTarget),
    [props.selectedTarget]
  )

  const winHostIds = useMemo(() => new Set(props.winHosts.map((h) => h.id)), [props.winHosts])
  const macHostIds = useMemo(() => new Set(props.macHosts.map((h) => h.id)), [props.macHosts])
  const botHomeWorktreeIds = useMemo(
    () => collectBotHomeWorktreeIds(props.data.bots.rows),
    [props.data.bots.rows]
  )
  const dispatchState = useMobileDispatchState()
  const dispatchBound = useMemo(
    () => collectDispatchBoundWindowIndex(dispatchState.tasks),
    [dispatchState.tasks]
  )

  const model = useMemo(
    () =>
      buildMobileRunningWindows({
        archivedThreads,
        hosts: props.data.sortedHostCatalog,
        winHostIds,
        macHostIds,
        hostStates: props.data.hostStates,
        worktreeInfo: props.data.worktreeInfo,
        botRows: props.data.runningBotRows,
        botHomeWorktreeIds,
        pendingActivity: props.data.agentList.pendingActivity,
        prefs,
        dispatchBound,
        now
      }),
    [
      archivedThreads,
      botHomeWorktreeIds,
      dispatchBound,
      macHostIds,
      now,
      prefs,
      props.data.agentList.pendingActivity,
      props.data.runningBotRows,
      props.data.hostStates,
      props.data.sortedHostCatalog,
      props.data.worktreeInfo,
      winHostIds
    ]
  )

  const hasRows = model.items.length > 0 || model.expiredItems.length > 0
  useFocusEffect(
    useCallback(() => {
      if (!hasRows) {
        return undefined
      }
      setNow(Date.now())
      const timer = setInterval(() => setNow(Date.now()), 15_000)
      return () => clearInterval(timer)
    }, [hasRows])
  )

  // Keep windows that resume running in the Running list even if their upstream timestamp lags behind idleHideMs.
  useEffect(() => {
    if (prefs.idleHideMs === null || prefs.idleHideMs <= 0) {
      return
    }
    const staleActiveKeys: string[] = []
    for (const item of model.items) {
      if (item.status !== 'working' && item.status !== 'attention') {
        continue
      }
      if (now - item.lastActivityAt >= prefs.idleHideMs) {
        staleActiveKeys.push(item.key)
      }
    }
    if (staleActiveKeys.length > 0) {
      restoreMobileRunningWindows(staleActiveKeys, Date.now())
    }
  }, [model.items, now, prefs.idleHideMs])

  const tracked = useMemo(
    () => [...model.items, ...model.expiredItems.map((entry) => entry.item)],
    [model]
  )
  useTrackMobileRunningCompletion(tracked)

  const { onOpenAgent, onOpenBot } = props
  const { applyAgentActivity } = props.data
  const { open, cancel } = useOpenRunningBotItem(props.data.allClients)
  const handleOpenItem = useCallback(
    (item: MobileRunningWindowItem) => {
      cancel()
      openHistory(item.historyTarget)
      if (item.historyTarget) {
        return
      }
      if (
        item.status === 'attention' &&
        item.botRow?.kind === 'bot' &&
        item.botRow.pendingItemCount
      ) {
        void open(item.botRow)
        return
      }
      markMobileRunningWindowSeen(item)
      if (item.agentRow) {
        if (item.unread || item.completedUnseen) {
          void applyAgentActivity([item.agentRow], { unread: false })
        }
        onOpenAgent(item.agentRow)
      } else if (item.botRow) {
        onOpenBot(item.botRow)
      }
    },
    [applyAgentActivity, onOpenAgent, onOpenBot, open, cancel, openHistory]
  )

  const handleOpenExpiredItem = useCallback(
    (item: MobileRunningWindowItem) => {
      const ts = Date.now()
      restoreMobileRunningWindows([item.key], ts)
      setNow(ts)
      handleOpenItem(item)
    },
    [handleOpenItem]
  )

  const handleTogglePin = useCallback((item: MobileRunningWindowItem) => {
    triggerMediumImpact()
    toggleMobileRunningWindowPinned(item.key)
  }, [])

  const handleLongPressItems = useCallback(
    (primary: MobileRunningWindowItem, dismissItems: readonly MobileRunningWindowItem[]) => {
      triggerMediumImpact()
      setMenuTarget({ primary, dismissItems })
    },
    []
  )

  const clearableIdleItems = useMemo(
    () => model.items.filter((item) => item.status === 'idle' && !item.pinned),
    [model.items]
  )
  // A swipe animation or long-press menu may finish after a task resumes or is pinned.
  const eligible = useRef<readonly MobileRunningWindowItem[]>([])
  useLayoutEffect(() => {
    eligible.current = [...clearableIdleItems, ...model.expiredItems.map((entry) => entry.item)]
  }, [clearableIdleItems, model.expiredItems])
  const handleDismissItems = useCallback(
    (items: readonly MobileRunningWindowItem[]) => {
      const available = new Map(eligible.current.map((item) => [item.key, item.lastActivityAt]))
      const eligibleItems = items.filter((item) => available.has(item.key))
      const dismissible = eligibleItems.map((item) => ({
        key: item.key,
        lastActivityAt: Math.max(item.lastActivityAt, available.get(item.key) ?? 0)
      }))
      if (dismissible.length > 0) {
        dismissMobileRunningWindows(dismissible)
      }
      const agentRows = eligibleItems.flatMap((item) => (item.agentRow ? [item.agentRow] : []))
      if (agentRows.length > 0) {
        void applyAgentActivity(agentRows, { unread: false }).then(() =>
          applyAgentActivity(agentRows, { cleared: true })
        )
      }
    },
    [applyAgentActivity]
  )
  const handleClearIdle = useCallback(
    (items: readonly MobileRunningWindowItem[]) => {
      triggerMediumImpact()
      handleDismissItems(items)
    },
    [handleDismissItems]
  )
  const timeoutLabel = formatIdleHideShortLabel(prefs.idleHideMs)

  const Panel = classic ? MobileRunningClassic : MobileRunningDeviceTree
  return (
    <>
      <Panel
        clients={props.data.allClients}
        runningHomeRef={props.runningHomeRef}
        compact={props.compact}
        {...{
          model,
          prefs,
          now,
          timeoutLabel,
          isSelected,
          handleOpenItem,
          handleTogglePin,
          handleLongPressItems,
          handleDismissItems,
          clearableIdleItems,
          handleClearIdle,
          onSwitch
        }}
        bottomInset={props.bottomInset}
        onRestore={handleOpenExpiredItem}
        onExpired={() => setExpiredModalOpen(true)}
        onTimeout={() => setTimeoutSheetOpen(true)}
        onOpenSettings={props.onOpenSettings}
      />
      <MobileRunningSheets
        expiredModalOpen={expiredModalOpen}
        expiredItems={model.expiredItems}
        idleHideMs={prefs.idleHideMs}
        timeoutLabel={timeoutLabel}
        now={now}
        timeoutSheetOpen={timeoutSheetOpen}
        menuTarget={menuTarget}
        onDismiss={handleDismissItems}
        onCloseExpired={() => setExpiredModalOpen(false)}
        onOpenExpiredItem={handleOpenExpiredItem}
        onCloseTimeout={() => setTimeoutSheetOpen(false)}
        onCloseMenu={() => setMenuTarget(null)}
      />
    </>
  )
}
