import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import { HardDrive, Home } from 'lucide-react-native'
import { feedback, radii, spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

export function HostFolderDriveBar(props: {
  drives: readonly string[]
  activeDriveRoot: string | null
  atHome: boolean
  atDriveList: boolean
  openingKey: string | null
  busy: boolean
  onOpenHome: () => void
  onOpenDrive: (driveRoot: string) => void
  onOpenDriveList: () => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const renderChip = (item: {
    key: string
    label: string
    active: boolean
    icon: 'home' | 'drive'
    onPress: () => void
  }) => {
    const loading = props.openingKey === item.key
    const tint = item.active ? colors.onAccent : colors.textPrimary
    return (
      <Pressable
        key={item.key}
        onPress={item.onPress}
        disabled={props.busy}
        accessibilityRole="button"
        accessibilityState={{ selected: item.active }}
        style={({ pressed }) => [
          styles.chip,
          item.active && styles.chipActive,
          pressed && styles.pressed
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={tint} />
        ) : item.icon === 'home' ? (
          <Home size={13} color={tint} strokeWidth={2.1} />
        ) : (
          <HardDrive size={13} color={tint} strokeWidth={2.1} />
        )}
        <Text style={[styles.chipText, item.active && styles.chipTextActive]}>{item.label}</Text>
      </Pressable>
    )
  }

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        keyboardShouldPersistTaps="handled"
      >
        {renderChip({
          key: 'drive-bar:home',
          label: t('fourZone.homeDirectory', 'Home directory'),
          active: props.atHome,
          icon: 'home',
          onPress: props.onOpenHome
        })}
        {props.drives.length > 0
          ? props.drives.map((drive) =>
              renderChip({
                key: `drive-bar:${drive}`,
                label: drive.replace(/[\\/]+$/, ''),
                active: !props.atHome && props.activeDriveRoot === drive,
                icon: 'drive',
                onPress: () => props.onOpenDrive(drive)
              })
            )
          : renderChip({
              key: 'drive-bar:list',
              label: t('fourZone.allDrives', 'All drives'),
              active: props.atDriveList,
              icon: 'drive',
              onPress: props.onOpenDriveList
            })}
      </ScrollView>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  wrap: { paddingBottom: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup
  },
  chipActive: { backgroundColor: colors.accentBlue },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  chipTextActive: { color: colors.onAccent },
  pressed: { opacity: feedback.pressedOpacity }
}))
