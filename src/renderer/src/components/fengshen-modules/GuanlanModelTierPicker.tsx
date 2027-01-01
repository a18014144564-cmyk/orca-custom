import { useEffect, useRef, useState } from 'react'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../shared/native-chat/input/native-chat-session-options'
import { useNativeChatPickerFocusReturn } from '../native-chat/composer/focus/native-chat-picker-focus-return'
import type { NativeChatOptionPickerRequest } from '../native-chat/session/options/controls/native-chat-option-picker-request'
import { runSessionOptionSurfaceCall } from '../native-chat/session/options/controls/native-chat-session-option-surface-call'
import {
  GuanlanModelTierPicker,
  resolveGuanlanTierFromOption,
  choiceTier,
  noChoices,
  setActiveGuanlanModelTier
} from './GuanlanModelTierSelect'
import { isManagedWebClient } from './guanlan-analysis-steps'

export {
  GuanlanAutoResolvedTierBadge,
  GuanlanModelTierPicker,
  formatGuanlanAutoResolvedBadge,
  recordGuanlanAutoResolvedTier,
  resetGuanlanAutoResolvedTierForTest,
  resolveGuanlanTierFromOption,
  setActiveGuanlanModelTier
} from './GuanlanModelTierSelect'
export { isManagedWebClient } from './guanlan-analysis-steps'

type PendingPick = { id: string; value?: SessionOptionValue }

type ManagedSessionModelTierPickerProps = {
  model: SessionOptionDescriptor
  surface: SessionOptionsSurface
  pending: ReadonlyMap<string, PendingPick>
  isWorking: boolean
  pickerRequest?: NativeChatOptionPickerRequest | null
  defaultOpen?: boolean
  focusComposer?: () => void
  markPending: (id: string) => (pick: PendingPick | null) => void
}

export function renderManagedSessionOptionPicker(
  key: React.Key | null | undefined,
  props: Omit<ManagedSessionModelTierPickerProps, 'defaultOpen'>,
  defaultOpen?: boolean
): React.JSX.Element | null {
  return isManagedWebClient() ? (
    <ManagedSessionModelTierPicker key={key} {...props} defaultOpen={defaultOpen} />
  ) : null
}

export function ManagedSessionModelTierPicker({
  model,
  surface,
  pending,
  isWorking,
  pickerRequest,
  defaultOpen,
  focusComposer,
  markPending
}: ManagedSessionModelTierPickerProps): React.JSX.Element {
  const { kind } = model
  const choices = kind.type === 'select' ? kind.choices : noChoices
  const selectedValue = kind.type === 'select' ? kind.currentValue : undefined
  const currentValue =
    (pending.has(model.id) ? selectedValue : model.fallbackModel) ?? selectedValue
  const resolvedTier = resolveGuanlanTierFromOption(currentValue, choices)
  useEffect(() => {
    if (isManagedWebClient()) {
      setActiveGuanlanModelTier(resolvedTier)
    }
  }, [resolvedTier])

  const canOpen =
    kind.type === 'select' &&
    model.settable &&
    !pending.has(model.id) &&
    (!isWorking || model.transport === 'agent-session')
  const [open, setOpen] = useState(Boolean(defaultOpen) && canOpen)
  const [seenRequest, setSeenRequest] = useState<NativeChatOptionPickerRequest | null>(null)
  const request = pickerRequest ?? null
  if (request !== seenRequest) {
    setSeenRequest(request)
    if (request?.id === model.id && canOpen) {
      setOpen(true)
    }
  }
  const focusReturn = useNativeChatPickerFocusReturn(focusComposer)
  const wasOpen = useRef(false)
  const { demandModelCatalog } = surface
  useEffect(() => {
    if (open && !wasOpen.current) {
      demandModelCatalog?.()
    }
    wasOpen.current = open
  }, [open, demandModelCatalog])

  return (
    <GuanlanModelTierPicker
      value={resolvedTier}
      open={open}
      disabled={!canOpen}
      onOpenChange={setOpen}
      focusReturn={focusReturn}
      onSelect={(tier) => {
        if (!canOpen) {
          return
        }
        if (isManagedWebClient()) {
          setActiveGuanlanModelTier(tier)
        }
        const matching = choices.filter((choice) => choiceTier(choice)?.value === tier)
        const value =
          matching.find((choice) => choice.value === currentValue)?.value ??
          matching.find((choice) => choice.value === tier)?.value ??
          matching[0]?.value ??
          tier
        focusReturn.notePick()
        if (
          model.valueSource === 'unknown' ||
          model.valueSource === 'default' ||
          currentValue !== value
        ) {
          runSessionOptionSurfaceCall({ id: model.id, value }, markPending(model.id), () =>
            surface.setOption(model.id, value)
          )
        }
      }}
    />
  )
}
