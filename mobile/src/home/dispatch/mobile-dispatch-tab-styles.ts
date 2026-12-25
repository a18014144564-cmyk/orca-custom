import { StyleSheet } from 'react-native'
import { themedStyleSheet } from '../../theme/themed-styles'

export const mobileDispatchTabStyles = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  header: {
    backgroundColor: colors.bgPanel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  taskPill: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 7,
    backgroundColor: colors.translucentFill
  },
  sourcePill: {
    maxWidth: 132,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  sourceText: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.textMuted,
    flexShrink: 1
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  taskPillTitle: { flex: 1, fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  taskPillCount: { fontSize: 11, fontWeight: '500', color: colors.textMuted },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 7,
    backgroundColor: colors.textPrimary
  },
  newBtnText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  targetPill: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  targetPillText: { flex: 1, fontSize: 11, fontWeight: '500', color: colors.textPrimary },
  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 7
  },
  ghostBtnDisabled: { opacity: 0.4 },
  ghostBtnText: { fontSize: 11, fontWeight: '500', color: colors.textMuted },
  noticeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  noticeText: { flex: 1, fontSize: 11, color: colors.textPrimary },
  geminiWrap: { flex: 1, minHeight: 0 }
}))

export const mobileDispatchPanelExtraStyles = themedStyleSheet((colors) => ({
  formCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    overflow: 'hidden'
  },
  formRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 13
  },
  rowKey: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  rowRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4
  },
  rowVal: { fontSize: 13, color: colors.textMuted, maxWidth: '88%' },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: 12
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.translucentFill
  },
  switchBtnText: { fontSize: 11, fontWeight: '600', color: colors.textPrimary },
  tabRow: { flexDirection: 'row', gap: 6 }
}))
