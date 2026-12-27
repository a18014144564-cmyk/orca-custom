import { useCallback, useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import type { AgentListRow } from '../../agents/agent-list-rows'
import { botHomeWorktreeId, ensureBotHomeChat } from '../../bots/core/host-bots-read'
import { botPlaceClient } from '../../bots/chats/use-open-bot-home'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { FoldablePostureMetrics } from '../../layout/foldable-posture'
import { newWorkspaceOverlayHref } from '../../new-workspace/new-workspace-overlay-route'
import { triggerMediumImpact } from '../../platform/haptics/haptics'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { MobileHomeData } from '../use-mobile-home-data'
import type { FiveSlotHomeTabId, FourZoneHomeTabId, HomeTabId } from '../tabs/home-tabs'
import { MobileHomeBotsTab } from '../tabs/MobileHomeBotsTab'
import { MobileHomeProjectsTab } from '../tabs/MobileHomeProjectsTab'
import { MobileHomeRunningTab } from '../tabs/MobileHomeRunningTab'
import { MobileHomeUsageTab } from '../tabs/MobileHomeUsageTab'
import { MobileHomeDispatchTab } from '../dispatch/MobileHomeDispatchTab'
import {
  buildFoldableSecondaryCandidates,
  openMobileDispatchWindowInStage
} from './foldable-dispatch-open'
import type { MobileProjectsPlatform } from '../tabs/mobile-four-zone'
import { foldableStageHref, type FoldableStageTarget } from './foldable-stage-types'
import { useThemedStyles } from '../../theme/themed-styles'
import { mobileFoldableStyles } from './mobile-foldable-styles'
import { MobileFoldableRail } from './MobileFoldableRail'
import { MobileFoldableStage } from './MobileFoldableStage'
import { MobileFoldableTabletopView } from './MobileFoldableTabletopView'

const EMPTY_CANDIDATES: readonly FoldableStageTarget[] = []

export function MobileFoldableWorkbench(props: {
  foldable: FoldablePostureMetrics
  data: MobileHomeData
  fourZoneTabOrder: readonly FourZoneHomeTabId[]
  runningHomeRef: React.RefObject<(() => void) | null>
  activeTab: HomeTabId
  projectsPlatform: MobileProjectsPlatform
  winHosts: HostCatalogEntry[]
  macHosts: HostCatalogEntry[]
  botsBadge: number
  dispatchBadge: number
  projectsBadge: number
  runningBadge: number
  canCreateBot: boolean
  stageTarget: FoldableStageTarget | null
  onChangeStageTarget: (next: FoldableStageTarget | null) => void
  clientOf: (pairedHostId: string) => RpcClient | null
  onSelectTab: (tab: FiveSlotHomeTabId) => void
  onLongPressTab: (tab: FourZoneHomeTabId) => void
  onSelectProjectsPlatform: (platform: MobileProjectsPlatform) => void
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onOpenNewBot: () => void
  onOpenAccounts: (hostId: string) => void
  onPairDesktop: () => void
  onOpenSettings: () => void
  onToggleClassicLayout: () => void
}) {
  const styles = useThemedStyles(mobileFoldableStyles)
  const { foldable, data, stageTarget, onChangeStageTarget } = props
  const [midCollapsed, setMidCollapsed] = useState(false)
  const [splitActive, setSplitActive] = useState(false)
  const [tabletopDismissed, setTabletopDismissed] = useState(false)
  const [visitedMidTabs, setVisitedMidTabs] = useState<ReadonlySet<string>>(
    () => new Set([props.activeTab === 'usage' ? 'projects' : props.activeTab])
  )

  useEffect(() => {
    if (props.activeTab !== 'usage' && !visitedMidTabs.has(props.activeTab)) {
      setVisitedMidTabs((prev) => new Set([...prev, props.activeTab]))
    }
  }, [props.activeTab, visitedMidTabs])

  useEffect(() => {
    if (!foldable.isTabletop && tabletopDismissed) {
      setTabletopDismissed(false)
    }
  }, [foldable.isTabletop, tabletopDismissed])

  useEffect(() => {
    if (stageTarget != null) {
      return
    }
    const firstActive = data.activeAgents[0] ?? data.agentsNeedingYou[0]
    if (firstActive) {
      onChangeStageTarget({
        kind: 'session',
        source: 'project',
        hostId: firstActive.hostId,
        worktreeId: firstActive.entry.worktreeId,
        name: firstActive.entry.workspaceName || firstActive.title,
        paneKey: firstActive.entry.agent.paneKey
      })
    }
  }, [data.activeAgents, data.agentsNeedingYou, onChangeStageTarget, stageTarget])

  // Only build quick-pick candidates when split view is active to avoid wasted work on every WS tick.
  const secondaryCandidates = useMemo<readonly FoldableStageTarget[]>(
    () => (splitActive ? buildFoldableSecondaryCandidates(data) : EMPTY_CANDIDATES),
    [data, splitActive]
  )

  const handleOpenWorktreeInStage = useCallback(
    (host: HostCatalogEntry, row: Worktree, paneKey?: string) => {
      if (
        host.credentialStatus === 'missing' ||
        host.credentialStatus === 'temporarily-unavailable'
      ) {
        props.onOpenHost(host)
        return
      }
      onChangeStageTarget({
        kind: 'session',
        source: 'project',
        hostId: host.id,
        worktreeId: row.worktreeId,
        name: row.displayName?.trim() || row.repo,
        ...(paneKey ? { paneKey } : {})
      })
      if (splitActive) {
        setMidCollapsed(true)
      }
    },
    [onChangeStageTarget, props, splitActive]
  )

  const handleOpenAgentInStage = useCallback(
    (row: AgentListRow) => {
      onChangeStageTarget({
        kind: 'session',
        source: 'project',
        hostId: row.hostId,
        worktreeId: row.entry.worktreeId,
        name: row.entry.workspaceName || row.title,
        paneKey: row.entry.agent.paneKey
      })
      if (splitActive) {
        setMidCollapsed(true)
      }
    },
    [onChangeStageTarget, splitActive]
  )

  const handleOpenBotInStage = useCallback(
    (row: HomeBotRow, paneKey?: string) => {
      if (row.offline) {
        return
      }
      if (row.kind === 'group') {
        // Keep splitActive alive so Team chat works seamlessly in "左聊右看"!
        onChangeStageTarget({
          kind: 'group',
          hostId: row.pairedHostId,
          groupId: row.group.id,
          worktreeId: botHomeWorktreeId(row.group),
          name: row.group.name
        })
        if (splitActive) {
          setMidCollapsed(true)
        }
        return
      }
      if (row.kind !== 'bot') {
        return
      }
      const client = props.clientOf(row.pairedHostId)
      const place = { pairedHostId: row.pairedHostId, executionHost: row.executionHost }
      const target: FoldableStageTarget = {
        kind: 'session',
        source: 'bot',
        hostId: row.pairedHostId,
        worktreeId: botHomeWorktreeId(row.bot),
        name: row.bot.name,
        ...(paneKey ? { paneKey } : {}),
        ...(row.executionHost !== LOCAL_EXECUTION_HOST_ID
          ? { executionHost: row.executionHost }
          : {})
      }
      const commit = () => {
        onChangeStageTarget(target)
        if (splitActive) {
          setMidCollapsed(true)
        }
      }
      if (client) {
        void ensureBotHomeChat(botPlaceClient(client, place), row.bot.id).then(commit)
      } else {
        commit()
      }
    },
    [onChangeStageTarget, props, splitActive]
  )

  const handleOpenFullScreen = useCallback(
    (target: FoldableStageTarget) => {
      data.router.push(foldableStageHref(target))
    },
    [data.router]
  )

  const handleNewWorkspace = useCallback(() => {
    const ids = data.connectedHosts.map((host) => host.id)
    if (ids.length > 0) {
      data.router.push(newWorkspaceOverlayHref(ids))
    } else {
      props.onPairDesktop()
    }
  }, [data.connectedHosts, data.router, props])

  if (foldable.isTabletop && !tabletopDismissed) {
    return (
      <MobileFoldableTabletopView
        target={stageTarget}
        activeAgents={data.activeAgents}
        hingeCenter={foldable.hingeCenter}
        screenHeight={foldable.height}
        hingeGap={foldable.hingeGap}
        onSelectAgent={handleOpenAgentInStage}
        onOpenFullScreen={handleOpenFullScreen}
        onNewWorkspace={handleNewWorkspace}
        onExitTabletop={() => setTabletopDismissed(true)}
      />
    )
  }

  const isUsageTab = props.activeTab === 'usage'
  const isDispatchTab = props.activeTab === 'dispatch'
  const isFullStageTab = isUsageTab || isDispatchTab
  const showMidPane = !isFullStageTab && !midCollapsed

  const handleToggleSplit = () => {
    triggerMediumImpact()
    if (isFullStageTab) {
      props.onSelectTab('bots')
    }
    const next = !splitActive
    setSplitActive(next)
    setMidCollapsed(next)
  }

  const handleToggleMid = () => {
    setMidCollapsed((prev) => !prev)
  }

  return (
    <View style={styles.workbenchRoot}>
      <MobileFoldableRail
        tabs={props.fourZoneTabOrder}
        active={props.activeTab}
        midCollapsed={midCollapsed}
        splitActive={splitActive}
        botsBadge={props.botsBadge}
        dispatchBadge={props.dispatchBadge}
        projectsBadge={props.projectsBadge}
        runningBadge={props.runningBadge}
        onSelect={(next) => {
          props.onSelectTab(next)
          if (next !== 'usage' && next !== 'dispatch') {
            setMidCollapsed(false)
          }
        }}
        onLongPressTab={props.onLongPressTab}
        onToggleSplit={handleToggleSplit}
        onToggleMidCollapsed={handleToggleMid}
        onOpenSettings={props.onOpenSettings}
      />

      <View style={styles.stageContainer}>
        {isUsageTab ? (
          <View style={styles.stageRoot}>
            <MobileHomeUsageTab
              hosts={data.sortedHosts}
              connectedHosts={data.connectedHosts}
              hostCatalog={data.hostCatalog}
              hostCatalogLoaded={data.hostCatalogLoaded}
              hostCatalogAuthoritative={data.hostCatalogAuthoritative}
              hostStates={data.hostStates}
              accountsByHost={data.accountsByHost}
              stats={data.stats}
              bottomInset={16}
              onOpenAccounts={props.onOpenAccounts}
            />
          </View>
        ) : null}

        {visitedMidTabs.has('dispatch') || isDispatchTab ? (
          <View
            style={isDispatchTab ? styles.stageRoot : styles.stagePreservedHidden}
            pointerEvents={isDispatchTab ? 'auto' : 'none'}
            accessibilityElementsHidden={!isDispatchTab}
            importantForAccessibility={isDispatchTab ? 'auto' : 'no-hide-descendants'}
          >
            <MobileHomeDispatchTab
              data={data}
              bottomInset={16}
              wideLayout
              onOpenWindow={(win) =>
                openMobileDispatchWindowInStage({
                  win,
                  data,
                  onOpenBot: handleOpenBotInStage,
                  onOpenWorktree: handleOpenWorktreeInStage
                })
              }
            />
          </View>
        ) : null}

        {/* Keep visited mid-pane tabs and the live stage WebView mounted to avoid cold reloads and jank on tab switches. */}
        <View
          style={
            isFullStageTab ? styles.hidden : [styles.fillStageActive, { flexDirection: 'row' }]
          }
        >
          <View
            style={showMidPane ? [styles.midPane, { width: foldable.midPaneWidth }] : styles.hidden}
          >
            {visitedMidTabs.has('running') ? (
              <View style={props.activeTab === 'running' ? styles.fill : styles.hidden}>
                <MobileHomeRunningTab
                  runningHomeRef={props.runningHomeRef}
                  data={data}
                  winHosts={props.winHosts}
                  macHosts={props.macHosts}
                  bottomInset={16}
                  compact
                  selectedTarget={stageTarget}
                  onOpenAgent={handleOpenAgentInStage}
                  onOpenBot={handleOpenBotInStage}
                  onOpenSettings={props.onOpenSettings}
                />
              </View>
            ) : null}
            {visitedMidTabs.has('bots') ? (
              <View style={props.activeTab === 'bots' ? styles.fill : styles.hidden}>
                <MobileHomeBotsTab
                  onOpenSettings={props.onOpenSettings}
                  onPairDesktop={props.onPairDesktop}
                  data={data}
                  bottomInset={16}
                  onNewBot={props.canCreateBot ? props.onOpenNewBot : undefined}
                  onOpenBot={handleOpenBotInStage}
                  rowKind="all"
                  mergedFilter
                  titleOverride="Bot"
                />
              </View>
            ) : null}
            {visitedMidTabs.has('projects') ||
            (props.activeTab !== 'bots' && props.activeTab !== 'running') ? (
              <View
                style={
                  props.activeTab !== 'bots' &&
                  props.activeTab !== 'running' &&
                  props.activeTab !== 'usage' &&
                  props.activeTab !== 'dispatch'
                    ? styles.fill
                    : styles.hidden
                }
              >
                <MobileHomeProjectsTab
                  platform={props.projectsPlatform}
                  onSelectPlatform={props.onSelectProjectsPlatform}
                  data={data}
                  winHosts={props.winHosts}
                  macHosts={props.macHosts}
                  bottomInset={16}
                  onOpenHost={props.onOpenHost}
                  onOpenHostActions={props.onOpenHostActions}
                  onOpenWorktree={handleOpenWorktreeInStage}
                  onOpenAgent={handleOpenAgentInStage}
                  onPairDesktop={props.onPairDesktop}
                  onOpenSettings={props.onOpenSettings}
                  onToggleClassicLayout={props.onToggleClassicLayout}
                />
              </View>
            ) : null}
          </View>

          <MobileFoldableStage
            target={stageTarget}
            secondaryCandidates={secondaryCandidates}
            midCollapsed={midCollapsed}
            splitActive={splitActive}
            hingeGap={foldable.hingeGap}
            onToggleMidCollapsed={handleToggleMid}
            onToggleSplit={handleToggleSplit}
            onOpenFullScreen={handleOpenFullScreen}
          />
        </View>
      </View>
    </View>
  )
}
