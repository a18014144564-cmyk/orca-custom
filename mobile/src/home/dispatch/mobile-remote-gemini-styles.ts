import { StyleSheet } from 'react-native'
import { themedStyleSheet } from '../../theme/themed-styles'

export const mobileRemoteGeminiStyles = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.bgBase },
  hidden: { display: 'none' },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  hostText: { flex: 1, fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  nbBadge: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textPrimary,
    backgroundColor: colors.translucentFill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    maxWidth: 96
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 12, gap: 10 },
  centerNote: {
    marginTop: 48,
    textAlign: 'center',
    fontSize: 13,
    color: colors.textMuted,
    paddingHorizontal: 20
  },
  warnCard: {
    marginTop: 28,
    padding: 16,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    gap: 10,
    alignItems: 'center'
  },
  warnText: { fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 19 },
  retryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.translucentFill
  },
  retryText: { fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  bubble: {
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    gap: 8
  },
  userBubble: { alignSelf: 'flex-end', maxWidth: '84%', backgroundColor: colors.translucentFill },
  modelBubble: { alignSelf: 'flex-start', maxWidth: '94%', backgroundColor: colors.bgPanel },
  msgText: { fontSize: 14, lineHeight: 20, color: colors.textPrimary },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 2 },
  msgIconRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: -4, paddingTop: 2 },
  sentBadge: {
    marginLeft: 'auto',
    fontSize: 10,
    fontWeight: '600',
    color: colors.agentDone,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.translucentFill
  },
  msgIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.textPrimary
  },
  primaryPillText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  outlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  outlinePillText: { fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  thinkingText: { fontSize: 12, color: colors.textMuted, paddingHorizontal: 4 },
  errorText: { fontSize: 12, color: colors.statusRed, paddingHorizontal: 4 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 110,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    color: colors.textPrimary,
    fontSize: 14
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.textPrimary
  },
  sendDisabled: { opacity: 0.45 }
}))
