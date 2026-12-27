import { StyleSheet, Text, View } from 'react-native'
import {
  formatDispatchSyncClock,
  type DispatchChatAlertItem,
  type DispatchChatLiveStatus
} from '../../../../src/shared/dispatch/dispatch-chat-read'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileDispatchStatusDotColor } from './MobileDispatchTaskList'

const STATUS_LABEL: Record<DispatchChatLiveStatus, string> = {
  working: '正在处理中',
  waiting: '等待你确认/回复',
  done: '已完成',
  error: '执行出错',
  idle: '空闲'
}

const footerStyles = themedStyleSheet((colors) => ({
  alertCard: {
    padding: 9,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3
  },
  alertWarn: { borderColor: colors.agentQuestion, backgroundColor: colors.bgPanel },
  alertErr: { borderColor: colors.statusRed, backgroundColor: colors.bgPanel },
  alertTitle: { fontSize: 11, fontWeight: '700', color: colors.textPrimary },
  alertText: { fontSize: 12, lineHeight: 17, color: colors.textPrimary },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  statusLeft: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { flex: 1, fontSize: 11, fontWeight: '600', color: colors.textPrimary },
  statusClock: { fontSize: 10, color: colors.textMuted }
}))

export function MobileRightChatFooter(props: {
  sessionId: string | null
  alerts: readonly DispatchChatAlertItem[]
  liveStatus: DispatchChatLiveStatus
  activityDetail: string | null
  lastSyncedAt: number | null
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(footerStyles)
  const dotColor =
    props.liveStatus === 'error'
      ? colors.statusRed
      : mobileDispatchStatusDotColor(
          props.liveStatus === 'idle' ? 'idle' : props.liveStatus,
          colors
        )
  return (
    <>
      {props.alerts.map((alert) => (
        <View
          key={alert.id}
          style={[styles.alertCard, alert.kind === 'error' ? styles.alertErr : styles.alertWarn]}
        >
          <Text style={styles.alertTitle}>
            {alert.kind === 'error'
              ? '执行出错'
              : alert.kind === 'approval'
                ? '等待授权确认'
                : '等待你回答问题'}
          </Text>
          <Text selectable style={styles.alertText}>
            {alert.text}
          </Text>
        </View>
      ))}
      {props.sessionId ? (
        <View style={styles.statusBar}>
          <View style={styles.statusLeft}>
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text
              style={[
                styles.statusText,
                props.liveStatus === 'working' && { color: colors.agentWorking },
                props.liveStatus === 'waiting' && { color: colors.agentQuestionText },
                props.liveStatus === 'done' && { color: colors.agentDone },
                props.liveStatus === 'error' && { color: colors.statusRed }
              ]}
              numberOfLines={2}
            >
              {props.activityDetail
                ? `${STATUS_LABEL[props.liveStatus]} · ${props.activityDetail}`
                : STATUS_LABEL[props.liveStatus]}
            </Text>
          </View>
          {props.lastSyncedAt ? (
            <Text style={styles.statusClock}>{formatDispatchSyncClock(props.lastSyncedAt)}</Text>
          ) : null}
        </View>
      ) : null}
    </>
  )
}
