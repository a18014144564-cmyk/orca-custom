import { LIST_LEADING_SLOT, LIST_ROW_PADDING } from '../components/list/ListGroup'
import { feedback, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet } from '../theme/themed-styles'

// The session's former tab strip: the room you're in raised, the count and + as square cells.
export const botGroupRoomBarStyles = themedStyleSheet((colors) => ({
  bar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle
  },
  tabCell: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.bgRaised,
    borderBottomWidth: 2,
    borderBottomColor: colors.textSecondary,
    borderRightWidth: 1,
    borderRightColor: colors.borderSubtle,
    overflow: 'hidden'
  },
  tabPress: {
    flex: 1,
    justifyContent: 'center',
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm
  },
  tabContent: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  sideCell: {
    width: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 1,
    borderRightColor: colors.borderSubtle
  },
  lastCell: { borderRightWidth: 0 },
  cellPressed: { backgroundColor: colors.translucentFill },
  cellDisabled: { opacity: feedback.disabledOpacity },
  countBox: {
    minWidth: 19,
    height: 19,
    paddingHorizontal: 3,
    borderRadius: 6,
    borderWidth: 1.8,
    borderColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  countText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums']
  },
  titledGroup: { marginTop: spacing.lg },
  laterGroup: { marginTop: spacing.md },
  threadRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'stretch'
  },
  threadSelect: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingLeft: LIST_ROW_PADDING,
    paddingRight: spacing.xs,
    paddingVertical: spacing.sm
  },
  rowLeading: {
    minWidth: LIST_LEADING_SLOT,
    alignItems: 'center',
    justifyContent: 'center'
  },
  rowTitle: {
    ...type.rowTitle,
    flex: 1,
    minWidth: 0,
    fontWeight: '400',
    color: colors.textPrimary
  },
  closeButton: {
    width: 44,
    minHeight: 48,
    marginRight: spacing.xs,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  deleteBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  deleteBtnPressed: { backgroundColor: colors.bgRaised }
}))
