import { Plus, Users } from 'lucide-react-native'
import { MobileBotFaceIcon } from '../../components/icons/MobileBotFaceIcon'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Animated as ScrollAnimated, View, type HostInstance } from 'react-native'
import { countMergedBotSegments, MobileBotsSegmentBar } from './MobileBotsSegmentBar'
import { MobileBotsListEnd } from '../../bots/MobileBotsSectionHeader'
import { pairedHostIdOfBotsKey } from '../../bots/core/host-bots-read'
import {
  HomeBotsFirstState,
  HomeBotsUpdateRows,
  homeBotsUpdateTarget
} from '../bots/HomeBotsUpdateRows'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import {
  MobileNoMatchState,
  MobileStateView,
  MobileOfflineState
} from '../../components/feedback/MobileStateView'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { PullDownMenu } from '../../components/nav-bar/PullDownMenu'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { layout, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import type { HomeBotRow } from '../bots/home-bot-rows'
import { homeBotsNotice } from '../bots/home-bots-notice'
import { HomeBotsReadFailure } from '../bots/HomeBotsReadFailure'
import { MobileHomeBotList } from '../bots/MobileHomeBotRow'
import { MobileHomeBotsList } from '../bots/MobileHomeBotsList'
import { useHomeNewGroup } from '../bots/use-home-new-group'
import {
  MobileSharedAgentRequestRows,
  useSharedAgentRequests
} from '../bots/MobileSharedAgentRequestRows'
import type { MobileHomeData } from '../use-mobile-home-data'
import { useForceReconnect } from '../../transport/connection/host-client-hooks'
import { filterHomeBotRowsByKind } from './mobile-four-zone'
import { filterHomeBotRows, MobileHomeBotsBottomBar } from './MobileHomeBotsBottomBar'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { useHomeBotAskLines } from '../bots/use-home-bot-ask-lines'

export { homeBotsNotice } from '../bots/home-bots-notice'
import { homeBotFolders } from '../bots/home-bot-folders'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import { MobileHomeTabHeader, useMobileHomeTabTitle } from './MobileHomeTabHeader'
import { FeedSkeletonRows } from './FeedSkeletonRows'
import { useWhileActive } from './use-while-active'

const LOADING_ROWS = Array.from({ length: 7 }, () => 62)

/** Every bot on every paired computer and the servers they relay, needs-you first. */
export function MobileHomeBotsTab(props: {
  data: MobileHomeData
  bottomInset: number
  /** The tab is showing; a hidden tab keeps its list but drops its bar. */
  active?: boolean
  /** What the bar and keyboard cover, for Home's toasts. */
  onBarHeightChange?: (height: number) => void
  /** Absent when no connected computer takes a new bot. */
  onNewBot?: () => void
  onOpenBot: (row: HomeBotRow, paneKey?: string) => void
  /** Optional 4-zone filter: 'bot' isolates individual bots from teams. */
  rowKind?: 'all' | 'bot' | 'group'
  /** Show the merged All / Teams / Personal switcher under the header. */
  mergedFilter?: boolean
  titleOverride?: string
  onOpenFeed?: () => void
  onOpenSettings: () => void
  onPairDesktop: () => void
  trailingExtra?: ReactNode
}) {
  const forceReconnect = useForceReconnect()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data, rowKind = 'all', mergedFilter = false, active = true } = props
  const [segment, setSegment] = useState<'all' | 'group' | 'bot'>('all')
  const effectiveRowKind = mergedFilter ? segment : rowKind
  const tabTitle = useMobileHomeTabTitle()
  const title = props.titleOverride ?? t('home.tabs.bots', 'Bots')
  const [query, setQuery] = useState('')
  const [barHeight, setBarHeight] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const newRef = useRef<HostInstance>(null)
  const { onBarHeightChange } = props
  const onBarHeight = useCallback(
    (height: number) => {
      setBarHeight(height)
      onBarHeightChange?.(height)
    },
    [onBarHeightChange]
  )
  const { allClients, router } = data
  const clientOf = useCallback(
    (hostId: string) => allClients.find((entry) => entry.hostId === hostId)?.client ?? null,
    [allClients]
  )
  const onNavigateHref = useCallback((href: string) => router.push(href as never), [router])
  const enableChatTree = active && effectiveRowKind !== 'group'
  const newGroup = useHomeNewGroup({
    hosts: data.sortedHosts,
    bots: data.bots,
    hostStates: data.hostStates,
    clientOf,
    router: data.router,
    active
  })
  const hostIds = useMemo(() => data.hostCatalog.map((host) => host.id), [data.hostCatalog])
  const requests = useSharedAgentRequests(hostIds)
  const listed = requests.length > 0
  const segCounts = useMemo(
    () => (mergedFilter ? countMergedBotSegments(data.bots.rows) : { all: 0, group: 0, solo: 0 }),
    [data.bots.rows, mergedFilter]
  )
  const rows = useMemo(
    () => filterHomeBotRowsByKind(data.bots.rows, effectiveRowKind),
    [data.bots.rows, effectiveRowKind]
  )
  const canCreate = props.onNewBot !== undefined
  const notice = useMemo(
    () => homeBotsNotice({ ...data.bots, rows }, t, listed, canCreate),
    [data.bots, rows, t, listed, canCreate]
  )
  const newActions: ActionSheetAction[] = [
    ...(props.onNewBot
      ? [
          {
            id: 'new-bot',
            label: t('bots.section.newBot', 'New bot'),
            icon: MobileBotFaceIcon,
            closeBeforePress: true,
            onPress: props.onNewBot
          }
        ]
      : []),
    ...(newGroup.available
      ? [
          {
            id: 'new-group',
            label: t('bots.groups.newGroup', 'New group'),
            icon: Users,
            closeBeforePress: true,
            onPress: newGroup.start
          }
        ]
      : [])
  ]
  const showNewActions = newActions.length > 0 && notice.kind !== 'first'
  const segmentBar = mergedFilter ? (
    <MobileBotsSegmentBar
      segment={segment}
      allCount={segCounts.all}
      groupCount={segCounts.group}
      soloCount={segCounts.solo}
      onChange={setSegment}
    />
  ) : null
  const header = (
    <MobileHomeTabHeader
      title={title}
      tabTitle={tabTitle}
      trailing={
        props.trailingExtra || showNewActions ? (
          <>
            {props.trailingExtra}
            {showNewActions ? (
              <NavBarButton
                ref={newRef}
                icon={Plus}
                accessibilityLabel={
                  newActions.length === 1
                    ? newActions[0].label
                    : t('home.bots.new', 'New bot or group')
                }
                active={menuOpen}
                onPress={newActions.length === 1 ? newActions[0].onPress : () => setMenuOpen(true)}
              />
            ) : null}
          </>
        ) : undefined
      }
    />
  )
  const chrome = (
    <>
      <PullDownMenu
        visible={menuOpen}
        anchorRef={newRef}
        groups={[newActions]}
        onClose={() => setMenuOpen(false)}
      />
      {newGroup.sheets}
    </>
  )
  const listedRows = useWhileActive(rows, active)
  const folderSource = useWhileActive(data.bots.folderSource, active)
  const activeAsks = useWhileActive(data.needsYou.asks, active)
  const activeUnfetchedItemsByBot = useWhileActive(data.needsYou.unfetchedItemsByBot, active)
  const askingBotIds = useWhileActive(data.needsYou.askingBotIds, active)
  const activeNow = useWhileActive(data.agentList.now, active)
  const folders = useMemo(() => homeBotFolders(folderSource), [folderSource])
  const shown = useMemo(
    () => filterHomeBotRows(listedRows, query, folders),
    [listedRows, query, folders]
  )
  const { onOpenBot } = props
  const { askLines, askCount } = useHomeBotAskLines({
    asks: activeAsks,
    rows: listedRows,
    unfetchedItemsByBot: activeUnfetchedItemsByBot,
    now: activeNow,
    onOpenBot
  })
  const searchable = active && rows.length > 0
  // Without its bar (no bots, or another tab), the tab covers nothing above the tab bar.
  useEffect(() => {
    if (!searchable) {
      onBarHeight(0)
    }
  }, [searchable, onBarHeight])
  if (!data.hostCatalogLoaded || notice.kind === 'waiting') {
    return (
      <>
        {header}
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t('home.bots.loading', 'Loading bots…')}
          style={styles.loading}
        >
          <FeedSkeletonRows kind="bots" heights={LOADING_ROWS} plain revealed pulse={false} />
        </View>
      </>
    )
  }
  if (
    !data.hostCatalogAuthoritative ||
    (notice.kind === 'unavailable' && data.hostCatalog.length > 0)
  ) {
    return (
      <>
        {header}
        <MobileStateView
          icon={MobileBotFaceIcon}
          title={t('home.bots.unavailable', 'Bots unavailable')}
          message={
            props.onOpenFeed
              ? t('home.bots.checkComputers', 'Check your computer connections in Feed.')
              : undefined
          }
          action={
            props.onOpenFeed
              ? { label: t('home.bots.openFeed', 'Open Feed'), onPress: props.onOpenFeed }
              : { label: t('common.settings', 'Settings'), onPress: props.onOpenSettings }
          }
          bottomInset={props.bottomInset}
        />
      </>
    )
  }
  if (notice.kind === 'failed') {
    return (
      <>
        {header}
        <ScrollAnimated.ScrollView {...tabTitle.scrollProps} contentContainerStyle={styles.empty}>
          <HomeBotsReadFailure failures={notice.failures} bottomInset={props.bottomInset} />
        </ScrollAnimated.ScrollView>
        {chrome}
      </>
    )
  }
  if (notice.kind === 'unavailable' || notice.kind === 'first') {
    return (
      <>
        {header}
        <ScrollAnimated.ScrollView {...tabTitle.scrollProps} contentContainerStyle={styles.empty}>
          <HomeBotsFirstState
            pair={data.hostCatalog.length === 0}
            bottomInset={props.bottomInset}
            onPairDesktop={props.onPairDesktop}
            onNewBot={props.onNewBot}
          />
        </ScrollAnimated.ScrollView>
      </>
    )
  }
  if (notice.kind === 'offline') {
    const { entry } = notice
    const host = pairedHostIdOfBotsKey(entry.key) ?? entry.key
    const reconnect =
      entry.desktopLabel === undefined && data.sortedHosts.some((item) => item.id === host)
        ? forceReconnect
        : null
    return (
      <>
        {header}
        <MobileOfflineState
          hostName={entry.label}
          onReconnect={reconnect ? () => void reconnect(host) : null}
          bottomInset={props.bottomInset}
        />
      </>
    )
  }
  const narrowed = listedRows.length > 0 && query.trim() !== ''
  const listStyle = [
    { paddingBottom: searchable ? barHeight + spacing.sm : props.bottomInset },
    isWideLayout && {
      maxWidth: contentMaxWidth,
      width: '100%' as const,
      alignSelf: 'center' as const
    }
  ]
  return (
    <>
      {header}
      {segmentBar}
      {notice.kind === 'empty' ? (
        <MobileHomeTabEmpty
          icon={MobileBotFaceIcon}
          title={notice.title}
          message={notice.message}
        />
      ) : notice.kind === 'update' && notice.entries.length === 1 && notice.entries[0] ? (
        <HostUpdateNotice
          variant="screen"
          feature={t('home.bots.needsNewerOrca', 'Bots need a newer version.')}
          {...homeBotsUpdateTarget(notice.entries[0])}
          bottomInset={props.bottomInset}
        />
      ) : notice.kind === 'update' ? (
        <ScrollAnimated.ScrollView {...tabTitle.scrollProps} contentContainerStyle={listStyle}>
          <View style={styles.content}>
            <HomeBotsUpdateRows entries={notice.entries} />
          </View>
        </ScrollAnimated.ScrollView>
      ) : (
        <ScrollAnimated.ScrollView
          {...tabTitle.scrollProps}
          contentContainerStyle={listStyle}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {requests.length > 0 && !narrowed ? (
            <>
              <MobileHomeSectionHeading prominent title={t('home.bots.invites', 'Invites')} first />
              <MobileSharedAgentRequestRows requests={requests} />
            </>
          ) : null}
          <View style={styles.content}>
            {!narrowed && notice.failures.length > 0 ? (
              <HomeBotsReadFailure failures={notice.failures} inline />
            ) : null}
            {shown.length === 0 && narrowed ? (
              <MobileNoMatchState onClear={() => setQuery('')} />
            ) : enableChatTree ? (
              <MobileHomeBotList
                {...{
                  listedRows,
                  folders,
                  query,
                  narrowed,
                  enableChatTree,
                  clientOf,
                  onNavigateHref
                }}
                rows={shown}
                onOpen={onOpenBot}
              />
            ) : null}
          </View>
          {!enableChatTree && !(shown.length === 0 && narrowed) ? (
            <MobileHomeBotsList
              {...{ listedRows, folders, query, narrowed, askCount, askingBotIds }}
              rows={shown}
              asks={askLines}
              underInvites={requests.length > 0}
              onOpen={onOpenBot}
            />
          ) : null}
          <View style={styles.content}>
            {narrowed ? null : (
              <>
                {notice.lines.length > 0 ? (
                  <MobileBotsListEnd lines={notice.lines} underRows={listedRows.length > 0} />
                ) : null}
                {notice.updates.length > 0 ? <HomeBotsUpdateRows entries={notice.updates} /> : null}
              </>
            )}
          </View>
        </ScrollAnimated.ScrollView>
      )}
      {searchable ? (
        <MobileHomeBotsBottomBar
          {...{ query }}
          onQueryChange={setQuery}
          onCoveredHeightChange={onBarHeight}
        />
      ) : null}
      {chrome}
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  // Notices keep the page's inset; the bots' rows run edge to edge, as Sessions'.
  content: { paddingHorizontal: layout.screenInset },
  loading: { paddingTop: spacing.sm },
  empty: { flexGrow: 1 }
}))
