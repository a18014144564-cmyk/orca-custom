import type { GeminiHubViewMode } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import type { DispatchTask } from '../../../../src/shared/dispatch/dispatch-model'
import type { useBottomDrawerFollowUp } from '../../components/bottom-drawer/use-bottom-drawer-follow-up'
import { PickerModal, type PickerOption } from '../../components/sheets/PickerModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'
import type { MobileWizardMode } from './MobileDispatchWizardSheet'
import {
  handleMobileDispatchSourceSelect,
  handleMobileDispatchTargetSelect
} from './mobile-dispatch-source-action'

export function MobileDispatchPickers(props: {
  activeTask: DispatchTask | null
  sourcePickerOpen: boolean
  targetPickerOpen: boolean
  sourceOptions: PickerOption[]
  targetOptions: PickerOption[]
  selectedSource: string
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>
  sourcePickerFollowUp: ReturnType<typeof useBottomDrawerFollowUp>
  targetPickerFollowUp: ReturnType<typeof useBottomDrawerFollowUp>
  setManualHubSelection: (mode: GeminiHubViewMode, hostId?: string) => void
  openWizard: (mode: MobileWizardMode) => void
  openComposer: () => void
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
}) {
  const t = useMobileTranslation()
  return (
    <>
      <PickerModal
        visible={props.sourcePickerOpen}
        title={t('dispatch.stepGemini', 'Gemini')}
        options={props.sourceOptions}
        selected={props.selectedSource}
        onSelect={(val) =>
          props.sourcePickerFollowUp.closeThen(() =>
            handleMobileDispatchSourceSelect({
              val,
              activeTask: props.activeTask,
              geminiRef: props.geminiRef,
              setManualHubSelection: props.setManualHubSelection,
              setNotice: props.setNotice
            })
          )
        }
        {...props.sourcePickerFollowUp.drawerProps}
      />
      <PickerModal
        visible={props.targetPickerOpen}
        title={t('dispatch.boundWindow', 'Bound window')}
        options={props.targetOptions}
        selected={props.activeTask ? `win:${props.activeTask.activeWindowIndex}` : ''}
        onSelect={(val) =>
          handleMobileDispatchTargetSelect({
            val,
            activeTask: props.activeTask,
            closeThen: props.targetPickerFollowUp.closeThen,
            openWizard: props.openWizard,
            openComposer: props.openComposer
          })
        }
        {...props.targetPickerFollowUp.drawerProps}
      />
    </>
  )
}
