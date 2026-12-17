import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { Globe } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

export function FoldableBrowserPane() {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.root}>
      <Globe size={26} color={colors.textMuted} />
      <Text style={styles.text}>
        {t(
          'fourZone.splitBrowserViewIsAvailableInTheMobile',
          'Split browser view is available in the mobile app only.'
        )}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.bgBase
  },
  text: { fontSize: 13, color: colors.textMuted }
}))
