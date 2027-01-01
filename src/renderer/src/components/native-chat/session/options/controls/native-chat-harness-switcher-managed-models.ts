import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'

const MANAGED_WEB_MODEL_ORDER: Readonly<Record<string, number>> = {
  'tenant/guanlan-auto': 0,
  'tenant/guanlan-simple': 1,
  'tenant/guanlan-pro': 2,
  'tenant/guanlan-ultra': 3
}

function managedWebModelRank(id: string): number {
  return MANAGED_WEB_MODEL_ORDER[id] ?? Number.MAX_SAFE_INTEGER
}

function sortManagedWebModels<T>(items: readonly T[], idOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => managedWebModelRank(idOf(a)) - managedWebModelRank(idOf(b)))
}

export function managedWebModelChoices<T extends { value: string }>(
  choices: readonly T[]
): readonly T[] {
  if (!isManagedWebClient()) {
    return choices
  }
  return sortManagedWebModels(
    choices.filter((choice) => choice.value.startsWith('tenant/')),
    (choice) => choice.value
  )
}

/** Hosted customers pick from their tenant's models only; public free tiers stay out of the picker. */
function managedWebModelCatalog(entry: AgentPickerEntry): AgentPickerEntry {
  if (!('models' in entry.catalog)) {
    return entry
  }
  const original = entry.catalog.models
  const models = sortManagedWebModels(
    original.filter((model) => model.id.startsWith('tenant/')),
    (model) => model.id
  )
  const unchanged =
    models.length === original.length && models.every((model, index) => model === original[index])
  return unchanged ? entry : { ...entry, catalog: { ...entry.catalog, models } }
}

export function managedWebHarnessEntries(entries: AgentPickerEntry[]): AgentPickerEntry[] {
  return isManagedWebClient() ? entries.map(managedWebModelCatalog) : entries
}
