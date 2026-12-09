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
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const { isWin, hosts } = props

  if (hosts.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <MobileHomeTabEmpty
          icon={isWin ? Monitor : Laptop}
          title={isWin ? '暂无 Windows 主机' : '暂无 Mac 主机'}
          message={
            isWin
              ? '配对 Windows 电脑后，这里将直接展示它的项目与单聊列表。'
              : '配对 Mac 电脑后，这里将直接展示它的项目与单聊列表。'
          }
        />
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
          onPress={props.onPairDesktop}
        >
          <Plus size={16} color={colors.onAccent} />
          <Text style={styles.pairButtonText}>{isWin ? '配对 Windows 主机' : '配对 Mac 主机'}</Text>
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
        title={isWin ? '暂无可显示的 Win 项目' : '暂无可显示的 Mac 项目'}
        message={
          connected
            ? '点击右下角 + 新建工作区，或在桌面端添加项目仓库。'
            : '长按上方平台标签或点下方按钮打开主机以同步项目列表。'
        }
      />
      {!connected ? (
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
          onPress={() => props.onOpenHost(firstHost)}
        >
          <Text style={styles.pairButtonText}>打开主机</Text>
        </Pressable>
      ) : null}
    </View>
  )
})
