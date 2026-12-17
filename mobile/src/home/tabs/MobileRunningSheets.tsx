import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import {
  IDLE_HIDE_PRESETS,
  setMobileRunningIdleHideMs,
  toggleMobileRunningWindowPinned,
  type MobileExpiredRunningWindowItem,
  type MobileRunningWindowItem
} from './mobile-running-windows'
import { MobileRunningExpiredModal } from './MobileRunningExpiredModal'

export function MobileRunningSheets(props: {
  expiredModalOpen: boolean
  timeoutSheetOpen: boolean
  onCloseExpired: () => void
  onCloseTimeout: () => void
  expiredItems: readonly MobileExpiredRunningWindowItem[]
  idleHideMs: number | null
  timeoutLabel: string
  now: number

  menuTarget: {
    primary: MobileRunningWindowItem
    dismissItems: readonly MobileRunningWindowItem[]
  } | null

  onOpenExpiredItem: (item: MobileRunningWindowItem) => void

  onDismiss: (items: readonly MobileRunningWindowItem[]) => void
  onCloseMenu: () => void
}) {
  const t = useMobileTranslation()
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
        title={t('runningPanel.autoHide', 'Hide when idle')}
        message={t(
          'runningPanel.hideInfo',
          'Only idle windows are hidden. Chats and projects are kept. Pinned windows stay visible.'
        )}
        actions={IDLE_HIDE_PRESETS.map((preset) => ({
          label: `${props.idleHideMs === preset.ms ? '✓ ' : ''}${preset.label(t)}`,
          onPress: () => setMobileRunningIdleHideMs(preset.ms)
        }))}
        onClose={props.onCloseTimeout}
      />

      <ActionSheetModal
        visible={props.menuTarget != null}
        title={props.menuTarget?.primary.title}
        message={t('runningPanel.pinInfo', 'Pinned windows stay visible even when idle.')}
        actions={
          props.menuTarget
            ? [
                {
                  label: props.menuTarget.primary.pinned
                    ? t('runningPanel.unpin', 'Unpin')
                    : t('runningPanel.pin', 'Pin window'),
                  onPress: () => toggleMobileRunningWindowPinned(props.menuTarget!.primary.key)
                },
                ...(props.menuTarget.dismissItems.length > 0
                  ? [
                      {
                        label:
                          props.menuTarget.dismissItems.length > 1
                            ? t('runningPanel.clearGroup', 'Clear group') +
                              ' (' +
                              props.menuTarget.dismissItems.length +
                              ')'
                            : t('runningPanel.hideOne', 'Hide from Running'),
                        onPress: () => props.onDismiss(props.menuTarget!.dismissItems)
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
