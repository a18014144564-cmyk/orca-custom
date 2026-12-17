import type { Translate } from '../../../../i18n/mobile-i18n'
import type { AgentSessionModelCatalogResult } from '../../../../../../src/shared/agent-session/agent-session-wire'
import { isTuiAgent } from '../../../../../../src/shared/agent-launch/catalog/tui-agent-config'
import { keptSetupCatalog } from '../../../../../../src/shared/agent-launch/picker/agent-launch-kept-setup-catalog'
import {
  agentPickerEntryOptions,
  agentPickerModels
} from '../../../../../../src/shared/agent-launch/picker/agent-launch-picker-catalog'
import { listedModelDescribing } from '../../../../../../src/shared/agent-session/options/model-catalog/structured-agent-session-listed-model'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../../../../../src/shared/native-chat/input/native-chat-session-options'

export type TargetAgentHostCatalog = {
  catalog: AgentSessionModelCatalogResult
  seed: Record<string, string> | undefined
}

/** Builds SessionOptionDescriptor rows (model, effort, fastMode, serviceTier) for a picked target agent. */
export function buildTargetAgentOptionDescriptors(args: {
  t?: Translate
  agent: string
  host: TargetAgentHostCatalog | null
  pickedOptions?: Readonly<Record<string, string>>
  loading: boolean
}): {
  descriptors: SessionOptionDescriptor[]
  effectiveModelId: string | undefined
  effectiveModelLabel: string | undefined
  validOptionIds: Set<string>
  validChoiceValuesByOption: Map<string, Set<string>>
} {
  const { agent, host, pickedOptions, loading } = args
  const validOptionIds = new Set<string>(['model'])
  const validChoiceValuesByOption = new Map<string, Set<string>>()
  if (!isTuiAgent(agent)) {
    return {
      descriptors: [],
      effectiveModelId: undefined,
      effectiveModelLabel: undefined,
      validOptionIds,
      validChoiceValuesByOption
    }
  }
  const catalog: AgentSessionModelCatalogResult = host?.catalog ?? { origin: 'unknown' }
  const seed = host?.seed
  const entry = {
    agent,
    catalog: keptSetupCatalog(agent, catalog),
    defaultSurface: 'chat' as const,
    coherentCatalog: true,
    catalogRead: loading ? ('pending' as const) : ('settled' as const),
    terminal: {}
  }
  const models = agentPickerModels(entry, 'chat')
  const pickedModel = pickedOptions?.model
  const effectiveModelId =
    pickedModel ?? seed?.model ?? models.find((candidate) => candidate.isDefault)?.id
  const listedModel = effectiveModelId
    ? listedModelDescribing(models, undefined, effectiveModelId)
    : undefined
  const effectiveModelLabel = listedModel?.label ?? effectiveModelId

  const modelChoices = models.map((choice) => ({
    value: choice.id,
    label: choice.label,
    ...(choice.description ? { description: choice.description } : {}),
    ...(choice.isLegacy ? { legacy: true as const } : {}),
    ...(choice.hidden ? { hidden: true as const } : {})
  }))
  validChoiceValuesByOption.set('model', new Set(modelChoices.map((choice) => choice.value)))

  const descriptors: SessionOptionDescriptor[] = []
  if (modelChoices.length > 0 || loading) {
    const t: Translate = args.t ?? ((_key, fallback) => fallback)
    descriptors.push({
      id: 'model',
      label: t('fourZone.model', 'Model'),
      category: 'model',
      kind: {
        type: 'select',
        ...(effectiveModelId ? { currentValue: effectiveModelId } : {}),
        choices: modelChoices
      },
      valueSource: pickedModel ? 'applied' : effectiveModelId ? 'default' : 'unknown',
      transport: 'agent-session',
      settable: modelChoices.length > 0,
      ...(loading && modelChoices.length === 0 ? { disabledReason: 'models-loading' as const } : {})
    })
  }

  const extraOptions = agentPickerEntryOptions(entry, effectiveModelId, 'chat')
  for (const option of extraOptions) {
    validOptionIds.add(option.id)
    const rawPicked = pickedOptions?.[option.id]
    // Ignore workspace seed for secondary options once the user explicitly picked a different model.
    const rawSeed = pickedModel ? undefined : seed?.[option.id]
    if (option.kind.type === 'boolean') {
      const currentValue =
        rawPicked !== undefined
          ? rawPicked === 'true'
          : rawSeed !== undefined
            ? rawSeed === 'true'
            : option.kind.defaultValue
      descriptors.push({
        id: option.id,
        label: option.label,
        ...(option.description ? { description: option.description } : {}),
        ...(option.category ? { category: option.category } : {}),
        kind: { type: 'boolean', currentValue },
        valueSource: rawPicked !== undefined ? 'applied' : 'default',
        transport: 'agent-session',
        settable: true
      })
      continue
    }
    const choiceValues = new Set(option.kind.choices.map((choice) => choice.value))
    validChoiceValuesByOption.set(option.id, choiceValues)
    const preferred = rawPicked ?? rawSeed
    const matched = preferred && choiceValues.has(preferred) ? preferred : undefined
    const fallback =
      option.kind.defaultValue && choiceValues.has(option.kind.defaultValue)
        ? option.kind.defaultValue
        : undefined
    const currentValue = matched ?? fallback
    descriptors.push({
      id: option.id,
      label: option.label,
      ...(option.description ? { description: option.description } : {}),
      ...(option.category ? { category: option.category } : {}),
      kind: {
        type: 'select',
        ...(currentValue !== undefined ? { currentValue } : {}),
        choices: option.kind.choices.map((choice) => ({
          value: choice.value,
          label: choice.label,
          ...(choice.description ? { description: choice.description } : {})
        }))
      },
      valueSource:
        rawPicked !== undefined && matched === rawPicked
          ? 'applied'
          : currentValue !== undefined
            ? 'default'
            : 'unknown',
      transport: 'agent-session',
      settable: option.kind.choices.length > 0
    })
  }

  return {
    descriptors,
    effectiveModelId,
    effectiveModelLabel,
    validOptionIds,
    validChoiceValuesByOption
  }
}

/** Merges one target-agent option pick and prunes secondary options incompatible with a newly picked model. */
export function applyTargetAgentOptionPick(args: {
  agent: string
  host: TargetAgentHostCatalog | null
  currentOptions?: Readonly<Record<string, string>>
  optionId: string
  value: SessionOptionValue
}): {
  options: Record<string, string> | undefined
  modelLabel: string | undefined
} {
  const { agent, host, currentOptions, optionId, value } = args
  const stringValue = typeof value === 'boolean' ? String(value) : value
  const next: Record<string, string> = { ...currentOptions }
  if (stringValue.length > 0) {
    next[optionId] = stringValue
  } else {
    delete next[optionId]
  }
  const built = buildTargetAgentOptionDescriptors({
    agent,
    host,
    pickedOptions: next,
    loading: false
  })
  const cleaned: Record<string, string> = {}
  for (const [key, entryValue] of Object.entries(next)) {
    if (!entryValue) {
      continue
    }
    if (key !== 'model' && !built.validOptionIds.has(key)) {
      continue
    }
    const allowedChoices = built.validChoiceValuesByOption.get(key)
    if (
      key !== 'model' &&
      allowedChoices &&
      allowedChoices.size > 0 &&
      !allowedChoices.has(entryValue)
    ) {
      continue
    }
    cleaned[key] = entryValue
  }
  return {
    options: Object.keys(cleaned).length > 0 ? cleaned : undefined,
    modelLabel: built.effectiveModelLabel
  }
}
