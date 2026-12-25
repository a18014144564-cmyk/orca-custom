import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'

/** Hosted customers pick from their tenant's models only; public free tiers stay out of the picker. */
function managedWebModelCatalog(entry: AgentPickerEntry): AgentPickerEntry {
  if (!('models' in entry.catalog)) {
    return entry
  }
  const models = entry.catalog.models.filter((model) => model.id.startsWith('tenant/'))
  return models.length === entry.catalog.models.length
    ? entry
    : { ...entry, catalog: { ...entry.catalog, models } }
}

export function managedWebHarnessEntries(entries: AgentPickerEntry[]): AgentPickerEntry[] {
  return isManagedWebClient() ? entries.map(managedWebModelCatalog) : entries
}
