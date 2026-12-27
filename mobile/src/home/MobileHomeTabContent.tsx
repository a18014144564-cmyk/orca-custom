import { LayoutGrid, Settings } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import type { AgentListRow } from '../agents/agent-list-rows'
import { AgentSpinnerActiveContext } from '../agents/presentation/agent-spinner-visibility'
import type { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import type { HostCatalogEntry, HostProfile } from '../host-catalog/host-profile'
import { getHostListActionSheetActions } from '../host-list-action-sheet-actions'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useSoftKeyboard } from '../platform/keyboard/keyboard-occlusion'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { mobileConnectionPathLabel } from '../transport/connection/mobile-connection-path-label'
import { resolveHomeHostConnectionState } from '../transport/hosts/home-host-auto-connect'
import { hostEndpointLabel } from '../transport/hosts/host-endpoint-label'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import type { HomeBotRow } from './bots/home-bot-rows'
import { MobileCustomBuildBadge } from '../app-update/custom-build-badge'
import type { MobileHomeData } from './use-mobile-home-data'
import { MobileHomeAgentsTab } from './tabs/MobileHomeAgentsTab'
import { MobileHomeAutomationsTab } from './tabs/MobileHomeAutomationsTab'
import { MobileHomeBotsTab } from './tabs/MobileHomeBotsTab'
import { MobileHomeFeedTab } from './tabs/MobileHomeFeedTab'
import { MobileHomeProjectsTab } from './tabs/MobileHomeProjectsTab'
import { MobileHomeRunningTab } from './tabs/MobileHomeRunningTab'
import { MobileHomeDispatchTab } from './dispatch/MobileHomeDispatchTab'
import { readMobileDispatchPeers } from './dispatch/mobile-dispatch-actions'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { resolveMobileDispatchHost } from '../../../src/shared/dispatch/dispatch-host-route'
import { MobileHomeTabHeaderButton } from './tabs/MobileHomeTabHeader'
import type { useHomeActivityHost } from './tabs/use-home-activity-host'
import type { useHomeSessionsSegment } from './tabs/use-home-sessions-segment'
import { MobileHomeActivityTab } from './tabs/MobileHomeActivityTab'
import { MobileHomeUsageTab } from './tabs/MobileHomeUsageTab'
import type { HomeTabId } from './tabs/home-tabs'
import type { MobileProjectsPlatform } from './tabs/mobile-four-zone'

export function MobileHomeTabContent(props: {
  runningHomeRef: React.RefObject<(() => void) | null>
  id: HomeTabId
  active: boolean
  layoutMode: 'four-zone' | 'classic'
  data: MobileHomeData
  contentBottom: number
  projectsPlatform: MobileProjectsPlatform
  winHosts: HostCatalogEntry[]
  macHosts: HostCatalogEntry[]
  agentHandlers: ReturnType<typeof useAgentListRowActions>['handlers']
  canCreateBot: boolean
  fourZoneTrailing: ReactNode
  onSelectProjectsPlatform: (platform: MobileProjectsPlatform) => void
  sessionsTab: ReturnType<typeof useHomeSessionsSegment>
  activityTab: ReturnType<typeof useHomeActivityHost>
  feedBarHeight: number
  onFeedBarHeightChange: (height: number) => void
  onSeeAllAgents: () => void
  onOpenFeed: () => void
  onSeeAllBots: () => void
  onOpenBot: (row: HomeBotRow, paneKey?: string) => void
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onRemoveHost: (host: { id: string; name: string }) => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree, paneKey?: string) => void
  onOpenAgent: (row: AgentListRow) => void
  onPairDesktop: () => void
  onPastePairingCode: (code: string) => void
  onOpenAutomations: (hostId: string) => void
  onOpenAccounts: (hostId: string) => void
  onOpenSettings: () => void
  onToggleLayoutMode: () => void
  onNewBot: () => void
  onNewWorkspace: () => void
  onBotsBarHeightChange: (height: number) => void
  onAgentsBarHeightChange: (height: number) => void
  onAutomationsHostChange: (hostId: string | null) => void
}) {
  const t = useMobileTranslation()

  const { id, active, layoutMode, data, contentBottom } = props

  if (id === 'running') {
    return (
      <MobileHomeRunningTab
        runningHomeRef={props.runningHomeRef}
        data={data}
        winHosts={props.winHosts}
        macHosts={props.macHosts}
        bottomInset={contentBottom}
        onOpenAgent={props.onOpenAgent}
        onOpenBot={props.onOpenBot}
        onOpenSettings={props.onOpenSettings}
      />
    )
  }
  if (id === 'dispatch') {
    return (
      <MobileHomeDispatchTab
        data={data}
        active={active}
        bottomInset={contentBottom}
        onOpenWindow={(win) => {
          const resolved = resolveMobileDispatchHost(
            win.hostRuntimeId,
            readMobileDispatchPeers(data),
            win.hostLabel
          )
          if (resolved.kind === 'unresolved') {
            return
          }
          if (win.kind === 'bot' && win.botId) {
            const botRow = data.bots.rows.find(
              (r) =>
                r.kind === 'bot' && r.bot.id === win.botId && r.pairedHostId === resolved.hostId
            )
            if (botRow) {
              const sid = win.botSessionId || win.orcaSessionId
              const targetPaneKey = win.paneKey || (sid ? chatPaneKey(sid) : undefined)
              props.onOpenBot(botRow, targetPaneKey)
              return
            }
          }
          if (win.worktreeId) {
            const host = data.sortedHostCatalog.find((h) => h.id === resolved.hostId)
            const wtRow = data.worktreeInfo[resolved.hostId]?.rows?.find(
              (row) => row.worktreeId === win.worktreeId
            )
            if (host && wtRow) {
              props.onOpenWorktree(host, wtRow, win.paneKey)
            }
          }
        }}
      />
    )
  }
  if (id === 'projects') {
    return (
      <MobileHomeProjectsTab
        platform={props.projectsPlatform}
        onSelectPlatform={props.onSelectProjectsPlatform}
        data={data}
        winHosts={props.winHosts}
        macHosts={props.macHosts}
        bottomInset={contentBottom}
        onOpenHost={props.onOpenHost}
        onOpenHostActions={props.onOpenHostActions}
        onOpenWorktree={props.onOpenWorktree}
        onOpenAgent={props.onOpenAgent}
        onPairDesktop={props.onPairDesktop}
        onOpenSettings={props.onOpenSettings}
        onToggleClassicLayout={props.onToggleLayoutMode}
      />
    )
  }
  if (id === 'feed') {
    return (
      <MobileHomeFeedTab
        barHeight={props.feedBarHeight}
        onBarHeightChange={props.onFeedBarHeightChange}
        onNewWorkspace={data.connectedHosts.length > 0 ? props.onNewWorkspace : undefined}
        onNewBot={props.canCreateBot ? props.onNewBot : undefined}
        data={data}
        bottomInset={contentBottom}
        agentHandlers={props.agentHandlers}
        onSeeAllAgents={props.onSeeAllAgents}
        onOpenBot={props.onOpenBot}
        onSeeAllBots={props.onSeeAllBots}
        onSeeAllAsks={props.activityTab.seeAllAsks}
        onOpenHost={props.onOpenHost}
        onOpenHostActions={props.onOpenHostActions}
        onRemoveHost={props.onRemoveHost}
        onPairDesktop={props.onPairDesktop}
        onPastePairingCode={props.onPastePairingCode}
        onOpenSettings={props.onOpenSettings}
        active={active}
      />
    )
  }
  if (id === 'bots') {
    return (
      <MobileHomeBotsTab
        onOpenFeed={layoutMode === 'classic' ? props.onOpenFeed : undefined}
        onOpenSettings={props.onOpenSettings}
        onPairDesktop={props.onPairDesktop}
        data={data}
        bottomInset={contentBottom}
        active={active}
        onBarHeightChange={props.onBotsBarHeightChange}
        onNewBot={props.canCreateBot ? props.onNewBot : undefined}
        onOpenBot={props.onOpenBot}
        rowKind="all"
        mergedFilter={layoutMode === 'four-zone'}
        titleOverride={layoutMode === 'four-zone' ? t('fourZone.bot', 'Bot') : undefined}
        trailingExtra={
          layoutMode === 'four-zone' ? (
            props.fourZoneTrailing
          ) : (
            <MobileHomeTabHeaderButton
              icon={LayoutGrid}
              accessibilityLabel={t('fourZone.returnToFourSections', 'Return to four sections')}
              onPress={props.onToggleLayoutMode}
            />
          )
        }
      />
    )
  }
  if (id === 'agents') {
    return (
      <MobileHomeAgentsTab
        segment={props.sessionsTab.segment}
        onSegmentChange={props.sessionsTab.setSegment}
        data={data}
        handlers={props.agentHandlers}
        active={active}
        onBarHeightChange={props.onAgentsBarHeightChange}
        onNewWorkspace={data.connectedHosts.length > 0 ? props.onNewWorkspace : undefined}
      />
    )
  }
  if (id === 'activity') {
    return (
      <MobileHomeActivityTab
        data={data}
        agentHandlers={props.agentHandlers}
        active={active}
        pickedHost={props.activityTab.hostId}
        onPickHost={props.activityTab.setHostId}
      />
    )
  }
  if (id === 'usage') {
    return (
      <MobileHomeUsageTab
        active={active}
        hosts={data.sortedHosts}
        connectedHosts={data.connectedHosts}
        hostCatalog={data.hostCatalog}
        hostCatalogLoaded={data.hostCatalogLoaded}
        hostCatalogAuthoritative={data.hostCatalogAuthoritative}
        hostStates={data.hostStates}
        accountsByHost={data.accountsByHost}
        stats={data.stats}
        bottomInset={contentBottom}
        onOpenAccounts={props.onOpenAccounts}
        trailingExtra={layoutMode === 'four-zone' ? props.fourZoneTrailing : undefined}
      />
    )
  }
  return (
    <MobileHomeAutomationsTab
      active={active}
      hosts={data.sortedHosts}
      connectedHosts={data.connectedHosts}
      hostCatalog={data.hostCatalog}
      hostCatalogLoaded={data.hostCatalogLoaded}
      hostCatalogAuthoritative={data.hostCatalogAuthoritative}
      hostStates={data.hostStates}
      bottomInset={contentBottom}
      onOpenAutomations={props.onOpenAutomations}
      onHostChange={props.onAutomationsHostChange}
    />
  )
}

export function MobileFourZoneTrailing(props: {
  onToggleLayoutMode: () => void
  onOpenSettings: () => void
  settingsLabel: string
}) {
  const t = useMobileTranslation()

  return (
    <>
      <MobileCustomBuildBadge onPress={props.onOpenSettings} />
      <MobileHomeTabHeaderButton
        icon={LayoutGrid}
        accessibilityLabel={t('fourZone.switchToClassicView', 'Switch to classic view')}
        onPress={props.onToggleLayoutMode}
      />
      <MobileHomeTabHeaderButton
        icon={Settings}
        accessibilityLabel={props.settingsLabel}
        onPress={props.onOpenSettings}
      />
    </>
  )
}

export function MobileHomeHostActionModals(props: {
  data: MobileHomeData
  actionTarget: HostProfile | null
  confirmRemove: { id: string; name: string } | null
  onCloseActionTarget: () => void
  onSelectRemove: (host: { id: string; name: string }) => void
  onCloseConfirmRemove: () => void
  onConfirmRemove: () => void
  onReconnect: (hostId: string) => void
  onDisconnect: (hostId: string) => void
  onEditHost: (hostId: string) => void
}) {
  const t = useMobileTranslation()
  const { data, actionTarget, confirmRemove } = props
  const actionTargetPath = actionTarget ? data.hostConnections[actionTarget.id]?.path : undefined
  const actionTargetConnected =
    actionTarget != null && data.hostStates[actionTarget.id] === 'connected'

  return (
    <>
      <ActionSheetModal
        visible={actionTarget != null}
        title={actionTarget?.name}
        message={
          actionTarget
            ? [
                [
                  actionTargetConnected && actionTargetPath
                    ? mobileConnectionPathLabel(actionTargetPath, t)
                    : null,
                  hostEndpointLabel(actionTarget.endpoint, t)
                ]
                  .filter(Boolean)
                  .join(' · '),
                actionTarget.relay
                  ? null
                  : t(
                      'home.screen.sameNetworkOnly',
                      'Connects on the same Wi-Fi or Tailscale. To connect from anywhere, sign in to Orca on your computer and pair again.'
                    )
              ]
                .filter(Boolean)
                .join('\n')
            : undefined
        }
        actions={getHostListActionSheetActions({
          host: actionTarget,
          state: actionTarget
            ? resolveHomeHostConnectionState(
                actionTarget.id,
                data.hostStates[actionTarget.id],
                data.autoConnectHostIds
              )
            : 'disconnected',
          hasEverConnected: actionTarget
            ? (data.hostLastConnected[actionTarget.id] ?? null) != null
            : false,
          onDismiss: props.onCloseActionTarget,
          onReconnect: props.onReconnect,
          onDisconnect: props.onDisconnect,
          onDiagnostics: (hostId) =>
            data.router.push({ pathname: '/connection-log', params: { hostId } }),
          onEdit: props.onEditHost,
          onRemove: props.onSelectRemove,
          t
        })}
        onClose={props.onCloseActionTarget}
      />
      <ConfirmModal
        visible={confirmRemove != null}
        title={t('home.screen.removeComputerTitle', 'Remove computer')}
        message={t(
          'home.screen.removeComputerMessage',
          'Remove “{{name}}”? You can pair it again later.',
          { name: confirmRemove?.name }
        )}
        confirmLabel={t('common.remove', 'Remove')}
        destructive
        onConfirm={props.onConfirmRemove}
        onCancel={props.onCloseConfirmRemove}
      />
    </>
  )
}

export function HomeTabPane(props: {
  id?: HomeTabId
  visible: boolean
  spinnerActive: boolean
  children: ReactNode
}) {
  const styles = useThemedStyles(paneStylesSheet)
  const hiddenPreserved = !props.visible && props.id === 'dispatch'
  return (
    <View
      style={props.visible ? styles.fill : hiddenPreserved ? styles.hiddenPreserved : styles.hidden}
      pointerEvents={props.visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!props.visible}
      importantForAccessibility={props.visible ? 'auto' : 'no-hide-descendants'}
    >
      <AgentSpinnerActiveContext value={props.spinnerActive}>
        {props.children}
      </AgentSpinnerActiveContext>
    </View>
  )
}

export function HomeTabBarUnderKeyboard(props: { focused: boolean; children: ReactNode }) {
  const styles = useThemedStyles(paneStylesSheet)
  const keyboardUp = useSoftKeyboard().visible
  return <View style={props.focused && keyboardUp && styles.hidden}>{props.children}</View>
}

const paneStylesSheet = themedStyleSheet((colors) => ({
  fill: { flex: 1, zIndex: 1, backgroundColor: colors.groupedPage },
  hiddenPreserved: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 0 },
  hidden: { display: 'none' }
}))
