import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import {
  dismissMobileRunningWindows,
  IDLE_HIDE_PRESETS,
  setMobileRunningIdleHideMs,
  toggleMobileRunningWindowPinned,
  type MobileExpiredRunningWindowItem,
  type MobileRunningWindowItem
} from './mobile-running-windows'
import { MobileRunningExpiredModal } from './MobileRunningExpiredModal'

export function MobileRunningSheets(props: {
  expiredModalOpen: boolean
  expiredItems: readonly MobileExpiredRunningWindowItem[]
  idleHideMs: number | null
  timeoutLabel: string
  now: number
  timeoutSheetOpen: boolean
  menuTarget: {
    primary: MobileRunningWindowItem
    dismissItems: readonly MobileRunningWindowItem[]
  } | null
  onCloseExpired: () => void
  onOpenExpiredItem: (item: MobileRunningWindowItem) => void
  onCloseTimeout: () => void
  onCloseMenu: () => void
}) {
  return (
    <>
      <MobileRunningExpiredModal
        visible={props.expiredModalOpen}
        expiredItems={props.expiredItems}
        idleHideMs={props.idleHideMs}
        timeoutLabel={props.timeoutLabel}
        now={props.now}
        onClose={props.onCloseExpired}
        onOpenItem={props.onOpenExpiredItem}
      />

      <ActionSheetModal
        visible={props.timeoutSheetOpen}
        title="不聊天多久后自动消失"
        message="仅从「运行中」快捷列表隐藏，不会删除原项目或聊天记录；运行中或已置顶的窗口不受影响。"
        actions={IDLE_HIDE_PRESETS.map((preset) => ({
          label: `${props.idleHideMs === preset.ms ? '✓ ' : ''}${preset.label}`,
          onPress: () => setMobileRunningIdleHideMs(preset.ms)
        }))}
        onClose={props.onCloseTimeout}
      />

      <ActionSheetModal
        visible={props.menuTarget != null}
        title={props.menuTarget?.primary.title}
        message="置顶后将固定在「正在运行」下方且不随空闲自动消失。"
        actions={
          props.menuTarget
            ? [
                {
                  label: props.menuTarget.primary.pinned ? '取消置顶' : '置顶窗口',
                  onPress: () => toggleMobileRunningWindowPinned(props.menuTarget!.primary.key)
                },
                ...(props.menuTarget.dismissItems.length > 0
                  ? [
                      {
                        label: '从运行中列表移出',
                        onPress: () => dismissMobileRunningWindows(props.menuTarget!.dismissItems)
                      }
                    ]
                  : [])
              ]
            : []
        }
        onClose={props.onCloseMenu}
      />
    </>
  )
}
