import {
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FolderTree,
  SlidersHorizontal,
  SquarePen
} from 'lucide-react-native'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileHomeProjectsStyles } from './mobile-home-projects-styles'

const stylesSheet = themedStyleSheet(() => ({
  button: {
    width: 32,
    height: 32,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  pressed: { opacity: 0.65 }
}))

export function MobileProjectNewTaskButton(props: {
  projectLabel: string
  creating?: boolean
  onPress: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('fourZone.newTaskInValue', 'New task in {{name}}', {
        name: props.projectLabel
      })}
      disabled={props.creating}
      onPress={props.onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      {props.creating ? (
        <ActivityIndicator size="small" color={colors.textMuted} />
      ) : (
        <SquarePen size={16} color={colors.textMuted} />
      )}
    </Pressable>
  )
}

export function MobileProjectsSectionToolbar(props: {
  viewMode: 'tree' | 'recent'
  canToggleAll: boolean
  anyExpanded: boolean
  onlyActive: boolean
  onToggleAllExpanded: () => void
  onToggleViewMode: () => void
  onToggleOnlyActive: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  return (
    <View style={[styles.sectionHeaderRow, styles.sectionHeaderFirst]}>
      <Text style={styles.sectionHeaderTitle}>
        {props.viewMode === 'tree'
          ? t('fourZone.projectDirectory', 'Project directory')
          : t('fourZone.recentTasks', 'Recent tasks')}
      </Text>
      <View style={styles.headerActions}>
        {props.viewMode === 'tree' && props.canToggleAll ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              props.anyExpanded
                ? t('fourZone.collapseAllFolders', 'Collapse all folders')
                : t('fourZone.expandAllFolders', 'Expand all folders')
            }
            onPress={props.onToggleAllExpanded}
            style={styles.filterButton}
          >
            {props.anyExpanded ? (
              <ChevronsDownUp size={14} color={colors.textMuted} />
            ) : (
              <ChevronsUpDown size={14} color={colors.textMuted} />
            )}
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            props.viewMode === 'tree'
              ? t('fourZone.switchToRecentTasks', 'Switch to recent tasks')
              : t('fourZone.switchToProjectDirectory', 'Switch to project directory')
          }
          onPress={props.onToggleViewMode}
          style={styles.filterButton}
        >
          {props.viewMode === 'tree' ? (
            <Clock size={14} color={colors.textMuted} />
          ) : (
            <FolderTree size={14} color={colors.textMuted} />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            props.onlyActive
              ? t('fourZone.showAllAlt', 'Show all')
              : t('fourZone.activeOnly', 'Active only')
          }
          accessibilityState={{ selected: props.onlyActive }}
          onPress={props.onToggleOnlyActive}
          style={[styles.filterButton, props.onlyActive && styles.filterButtonActive]}
        >
          <SlidersHorizontal
            size={14}
            color={props.onlyActive ? colors.textPrimary : colors.textMuted}
          />
        </Pressable>
      </View>
    </View>
  )
}
