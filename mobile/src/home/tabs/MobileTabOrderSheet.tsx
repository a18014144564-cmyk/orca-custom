import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { FOUR_ZONE_HOME_TABS, type FourZoneHomeTabId } from './home-tabs'
import { moveMobileTabByOffset, moveMobileTabToFirst } from './mobile-tab-order'

export function MobileTabOrderSheet(props: {
  target: FourZoneHomeTabId | null
  order: readonly FourZoneHomeTabId[]
  onReorder: (next: readonly FourZoneHomeTabId[]) => void
  onReset: () => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const labels: Record<FourZoneHomeTabId, string> = {
    bots: t('fourZone.bot', 'Bot'),
    dispatch: t('fourZone.dispatch', 'Dispatch'),
    projects: t('fourZone.projects', 'Projects'),
    usage: t('home.tabs.usage', 'Usage')
  }

  const { target, order, onReorder, onReset, onClose } = props
  const actions: { label: string; onPress: () => void }[] = []
  if (target) {
    const idx = order.indexOf(target)
    const isDefaultOrder = FOUR_ZONE_HOME_TABS.every((id, i) => order[i] === id)
    if (idx > 0) {
      actions.push({
        label: t('fourZone.moveToFirst', 'Move to first'),
        onPress: () => onReorder(moveMobileTabToFirst(order, target))
      })
      actions.push({
        label: t('fourZone.moveLeft', 'Move left'),
        onPress: () => onReorder(moveMobileTabByOffset(order, target, -1))
      })
    }
    if (idx !== -1 && idx < order.length - 1) {
      actions.push({
        label: t('fourZone.moveRight', 'Move right'),
        onPress: () => onReorder(moveMobileTabByOffset(order, target, 1))
      })
    }
    if (!isDefaultOrder) {
      actions.push({
        label: t('fourZone.restoreDefaultOrder', 'Restore default order'),
        onPress: onReset
      })
    }
  }

  return (
    <ActionSheetModal
      visible={target != null}
      title={
        target
          ? t('fourZone.reorderValue', 'Reorder {{value0}}', {
              value0: labels[target]
            })
          : undefined
      }
      message={t('fourZone.theFirstTabOpensAtStartup', 'The first tab opens at startup.')}
      actions={actions}
      onClose={onClose}
    />
  )
}
