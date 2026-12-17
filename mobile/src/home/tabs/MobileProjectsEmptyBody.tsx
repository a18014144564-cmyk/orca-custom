import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { FolderGit2, Laptop, Monitor, Plus } from 'lucide-react-native'
import { memo } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { mobileHomeProjectsStyles } from './mobile-home-projects-styles'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'

export const MobileProjectsEmptyBody = memo(function MobileProjectsEmptyBody(props: {
  isWin: boolean
  hosts: readonly HostCatalogEntry[]
  hostStates: Readonly<Record<string, ConnectionState>>
  connecting: boolean
  onPairDesktop: () => void
  onOpenHost: (host: HostCatalogEntry) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const { isWin, hosts } = props

  if (hosts.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <MobileHomeTabEmpty
          icon={isWin ? Monitor : Laptop}
          title={
            isWin
              ? t('fourZone.noWindowsHosts', 'No Windows hosts')
              : t('fourZone.noMacHosts', 'No Mac hosts')
          }
          message={
            isWin
              ? t(
                  'fourZone.pairAWindowsPCToSeeItsProjects',
                  'Pair a Windows PC to see its projects and direct chats here.'
                )
              : t(
                  'fourZone.pairAMacToSeeItsProjectsAnd',
                  'Pair a Mac to see its projects and direct chats here.'
                )
          }
        />
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
          onPress={props.onPairDesktop}
        >
          <Plus size={16} color={colors.onAccent} />
          <Text style={styles.pairButtonText}>
            {isWin
              ? t('fourZone.pairWindowsHost', 'Pair Windows host')
              : t('fourZone.pairMacHost', 'Pair Mac host')}
          </Text>
        </Pressable>
      </View>
    )
  }

  if (props.connecting) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator size="small" color={colors.textSecondary} />
      </View>
    )
  }

  const firstHost = hosts[0]!
  const connected = props.hostStates[firstHost.id] === 'connected'
  return (
    <View style={styles.emptyWrap}>
      <MobileHomeTabEmpty
        icon={FolderGit2}
        title={
          isWin
            ? t('fourZone.noWindowsProjectsToShow', 'No Windows projects to show')
            : t('fourZone.noMacProjectsToShow', 'No Mac projects to show')
        }
        message={
          connected
            ? t(
                'fourZone.tapAtTheBottomRightToCreateA',
                'Tap + at the bottom right to create a workspace or add a repository on the desktop.'
              )
            : t(
                'fourZone.holdThePlatformTabOrTapBelowTo',
                'Hold the platform tab or tap below to open a host and sync projects.'
              )
        }
      />
      {!connected ? (
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
          onPress={() => props.onOpenHost(firstHost)}
        >
          <Text style={styles.pairButtonText}>{t('fourZone.openHost', 'Open host')}</Text>
        </Pressable>
      ) : null}
    </View>
  )
})
