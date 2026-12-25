import { StyleSheet } from 'react-native'
import { themedStyleSheet } from '../../theme/themed-styles'

export const mobileDispatchTabStyles = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  dualRow: { flex: 1, flexDirection: 'row' },
  dualLeft: { flex: 1, minWidth: 0 },
  dualRight: {
    width: 320,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.bgPanel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  taskPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.translucentFill
  },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#ef4444' },
  taskPillTitle: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  taskPillCount: { fontSize: 11, fontWeight: '600', color: colors.textMuted },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.textPrimary
  },
  newBtnText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  segBar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.bgPanel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  segItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.translucentFill
  },
  segActive: { backgroundColor: colors.textPrimary },
  segLabel: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  segLabelActive: { color: colors.bgBase }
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
