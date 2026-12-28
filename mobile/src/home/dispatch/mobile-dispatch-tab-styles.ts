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
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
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
    maxWidth: 112,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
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
    justifyContent: 'center',
    gap: 3,
    height: 30,
    minWidth: 30,
    paddingHorizontal: 8,
    borderRadius: 7,
    backgroundColor: colors.textPrimary
  },
  newBtnText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  segmentWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    height: 30,
    padding: 2,
    borderRadius: 8,
    backgroundColor: colors.translucentFill,
    gap: 2
  },
  segmentBtn: {
    flex: 1,
    minWidth: 0,
    height: 26,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8
  },
  segmentBtnActive: { backgroundColor: colors.bgBase },
  segmentText: { fontSize: 12, fontWeight: '500', color: colors.textMuted, flexShrink: 1 },
  segmentTextActive: { fontWeight: '700', color: colors.textPrimary },
  compactIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    alignItems: 'center',
    justifyContent: 'center'
  },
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
  geminiWrap: { flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' },
  splitRightCol: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderSubtle
  }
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

export const mobileRightChatPaneStyles = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  accent: { height: 2, backgroundColor: '#26a69a', opacity: 0.7 },
  head: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    backgroundColor: colors.bgPanel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  tabs: { flex: 1 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 24,
    paddingHorizontal: 8,
    marginRight: 4,
    borderRadius: 6
  },
  pillActive: {
    backgroundColor: colors.bgBase,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  pillMain: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  renameInput: {
    minWidth: 72,
    maxWidth: 120,
    fontSize: 11,
    color: colors.textPrimary,
    paddingVertical: 0,
    paddingHorizontal: 2
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '500', color: colors.textPrimary, maxWidth: 110 },
  iconBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  body: { flex: 1 },
  bodyContent: { padding: 10, gap: 8 },
  emptyText: { marginTop: 32, textAlign: 'center', fontSize: 12, color: colors.textMuted },
  bubble: {
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    gap: 4
  },
  userBubble: { alignSelf: 'flex-end', maxWidth: '86%', backgroundColor: colors.translucentFill },
  agentBubble: { alignSelf: 'flex-start', maxWidth: '94%', backgroundColor: colors.bgPanel },
  msgText: { fontSize: 13, lineHeight: 19, color: colors.textPrimary },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginLeft: -4
  },
  sentBadge: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.agentDone,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.translucentFill
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  input: {
    flex: 1,
    height: 36,
    paddingHorizontal: 10,
    paddingVertical: 0,
    textAlignVertical: 'center',
    includeFontPadding: false,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    color: colors.textPrimary,
    fontSize: 13
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sendDisabled: { opacity: 0.4 }
}))
