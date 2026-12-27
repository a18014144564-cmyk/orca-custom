import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAllHostDescriptors } from '../../host-descriptors/host-descriptor-store'
import type { MobileHomeData } from '../use-mobile-home-data'
import { resolveMobileHomeFab } from './mobile-home-fab'
import {
  buildMobileHomeTabs,
  CLASSIC_HOME_TABS,
  FOUR_ZONE_HOME_TABS,
  type FourZoneHomeTabId,
  type HomeTabId
} from './home-tabs'
import {
  collectBotHomeWorktreeIds,
  countBotRowsNeedsYou,
  countNeedsYouForHostIds,
  DEFAULT_MOBILE_HOME_LAYOUT,
  filterHomeBotRowsByKind,
  loadMobileHomeLayoutMode,
  loadMobileProjectsPlatform,
  partitionMobileHostsByPlatform,
  saveMobileHomeLayoutMode,
  saveMobileProjectsPlatform,
  type MobileHomeLayoutMode,
  type MobileProjectsPlatform
} from './mobile-four-zone'
import { syncAndroidLiveStatusCapsule } from '../../notifications/android-live-status-capsule'
import { selectProjectAttentionRows } from './mobile-project-attention'
import { collectDispatchBoundWindowIndex } from '../../../../src/shared/dispatch/dispatch-window-sync'
import { useMobileDispatchState } from '../dispatch/mobile-dispatch-store'
import { summarizeActiveMobileRunningWindows } from './mobile-running-windows'
import { useMobileDispatchAttentionCount } from '../dispatch/mobile-dispatch-store'
import { useMobileDispatchSync } from '../dispatch/use-mobile-dispatch-sync'
import {
  loadMobileFourZoneTabOrder,
  normalizeMobileFourZoneTabOrder,
  saveMobileFourZoneTabOrder
} from './mobile-tab-order'

export function useMobileFourZoneHome(data: MobileHomeData) {
  useMobileDispatchSync(data)
  const [layoutMode, setLayoutMode] = useState<MobileHomeLayoutMode>(DEFAULT_MOBILE_HOME_LAYOUT)
  const [fourZoneTabOrder, setFourZoneTabOrder] = useState<FourZoneHomeTabId[]>([
    ...FOUR_ZONE_HOME_TABS
  ])
  const [tab, setTab] = useState<HomeTabId>('bots')
  const userPickedTabRef = useRef(false)
  const [projectsPlatform, setProjectsPlatform] = useState<MobileProjectsPlatform>('win')
  const [platformLoaded, setPlatformLoaded] = useState(false)
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<HomeTabId>>(
    () => new Set<HomeTabId>(['bots'])
  )
  const hostDescriptors = useAllHostDescriptors()

  const activeTabs: readonly HomeTabId[] = useMemo(
    () => (layoutMode === 'four-zone' ? buildMobileHomeTabs(fourZoneTabOrder) : CLASSIC_HOME_TABS),
    [fourZoneTabOrder, layoutMode]
  )
  const defaultTab: HomeTabId = layoutMode === 'four-zone' ? fourZoneTabOrder[0]! : 'feed'

  useEffect(() => {
    let active = true
    void Promise.all([loadMobileHomeLayoutMode(), loadMobileFourZoneTabOrder()]).then(
      ([storedMode, storedOrder]) => {
        if (!active) {
          return
        }
        setFourZoneTabOrder(storedOrder)
        setLayoutMode(storedMode)
        if (!userPickedTabRef.current) {
          const firstTab: HomeTabId = storedMode === 'four-zone' ? storedOrder[0]! : 'feed'
          setTab(firstTab)
          setVisitedTabs((prev) => (prev.has(firstTab) ? prev : new Set([...prev, firstTab])))
        }
      }
    )
    void loadMobileProjectsPlatform().then((storedPlatform) => {
      if (!active) {
        return
      }
      if (storedPlatform) {
        setProjectsPlatform(storedPlatform)
      }
      setPlatformLoaded(true)
    })
    return () => {
      active = false
    }
  }, [])

  const projectsSwitchStateRef = useRef({
    platform: projectsPlatform,
    winBadge: 0,
    macBadge: 0
  })

  const runningHomeRef = useRef<(() => void) | null>(null)
  const selectTab = useCallback((next: HomeTabId) => {
    userPickedTabRef.current = true
    if (next === 'running') {
      runningHomeRef.current?.()
    }
    if (next === 'projects') {
      const {
        platform: curPlatform,
        winBadge: curWin,
        macBadge: curMac
      } = projectsSwitchStateRef.current
      if (curPlatform === 'win' && curWin === 0 && curMac > 0) {
        setProjectsPlatform('mac')
        void saveMobileProjectsPlatform('mac')
      } else if (curPlatform === 'mac' && curMac === 0 && curWin > 0) {
        setProjectsPlatform('win')
        void saveMobileProjectsPlatform('win')
      }
    }
    setTab(next)
    setVisitedTabs((visited) => (visited.has(next) ? visited : new Set([...visited, next])))
  }, [])

  const reorderFourZoneTabs = useCallback((next: readonly FourZoneHomeTabId[]) => {
    const normalized = normalizeMobileFourZoneTabOrder(next)
    setFourZoneTabOrder(normalized)
    void saveMobileFourZoneTabOrder(normalized)
  }, [])

  const resetFourZoneTabOrder = useCallback(() => {
    const defaults = [...FOUR_ZONE_HOME_TABS]
    setFourZoneTabOrder(defaults)
    void saveMobileFourZoneTabOrder(defaults)
  }, [])

  const selectProjectsPlatform = useCallback((next: MobileProjectsPlatform) => {
    setProjectsPlatform(next)
    void saveMobileProjectsPlatform(next)
  }, [])

  const toggleLayoutMode = useCallback(() => {
    setLayoutMode((prev) => {
      const next: MobileHomeLayoutMode = prev === 'four-zone' ? 'classic' : 'four-zone'
      void saveMobileHomeLayoutMode(next)
      const nextTab: HomeTabId = next === 'four-zone' ? fourZoneTabOrder[0]! : 'feed'
      setTab(nextTab)
      setVisitedTabs((visited) => (visited.has(nextTab) ? visited : new Set([...visited, nextTab])))
      return next
    })
  }, [fourZoneTabOrder])

  const partitionedCatalog = useMemo(
    () => partitionMobileHostsByPlatform(data.sortedHostCatalog, hostDescriptors),
    [data.sortedHostCatalog, hostDescriptors]
  )
  const partitionedProfiles = useMemo(
    () => partitionMobileHostsByPlatform(data.sortedHosts, hostDescriptors),
    [data.sortedHosts, hostDescriptors]
  )
  const connectedWinHosts = useMemo(
    () => partitionedProfiles.winHosts.filter((host) => data.hostStates[host.id] === 'connected'),
    [data.hostStates, partitionedProfiles.winHosts]
  )
  const connectedMacHosts = useMemo(
    () => partitionedProfiles.macHosts.filter((host) => data.hostStates[host.id] === 'connected'),
    [data.hostStates, partitionedProfiles.macHosts]
  )
  const teamsBadge = useMemo(
    () => countBotRowsNeedsYou(filterHomeBotRowsByKind(data.bots.rows, 'group')),
    [data.bots.rows]
  )
  const soloBotsBadge = useMemo(
    () => countBotRowsNeedsYou(filterHomeBotRowsByKind(data.bots.rows, 'bot')),
    [data.bots.rows]
  )
  const mergedBotsBadge = teamsBadge + soloBotsBadge
  const botHomeWorktreeIds = useMemo(
    () => collectBotHomeWorktreeIds(data.bots.rows),
    [data.bots.rows]
  )
  const projectNeedsYouByHost = useMemo(() => {
    const projectAttention = selectProjectAttentionRows({
      agentsNeedingYou: data.agentsNeedingYou,
      worktreeInfo: data.worktreeInfo,
      botHomeWorktreeIds
    })
    const counts: Record<string, number> = {}
    for (const row of projectAttention) {
      counts[row.hostId] = (counts[row.hostId] ?? 0) + 1
    }
    return counts
  }, [botHomeWorktreeIds, data.agentsNeedingYou, data.worktreeInfo])
  const winBadge = useMemo(
    () =>
      countNeedsYouForHostIds(
        projectNeedsYouByHost,
        partitionedCatalog.winHosts.map((host) => host.id)
      ),
    [partitionedCatalog.winHosts, projectNeedsYouByHost]
  )
  const macBadge = useMemo(
    () =>
      countNeedsYouForHostIds(
        projectNeedsYouByHost,
        partitionedCatalog.macHosts.map((host) => host.id)
      ),
    [partitionedCatalog.macHosts, projectNeedsYouByHost]
  )
  const projectsBadge = winBadge + macBadge
  projectsSwitchStateRef.current = { platform: projectsPlatform, winBadge, macBadge }
  const { sortedHostCatalog, hostStates, worktreeInfo, runningBotRows } = data
  const dispatchState = useMobileDispatchState()
  const dispatchBound = useMemo(
    () => collectDispatchBoundWindowIndex(dispatchState.tasks),
    [dispatchState.tasks]
  )
  const runningSummary = useMemo(
    () =>
      summarizeActiveMobileRunningWindows({
        hosts: sortedHostCatalog,
        hostStates,
        worktreeInfo,
        botRows: runningBotRows,
        botHomeWorktreeIds,
        dispatchBound
      }),
    [sortedHostCatalog, hostStates, worktreeInfo, runningBotRows, botHomeWorktreeIds, dispatchBound]
  )
  const runningBadge = runningSummary.activeCount
  const baseDispatchBadge = useMobileDispatchAttentionCount()
  const boundBotPendingCount = useMemo(() => {
    let total = 0
    for (const row of runningBotRows) {
      if (row.kind === 'bot' && row.bot?.id && dispatchBound.boundBotIds.has(row.bot.id)) {
        total += row.pendingItemCount ?? 0
      }
    }
    return total
  }, [dispatchBound.boundBotIds, runningBotRows])
  const dispatchBadge = baseDispatchBadge + boundBotPendingCount

  useEffect(() => {
    void syncAndroidLiveStatusCapsule(runningSummary)
  }, [runningSummary])

  useEffect(() => {
    if (!platformLoaded || !data.hostCatalogLoaded) {
      return
    }
    if (
      projectsPlatform === 'win' &&
      partitionedCatalog.winHosts.length === 0 &&
      partitionedCatalog.macHosts.length > 0
    ) {
      setProjectsPlatform('mac')
    }
  }, [
    data.hostCatalogLoaded,
    partitionedCatalog.macHosts.length,
    partitionedCatalog.winHosts.length,
    platformLoaded,
    projectsPlatform
  ])

  const { router } = data
  const paired = data.hostCatalogLoaded && data.hostCatalog.length > 0

  const resolveHomeFab = (args: {
    automationsHostId: string | null
    automationsHostConnected: boolean
    newWorkspaceLabel: string
    connectFirstHint: string
    newAutomationLabel: string
    onOpenAutomations: (hostId: string) => void
  }) =>
    resolveMobileHomeFab({
      ...args,
      tab,
      paired,
      connectedHostIds: data.connectedHosts.map((host) => host.id),
      hostsConnecting: data.hostsConnecting,
      projectsPlatform,
      targetCatalogCount: (projectsPlatform === 'win'
        ? partitionedCatalog.winHosts
        : partitionedCatalog.macHosts
      ).length,
      targetConnectedHostIds: (projectsPlatform === 'win'
        ? connectedWinHosts
        : connectedMacHosts
      ).map((host) => host.id),
      pushRoute: (href) => router.push(href)
    })

  return {
    layoutMode,
    fourZoneTabOrder,
    reorderFourZoneTabs,
    resetFourZoneTabOrder,
    activeTabs,
    defaultTab,
    tab,
    visitedTabs,
    selectTab,
    runningHomeRef,
    toggleLayoutMode,
    projectsPlatform,
    selectProjectsPlatform,
    partitionedCatalog,
    partitionedProfiles,
    teamsBadge,
    soloBotsBadge,
    mergedBotsBadge,
    projectsBadge,
    runningBadge,
    dispatchBadge,
    resolveHomeFab
  }
}
