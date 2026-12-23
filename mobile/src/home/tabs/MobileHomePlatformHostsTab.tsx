import { Laptop, LayoutGrid, Monitor, Plus, Settings } from 'lucide-react-native'
import { useMemo } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { MobileAgentListRows, type AgentListRowHandlers } from '../../agents/MobileAgentListRows'
import type { HostCatalogEntry, HostProfile } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { radii, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { MobileHomeHostList } from '../MobileHomeHostList'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import type { MobileHomeData } from '../use-mobile-home-data'
import { filterAgentRowsByHostIds } from './mobile-four-zone'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import { MobileHomeTabHeader, MobileHomeTabHeaderButton } from './MobileHomeTabHeader'

/** 4-zone Win or Mac tab: shows paired hosts for that OS and their live workspaces/agents. */
export function MobileHomePlatformHostsTab(props: {
  platform: 'win' | 'mac'
  data: MobileHomeData
  hosts: HostCatalogEntry[]
  profiles: HostProfile[]
  bottomInset: number
  agentHandlers: AgentListRowHandlers
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onOpenSettings: () => void
  onToggleClassicLayout: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data, hosts, platform, profiles } = props

  const isWin = platform === 'win'
  const title = isWin ? 'Win' : 'Mac'
  const Icon = isWin ? Monitor : Laptop

  const hostIds = useMemo(() => hosts.map((host) => host.id), [hosts])
  const platformAgents = useMemo(
    () => filterAgentRowsByHostIds(data.activeAgents, hostIds),
    [data.activeAgents, hostIds]
  )

  const header = (
    <MobileHomeTabHeader
      title={title}
      trailing={
        <>
          <MobileHomeTabHeaderButton
            icon={LayoutGrid}
            accessibilityLabel={t('fourZone.switchToClassicView', 'Switch to classic view')}
            onPress={props.onToggleClassicLayout}
          />
          <MobileHomeTabHeaderButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={props.onOpenSettings}
          />
        </>
      }
    />
  )

  if (!data.hostCatalogLoaded) {
    return header
  }

  if (hosts.length === 0) {
    return (
      <>
        {header}
        <View style={styles.emptyWrap}>
          <MobileHomeTabEmpty
            icon={Icon}
            title={
              isWin
                ? t('fourZone.noPairedWindowsHosts', 'No paired Windows hosts')
                : t('fourZone.noPairedMacHosts', 'No paired Mac hosts')
            }
            message={
              isWin
                ? t(
                    'fourZone.pairYourWindowsPCToAccessProjectsCode',
                    'Pair your Windows PC to access projects, code, terminals, browsers and workspaces.'
                  )
                : t(
                    'fourZone.pairYourMacToAccessProjectsCodeTerminals',
                    'Pair your Mac to access projects, code, terminals, browsers and workspaces.'
                  )
            }
          />
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
            onPress={props.onPairDesktop}
          >
            <Plus size={16} color="#fff" />
            <Text style={styles.pairButtonText}>
              {isWin
                ? t('fourZone.pairWindowsHost', 'Pair Windows host')
                : t('fourZone.pairMacHost', 'Pair Mac host')}
            </Text>
          </Pressable>
        </View>
      </>
    )
  }

  return (
    <>
      {header}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
      >
        <MobileHomeHostList
          autoConnectHostIds={data.autoConnectHostIds}
          first
          hostAttempts={data.hostAttempts}
          hostLastConnected={data.hostLastConnected}
          hostConnections={data.hostConnections}
          hosts={hosts}
          hostStates={data.hostStates}
          needsYouByHost={data.needsYouByHost}
          worktreeInfo={data.worktreeInfo}
          onOpen={props.onOpenHost}
          onOpenActions={props.onOpenHostActions}
          onRemove={(removed) => {
            const match = hosts.find((host) => host.id === removed.id)
            if (match) {
              props.onOpenHostActions(match)
            }
          }}
          onPairDesktop={props.onPairDesktop}
          now={data.agentList.now}
        />
        {platformAgents.length > 0 ? (
          <>
            <MobileHomeSectionHeading
              title={
                isWin
                  ? t('fourZone.activeWindowsChats', 'Active Windows chats')
                  : t('fourZone.activeMacChats', 'Active Mac chats')
              }
              count={platformAgents.length}
              first={false}
            />
            <MobileAgentListRows
              rows={platformAgents}
              footer="workspace"
              nameDesktop={profiles.length > 1}
              hosts={profiles}
              handlers={props.agentHandlers}
            />
          </>
        ) : null}
      </ScrollView>
    </>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  content: { paddingHorizontal: spacing.lg },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: spacing.xl
  },
  pairButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.accentBlue,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.pill
  },
  pairButtonPressed: { opacity: 0.85 },
  pairButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600'
  }
}))
