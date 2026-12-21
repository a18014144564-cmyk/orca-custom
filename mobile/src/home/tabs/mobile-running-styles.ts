import { StyleSheet } from 'react-native'
import { radii, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet } from '../../theme/themed-styles'

export const mobileRunningStyles = themedStyleSheet((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bgBase },
  content: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, gap: spacing.sm },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    gap: 6
  },
  actionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    flexShrink: 1
  },
  expiredPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  expiredPillActive: {
    borderColor: 'rgba(59, 130, 246, 0.35)',
    backgroundColor: 'rgba(59, 130, 246, 0.08)'
  },
  expiredPillText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  expiredPillTextActive: { color: colors.textPrimary },
  expiredCountBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(59, 130, 246, 0.18)'
  },
  expiredCountText: { fontSize: 11, fontWeight: '700', color: '#60a5fa' },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    flexShrink: 0
  },
  clearBtnPressed: { opacity: 0.7 },
  clearBtnText: { fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  timeoutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    flexShrink: 1,
    minWidth: 0,
    overflow: 'hidden'
  },
  timeoutPillText: { fontSize: 12, fontWeight: '600', color: colors.textSecondary, flexShrink: 1 },
  card: {
    backgroundColor: colors.bgPanel,
    borderRadius: radii.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: 6
  },
  cardSelected: {
    borderColor: '#3b82f6',
    borderWidth: 1.5,
    backgroundColor: 'rgba(59, 130, 246, 0.14)'
  },
  cardPinned: {
    borderColor: 'rgba(59, 130, 246, 0.38)'
  },
  cardPressed: { opacity: 0.78 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pinBtn: {
    width: 24,
    height: 24,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center'
  },
  pinBtnActive: { backgroundColor: 'rgba(59, 130, 246, 0.14)' },
  pinBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(59, 130, 246, 0.14)'
  },
  pinBadgeText: { fontSize: 10.5, fontWeight: '600', color: '#3b82f6' },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs
  },
  metaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    overflow: 'hidden'
  },
  deviceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    flexShrink: 1,
    minWidth: 0
  },
  deviceBadgeWin: { backgroundColor: 'rgba(59, 130, 246, 0.16)' },
  deviceBadgeMac: { backgroundColor: 'rgba(168, 85, 247, 0.16)' },
  deviceBadgeOther: { backgroundColor: 'rgba(16, 185, 129, 0.16)' },
  deviceBadgeTextWin: { fontSize: 11, fontWeight: '600', color: '#60a5fa' },
  deviceBadgeTextMac: { fontSize: 11, fontWeight: '600', color: '#c084fc' },
  deviceBadgeTextOther: { fontSize: 11, fontWeight: '600', color: '#34d399' },
  kindBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.bgBase
  },
  kindBadgeText: { fontSize: 10.5, fontWeight: '500', color: colors.textMuted },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill
  },
  statusChipWorking: { backgroundColor: 'rgba(245, 158, 11, 0.16)' },
  statusChipAttention: { backgroundColor: 'rgba(239, 68, 68, 0.16)' },
  statusChipSuccess: { backgroundColor: 'rgba(16, 185, 129, 0.16)' },
  statusChipIdle: { backgroundColor: colors.bgBase },
  statusDot: { width: 6, height: 6, borderRadius: radii.pill },
  statusTextWorking: { fontSize: 11, fontWeight: '600', color: colors.statusAmber },
  statusTextAttention: { fontSize: 11, fontWeight: '600', color: colors.statusRed },
  statusTextSuccess: { fontSize: 11, fontWeight: '600', color: colors.statusGreen },
  statusTextIdle: { fontSize: 11, fontWeight: '500', color: colors.textMuted },
  cardTitle: { fontSize: 14.5, fontWeight: '600', color: colors.textPrimary },
  cardSubtitle: { fontSize: 12.5, color: colors.textSecondary },
  deviceSection: { gap: spacing.xs + 2, marginBottom: spacing.xs },
  deviceSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    paddingVertical: 4
  },
  deviceSectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  deviceSectionTitle: { fontSize: 12.5, fontWeight: '600', color: colors.textSecondary },
  deviceSectionTitleActive: { color: colors.statusAmber },
  deviceSectionTitlePinned: { color: '#3b82f6' },
  deviceSectionCount: { fontSize: 11.5, color: colors.textMuted },
  treeWrap: { gap: 4 },
  branchFooterRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  branchCountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.bgBase
  },
  branchCountPillActive: { backgroundColor: 'rgba(245, 158, 11, 0.16)' },
  branchCountText: { fontSize: 10.5, fontWeight: '600', color: colors.textMuted },
  branchCountTextActive: { fontSize: 10.5, fontWeight: '600', color: colors.statusAmber },
  childrenList: { position: 'relative', marginLeft: 14, paddingLeft: 14, gap: 5 },
  trunkLine: {
    position: 'absolute',
    left: 0,
    top: -4,
    bottom: 18,
    width: 1.5,
    borderRadius: 1,
    backgroundColor: colors.borderSubtle
  },
  branchRowWrap: { position: 'relative', justifyContent: 'center' },
  branchElbow: {
    position: 'absolute',
    left: -14,
    top: '50%',
    width: 12,
    height: 1.5,
    backgroundColor: colors.borderSubtle
  },
  branchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 3,
    borderRadius: radii.surface - 2,
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  branchRowSelected: {
    borderColor: '#3b82f6',
    borderWidth: 1.5,
    backgroundColor: 'rgba(59, 130, 246, 0.12)'
  },
  branchMain: { flex: 1, minWidth: 0, gap: 1 },
  branchTitle: { fontSize: 13, fontWeight: '500', color: colors.textPrimary },
  branchMeta: { fontSize: 11, color: colors.textMuted },
  emptyWrap: { flex: 1, paddingHorizontal: spacing.lg, justifyContent: 'center' }
}))
