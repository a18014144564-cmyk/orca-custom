import { StyleSheet } from 'react-native'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet } from '../../theme/themed-styles'

export const runningDeviceStyles = themedStyleSheet((c, scheme) => {
  const card = scheme === 'light' ? c.bgBase : c.bgPanel
  const line = { flexDirection: 'row', alignItems: 'center' } as const
  return {
    screen: { flex: 1, backgroundColor: c.groupedPage },
    flex: { flex: 1, minWidth: 0 },
    header: {
      ...line,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      gap: spacing.sm
    },
    title: { ...type.pageTitle, flex: 1, color: c.textPrimary },
    heading: { ...type.navTitle, flex: 1, color: c.textPrimary },
    text: { ...type.rowTitle, color: c.textPrimary, fontWeight: '500' },
    meta: { ...type.meta, color: c.textMuted },
    secondary: { ...type.footnote, color: c.textSecondary },
    accent: { color: c.agentQuestionText, fontWeight: '600' },
    metrics: {
      ...line,
      backgroundColor: card,
      borderRadius: radii.surface,
      marginBottom: spacing.xs,
      overflow: 'hidden'
    },
    metric: {
      flex: 1,
      minHeight: 56,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      paddingHorizontal: spacing.xs,
      paddingVertical: spacing.xs
    },
    metricTop: { ...line, justifyContent: 'center', gap: spacing.xs },
    metricLabel: { fontSize: 11, fontWeight: '500', color: c.textSecondary },
    metricCount: { ...type.navTitle, color: c.textPrimary },
    divider: { height: 18, width: StyleSheet.hairlineWidth, backgroundColor: c.separator },
    content: { paddingHorizontal: spacing.lg },
    row: { ...line, gap: spacing.sm },
    device: { ...line, paddingHorizontal: spacing.xs, gap: spacing.xsm, minHeight: 44 },
    deviceHead: { ...line, flex: 1, minWidth: 0, gap: spacing.xsm, minHeight: 44 },
    orderControls: { ...line, gap: 2 },
    orderBtn: {
      width: 28,
      height: 28,
      borderRadius: radii.pill,
      alignItems: 'center',
      justifyContent: 'center'
    },
    orderBtnDisabled: { opacity: 0.25 },
    deviceTitle: { ...type.button, color: c.textPrimary },
    groups: { gap: spacing.sm },
    group: { backgroundColor: card, borderRadius: radii.surface, overflow: 'hidden' },
    branchDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.borderSubtle,
      marginLeft: spacing.lg,
      marginRight: spacing.md
    },
    sourceTag: {
      fontSize: 11,
      fontWeight: '500',
      color: c.textMuted,
      backgroundColor: c.bgRaised,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: radii.pill,
      overflow: 'hidden'
    },
    groupHead: { ...line, paddingRight: spacing.sm, backgroundColor: card, gap: spacing.xs },
    fold: { alignItems: 'center', justifyContent: 'center', width: 40, minHeight: 48 },
    parent: {
      ...line,
      minHeight: 48,
      gap: spacing.sm,
      flex: 1,
      minWidth: 0,
      paddingRight: spacing.xs
    },
    quiet: {
      ...line,
      minHeight: 44,
      gap: spacing.xxs,
      paddingHorizontal: spacing.xs,
      maxWidth: '42%'
    },
    branches: { paddingBottom: spacing.sm, paddingRight: spacing.sm },
    branch: { ...line, paddingLeft: 48, minHeight: 44, backgroundColor: card },
    stem: {
      position: 'absolute',
      left: spacing.lgx,
      top: 0,
      bottom: 0,
      width: 1,
      backgroundColor: c.separator
    },
    elbow: {
      position: 'absolute',
      left: spacing.lgx,
      top: 0,
      height: '50%',
      width: 22,
      borderBottomLeftRadius: 8,
      borderLeftWidth: 1,
      borderBottomWidth: 1,
      borderColor: c.separator
    },
    leaf: {
      ...line,
      gap: spacing.sm,
      flex: 1,
      minWidth: 0,
      minHeight: 40,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm,
      borderRadius: radii.tile
    },
    wait: { backgroundColor: c.agentQuestionTint },
    prompts: { marginLeft: spacing.lgx, marginTop: spacing.sm, gap: spacing.sm },
    prompt: {
      backgroundColor: c.agentQuestionTint,
      padding: spacing.md,
      borderRadius: radii.surface,
      gap: spacing.sm
    },
    choice: {
      padding: spacing.md,
      borderRadius: radii.control,
      backgroundColor: card,
      borderWidth: 1,
      borderColor: c.borderSubtle
    },
    picked: { borderColor: c.agentQuestionText },
    replyButton: {
      backgroundColor: c.agentQuestionText,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radii.surface
    },
    replyText: { ...type.button, color: c.bgBase },
    answer: {
      ...type.body,
      color: c.textPrimary,
      minHeight: 66,
      maxHeight: 160,
      textAlignVertical: 'top'
    },

    selected: { backgroundColor: c.skillTokenSurface },
    listRow: {
      ...line,
      gap: spacing.md,
      padding: spacing.lg,
      backgroundColor: card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSubtle
    },
    listInfo: { gap: spacing.xs, flex: 1, minWidth: 0 },
    empty: {
      ...type.body,
      color: c.textSecondary,
      paddingVertical: spacing.xl,
      textAlign: 'center'
    },
    search: {
      ...line,
      backgroundColor: card,
      borderRadius: radii.control,
      paddingHorizontal: spacing.md,
      gap: spacing.sm,
      minHeight: 42,
      marginBottom: spacing.md
    },
    day: {
      ...type.sectionHeader,
      color: c.textSecondary,
      paddingHorizontal: spacing.xs,
      marginTop: spacing.sm,
      marginBottom: spacing.sm
    },
    historyTitle: { ...type.navTitle, color: c.textPrimary, flex: 1 },
    historyQuestion: { ...type.rowTitle, color: c.textSecondary, lineHeight: 21 }
  }
})
