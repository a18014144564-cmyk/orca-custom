import { StyleSheet } from 'react-native'
import { themedStyleSheet } from '../../theme/themed-styles'

export const mobileDispatchPanelStyles = themedStyleSheet((colors) => ({
  root: { flex: 1 },
  content: { padding: 14, gap: 12 },
  notice: {
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#10b981',
    backgroundColor: 'rgba(16,185,129,0.1)'
  },
  noticeWarn: { borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.12)' },
  noticeText: { fontSize: 12, color: colors.textPrimary, lineHeight: 17 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  label: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  muted: { fontSize: 12, color: colors.textMuted },
  card: {
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    gap: 8
  },
  boundTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  input: {
    height: 38,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    color: colors.textPrimary,
    fontSize: 13
  },
  textarea: {
    minHeight: 110,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    color: colors.textPrimary,
    fontSize: 13,
    textAlignVertical: 'top'
  },
  row: { flexDirection: 'row', gap: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  segBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  segOn: { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary },
  segText: { fontSize: 12, fontWeight: '500', color: colors.textPrimary },
  segTextOn: { color: colors.bgBase },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.textPrimary
  },
  primaryBtnText: { fontSize: 13, fontWeight: '600', color: colors.bgBase },
  outlineBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  outlineBtnText: { fontSize: 13, fontWeight: '600', color: colors.textPrimary }
}))
