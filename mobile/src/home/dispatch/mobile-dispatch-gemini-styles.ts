import { StyleSheet } from 'react-native'
import { themedStyleSheet } from '../../theme/themed-styles'

export const mobileDispatchGeminiStyles = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.bgBase },
  hidden: { display: 'none' },
  offOriginBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  offOriginText: { flex: 1, fontSize: 12, color: colors.textMuted },
  offOriginBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  offOriginBtnText: { fontSize: 12, fontWeight: '500', color: colors.textPrimary },
  webview: { flex: 1, backgroundColor: colors.bgBase }
}))
