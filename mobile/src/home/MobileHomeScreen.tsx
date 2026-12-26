import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, BackHandler, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { startsWithSignIn, usePhoneAccountState } from '../account/phone-account'
import { AccountStartScreen } from '../account/screens/AccountStartScreen'
import { useOpenMobileAccounts } from '../accounts/use-open-mobile-accounts'
import { triggerError, triggerMediumImpact } from '../platform/haptics/haptics'
import { useMobileDictationClearance } from '../dictation/mobile-dictation-host-context'
import { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { useOpenMobileAutomations } from '../automations/use-open-mobile-automations'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import {
  useDisconnectHostClient,
  useForceReconnect,
  useForgetHostClient
} from '../transport/connection/host-client-hooks'
import { removeHostAndCloseClient } from '../host-catalog/host-removal-lifecycle'
import { loadHostCatalog } from '../host-catalog/host-store'
import type { HostCatalogEntry, HostProfile } from '../host-catalog/host-profile'
import { useOpenMobileHostEdit } from '../host-screen/identity/use-open-mobile-host-edit'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { nextPaneIntent } from '../session/session-pane-intent'
import { handOffPastedPairingCode } from '../pairing/pasted-pairing-code'
import { useMobileHomeData } from './use-mobile-home-data'
import { useHomeSparePage } from './use-home-spare-page'
import {
  HomeTabBarUnderKeyboard,
  HomeTabPane,
  MobileFourZoneTrailing,
  MobileHomeHostActionModals,
  MobileHomeTabContent
} from './MobileHomeTabContent'
import { useMobileFourZoneHome } from './tabs/use-mobile-four-zone'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { HomeNewBotSheet } from './bots/HomeNewBotSheet'
import { homeNewBotComputers, type HomeBotRow } from './bots/home-bot-rows'
import { botGroupRouteHref } from '../bots/bot-group-room-host'
import { useOpenBotHome } from '../bots/chats/use-open-bot-home'
import { MobileHomeFab } from './tabs/MobileHomeFab'
import { useHomeActivityHost } from './tabs/use-home-activity-host'
import { useRegisterMobileDispatchTab } from './use-register-mobile-dispatch-tab'
import { useHomeSessionsSegment } from './tabs/use-home-sessions-segment'
import { AdaptiveHomeNavigation } from './tabs/MobileHomeTabBar'
import type { FourZoneHomeTabId } from './tabs/home-tabs'
import { MobileTabOrderSheet } from './tabs/MobileTabOrderSheet'
import { useFoldablePosture } from '../layout/foldable-posture'
import { MobileFoldableWorkbench } from './foldable/MobileFoldableWorkbench'
import type { FoldableStageTarget } from './foldable/foldable-stage-types'

// Floating button height (56), gap above the tab bar, hitSlop (6), and breathing room for trailing controls.
const FAB_CLEARANCE = 56 + spacing.lg + 6 + spacing.md

export function MobileHomeScreen() {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const data = useMobileHomeData({ readAllBotAsks: true })
  const signInFirst = startsWithSignIn(usePhoneAccountState())
  // A list that could not be read is empty too, but not proof that nothing is paired.
  const atStart = signInFirst && data.hostCatalogAuthoritative && data.hostCatalog.length === 0
  const { sortedHosts, applyAgentActivity } = data
  useHomeSparePage(data.hostCatalogLoaded ? sortedHosts.map((host) => host.id) : [])
  const insets = useSafeAreaInsets()
  const openMobileHostEdit = useOpenMobileHostEdit()
  const openMobileAutomations = useOpenMobileAutomations()
  const openMobileAccounts = useOpenMobileAccounts()
  const disconnectHostClient = useDisconnectHostClient()
  const forgetHostClient = useForgetHostClient()
  const queryClient = useQueryClient()
  const forceReconnectHost = useForceReconnect()
  const [actionTarget, setActionTarget] = useState<HostProfile | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; name: string } | null>(null)
  const [reorderTabTarget, setReorderTabTarget] = useState<FourZoneHomeTabId | null>(null)
  const [stageTarget, setStageTarget] = useState<FoldableStageTarget | null>(null)
  const foldable = useFoldablePosture()
  const zone = useMobileFourZoneHome(data)
  const { layoutMode, fourZoneTabOrder, activeTabs, defaultTab, tab, visitedTabs, selectTab } = zone
  const [automationsHostId, setAutomationsHostId] = useState<string | null>(null)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const openBotHome = useOpenBotHome({ standalone: true })
  const [feedBarHeight, setFeedBarHeight] = useState(0)
  const [tabBarHeight, setTabBarHeight] = useState(0)
  const [agentsBarHeight, setAgentsBarHeight] = useState(0)
  const [botsBarHeight, setBotsBarHeight] = useState(0)
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )
  // What Home's bottom chrome covers: the tab bar, plus the Agents or Bots bar above it.
  const bottomCovered =
    tabBarHeight +
    (tab === 'agents'
      ? agentsBarHeight
      : tab === 'bots'
        ? botsBarHeight
        : tab === 'feed' && data.hostCatalog.length
          ? feedBarHeight
          : 0)
  // The pill floats over whatever screen is on top, so only a focused Home asks it to clear Home's bars.
  useMobileDictationClearance(focused && !atStart ? bottomCovered : 0)
  const agentActions = useAgentListRowActions(bottomCovered, sortedHosts, applyAgentActivity)

  // Android Back from another tab returns to the primary tab before it leaves the app.
  useFocusEffect(
    useCallback(() => {
      if (tab === defaultTab || atStart) {
        return undefined
      }
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        selectTab(defaultTab)
        return true
      })
      return () => subscription.remove()
    }, [atStart, defaultTab, selectTab, tab])
  )

  // Stable handlers keep the memoized Feed sections and desktop rows from redrawing on every Home update.
  const { router, setHostCatalog, bots, allClients } = data
  const sessionsTab = useHomeSessionsSegment(useCallback(() => selectTab('agents'), [selectTab]))
  const seeAllBots = useCallback(() => selectTab('bots'), [selectTab])
  useRegisterMobileDispatchTab(
    useCallback(() => router.navigate('/'), [router]),
    selectTab
  )
  const activityTab = useHomeActivityHost(useCallback(() => selectTab('activity'), [selectTab]))
  const openHost = useCallback(
    (host: HostCatalogEntry) => {
      if (host.credentialStatus === 'missing') {
        router.push('/pair-scan')
      } else if (host.credentialStatus === 'temporarily-unavailable') {
        void loadHostCatalog()
          .then(setHostCatalog)
          .catch(() =>
            Alert.alert(
              t('home.screen.pairingCheckFailed', 'Could not check pairing'),
              t('home.screen.tryAgain', 'Please try again.')
            )
          )
      } else {
        router.push(`/h/${host.id}`)
      }
    },
    [router, setHostCatalog, t]
  )

  const openWorktree = useCallback(
    (host: HostCatalogEntry, row: Worktree, paneKey?: string) => {
      if (
        host.credentialStatus === 'missing' ||
        host.credentialStatus === 'temporarily-unavailable'
      ) {
        openHost(host)
        return
      }
      const name = row.displayName?.trim() || row.repo
      const paneParams = paneKey
        ? `&paneKey=${encodeURIComponent(paneKey)}&paneIntent=${encodeURIComponent(nextPaneIntent())}`
        : ''
      router.push(
        `/h/${encodeURIComponent(host.id)}/session/${encodeURIComponent(row.worktreeId)}?name=${encodeURIComponent(name)}${paneParams}`
      )
    },
    [openHost, router]
  )

  const openHostActions = useCallback((host: HostCatalogEntry) => {
    triggerMediumImpact()
    if (host.profile) {
      setActionTarget(host.profile)
    } else {
      setConfirmRemove(host)
    }
  }, [])

  const openAutomations = useCallback(
    (hostId: string) => openMobileAutomations(hostId),
    [openMobileAutomations]
  )

  async function handleRemove(): Promise<void> {
    if (!confirmRemove) {
      return
    }
    const host = confirmRemove
    try {
      await removeHostAndCloseClient(host.id, forgetHostClient, queryClient)
      setConfirmRemove(null)
      data.setHostCatalog(await loadHostCatalog())
    } catch {
      setConfirmRemove(host)
      triggerError()
      Alert.alert(
        t('home.screen.removeComputerFailed', 'Couldn’t remove computer'),
        t('home.screen.tryAgain', 'Please try again.')
      )
    }
  }

  const pairDesktop = useCallback(() => router.push('/pair-scan'), [router])
  const pastePairingCode = useCallback(
    (code: string) => {
      handOffPastedPairingCode(code)
      router.push('/pair-scan')
    },
    [router]
  )
  const openSettings = useCallback(() => router.push('/settings'), [router])
  const openBot = useCallback(
    (row: HomeBotRow, paneKey?: string) =>
      // A shared agent opens while its owner's computer is away: its page says so.
      row.kind === 'shared'
        ? router.push(
            `/h/${encodeURIComponent(row.pairedHostId)}/shared/${encodeURIComponent(row.environmentId)}`
          )
        : row.offline
          ? Alert.alert(
              t('bots.list.cantReach', 'Can’t reach {{host}}. Its bots show when it’s back.', {
                host: row.hostLabel
              })
            )
          : row.kind === 'bot'
            ? openBotHome(row, row.bot, paneKey ? { paneKey } : undefined)
            : router.push(botGroupRouteHref(row.pairedHostId, row.group.id, row.executionHost)),
    [openBotHome, router, t]
  )
  // + shows only when a connected computer takes a new bot; the tab's lines say why not.
  const canCreateBot = useMemo(
    () => homeNewBotComputers(bots, t).some((computer) => computer.refusal === undefined),
    [bots, t]
  )
  const openNewBot = useCallback(() => setNewBotOpen(true), [])
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )

  const {
    projectsPlatform,
    selectProjectsPlatform,
    partitionedCatalog,
    mergedBotsBadge,
    projectsBadge,
    runningBadge,
    dispatchBadge,
    resolveHomeFab
  } = zone

  const automationsHostConnected =
    automationsHostId != null && data.hostStates[automationsHostId] === 'connected'
  const newWorkspace = () =>
    data.router.push(newWorkspaceOverlayHref(data.connectedHosts.map((host) => host.id)))
  const fab = resolveHomeFab({
    automationsHostId,
    automationsHostConnected,
    newWorkspaceLabel: t('home.bottomBar.newWorkspace', 'New workspace'),
    connectFirstHint: t('home.bottomBar.connectFirst', 'Connect a desktop to start new work.'),
    newAutomationLabel: t('home.automationsTab.newAutomation', 'New automation'),
    onOpenAutomations: (hostId) => openMobileAutomations(hostId, { create: true })
  })
  const contentBottom = spacing.xl + (fab ? FAB_CLEARANCE : 0)
  const fourZoneTrailing = (
    <MobileFourZoneTrailing
      onToggleLayoutMode={zone.toggleLayoutMode}
      onOpenSettings={openSettings}
      settingsLabel={t('common.settings', 'Settings')}
    />
  )

  const useFoldableShell =
    layoutMode === 'four-zone' && (foldable.isUnfoldedWorkbench || foldable.isTabletop)

  if (atStart) {
    return <AccountStartScreen />
  }

  return (
    // Agent rows swipe; no gesture root sits above Home.
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaView style={styles.container} edges={['top']}>
        {useFoldableShell ? (
          <MobileFoldableWorkbench
            {...{
              foldable,
              data,
              fourZoneTabOrder,
              projectsPlatform,
              botsBadge: mergedBotsBadge,
              dispatchBadge,
              projectsBadge,
              runningBadge,
              canCreateBot,
              stageTarget,
              clientOf
            }}
            activeTab={tab}
            winHosts={partitionedCatalog.winHosts}
            macHosts={partitionedCatalog.macHosts}
            onChangeStageTarget={setStageTarget}
            runningHomeRef={zone.runningHomeRef}
            onSelectTab={selectTab}
            onLongPressTab={(target) => {
              triggerMediumImpact()
              setReorderTabTarget(target)
            }}
            onSelectProjectsPlatform={selectProjectsPlatform}
            onOpenHost={openHost}
            onOpenHostActions={openHostActions}
            onOpenNewBot={openNewBot}
            onOpenAccounts={openMobileAccounts}
            onPairDesktop={pairDesktop}
            onOpenSettings={openSettings}
            onToggleClassicLayout={zone.toggleLayoutMode}
          />
        ) : (
          <>
            <View style={styles.fill}>
              {activeTabs.map((id) =>
                visitedTabs.has(id) ? (
                  <HomeTabPane key={id} visible={id === tab} spinnerActive={focused && id === tab}>
                    <MobileHomeTabContent
                      runningHomeRef={zone.runningHomeRef}
                      id={id}
                      active={id === tab && (focused || (id !== 'feed' && id !== 'activity'))}
                      {...{
                        layoutMode,
                        data,
                        contentBottom,
                        projectsPlatform,
                        canCreateBot,
                        fourZoneTrailing,
                        sessionsTab,
                        activityTab,
                        feedBarHeight
                      }}
                      winHosts={partitionedCatalog.winHosts}
                      macHosts={partitionedCatalog.macHosts}
                      agentHandlers={agentActions.handlers}
                      onSelectProjectsPlatform={selectProjectsPlatform}
                      onSeeAllAgents={sessionsTab.seeAllAgents}
                      onFeedBarHeightChange={setFeedBarHeight}
                      onOpenFeed={() => selectTab('feed')}
                      onSeeAllBots={seeAllBots}
                      onOpenBot={openBot}
                      onOpenHost={openHost}
                      onOpenHostActions={openHostActions}
                      onRemoveHost={setConfirmRemove}
                      onOpenWorktree={openWorktree}
                      onOpenAgent={agentActions.handlers.onOpen}
                      onPairDesktop={pairDesktop}
                      onPastePairingCode={pastePairingCode}
                      onOpenAutomations={openAutomations}
                      onOpenAccounts={openMobileAccounts}
                      onOpenSettings={openSettings}
                      onToggleLayoutMode={zone.toggleLayoutMode}
                      onNewBot={openNewBot}
                      onNewWorkspace={newWorkspace}
                      onBotsBarHeightChange={setBotsBarHeight}
                      onAgentsBarHeightChange={setAgentsBarHeight}
                      onAutomationsHostChange={setAutomationsHostId}
                    />
                  </HomeTabPane>
                ) : null
              )}
              <MobileHomeFab
                visible={fab != null}
                accessibilityLabel={fab?.label ?? ''}
                bottom={spacing.lg}
                onPress={() => fab?.onPress()}
              />
            </View>
            <View onLayout={(event) => setTabBarHeight(event.nativeEvent.layout.height)}>
              <HomeTabBarUnderKeyboard focused={focused}>
                <AdaptiveHomeNavigation
                  zone={zone}
                  data={data}
                  focused={focused}
                  bottomInset={insets.bottom}
                  setReorderTabTarget={setReorderTabTarget}
                />
              </HomeTabBarUnderKeyboard>
            </View>
          </>
        )}
        {agentActions.sheet}
        <MobileTabOrderSheet
          target={reorderTabTarget}
          order={fourZoneTabOrder}
          onReorder={zone.reorderFourZoneTabs}
          onReset={zone.resetFourZoneTabOrder}
          onClose={() => setReorderTabTarget(null)}
        />
        <HomeNewBotSheet
          {...{ bots, clientOf }}
          visible={newBotOpen}
          onClose={() => setNewBotOpen(false)}
        />
        <MobileHomeHostActionModals
          {...{ data, actionTarget, confirmRemove }}
          onCloseActionTarget={() => setActionTarget(null)}
          onSelectRemove={(host) => setConfirmRemove(host)}
          onCloseConfirmRemove={() => setConfirmRemove(null)}
          onConfirmRemove={() => void handleRemove()}
          onReconnect={(hostId) => void forceReconnectHost?.(hostId)}
          onDisconnect={disconnectHostClient}
          onEditHost={openMobileHostEdit}
        />
      </SafeAreaView>
    </GestureHandlerRootView>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // Settings' grouped grey, so Home's white groups read in light.
  container: { flex: 1, backgroundColor: colors.groupedPage },
  fill: { flex: 1 }
}))
