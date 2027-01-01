import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import {
  managedWebHarnessEntries,
  managedWebModelChoices
} from './native-chat-harness-switcher-managed-models'

vi.mock('@/app-shell/platform/managed-web-mode', () => ({
  isManagedWebClient: vi.fn()
}))

const managedWebClientMock = vi.mocked(isManagedWebClient)

const SHUFFLED_IDS = [
  'tenant/guanlan-pro',
  'openai/gpt-4',
  'tenant/guanlan-ultra',
  'tenant/guanlan-simple',
  'tenant/custom-extra',
  'tenant/guanlan-auto'
] as const

const ORDERED_TENANT_IDS = [
  'tenant/guanlan-auto',
  'tenant/guanlan-simple',
  'tenant/guanlan-pro',
  'tenant/guanlan-ultra',
  'tenant/custom-extra'
]

function choicesWithValues(values: readonly string[]): { value: string }[] {
  return values.map((value) => ({ value }))
}

function entryWithModelIds(ids: readonly string[]): AgentPickerEntry {
  return {
    catalog: { models: ids.map((id) => ({ id })) }
  } as unknown as AgentPickerEntry
}

function modelIdsOf(entry: AgentPickerEntry): string[] {
  return 'models' in entry.catalog ? entry.catalog.models.map((model) => model.id) : []
}

describe('managed web client', () => {
  beforeEach(() => {
    managedWebClientMock.mockReturnValue(true)
  })

  it('filters non-tenant choices and orders the guanlan tiers auto → simple → pro → ultra', () => {
    const choices = choicesWithValues(SHUFFLED_IDS)
    expect(managedWebModelChoices(choices).map((choice) => choice.value)).toEqual(
      ORDERED_TENANT_IDS
    )
  })

  it('filters non-tenant catalog models and orders the guanlan tiers auto → simple → pro → ultra', () => {
    const entries = [entryWithModelIds(SHUFFLED_IDS)]
    expect(modelIdsOf(managedWebHarnessEntries(entries)[0])).toEqual(ORDERED_TENANT_IDS)
  })

  it('reorders an all-tenant list even when its length is unchanged', () => {
    const shuffled = ['tenant/guanlan-pro', 'tenant/guanlan-simple', 'tenant/guanlan-ultra']
    const ordered = ['tenant/guanlan-simple', 'tenant/guanlan-pro', 'tenant/guanlan-ultra']

    expect(
      managedWebModelChoices(choicesWithValues(shuffled)).map((choice) => choice.value)
    ).toEqual(ordered)

    const entry = entryWithModelIds(shuffled)
    const [result] = managedWebHarnessEntries([entry])
    expect(modelIdsOf(result)).toEqual(ordered)
    expect(result).not.toBe(entry)
  })

  it('keeps unranked tenant models in their original relative order after the tiers', () => {
    const choices = choicesWithValues([
      'tenant/zed-extra',
      'tenant/guanlan-ultra',
      'tenant/alpha-extra',
      'tenant/guanlan-simple',
      'tenant/guanlan-pro'
    ])
    expect(managedWebModelChoices(choices).map((choice) => choice.value)).toEqual([
      'tenant/guanlan-simple',
      'tenant/guanlan-pro',
      'tenant/guanlan-ultra',
      'tenant/zed-extra',
      'tenant/alpha-extra'
    ])
  })

  it('returns the original entry when filtering and sorting change nothing', () => {
    const entry = entryWithModelIds(['tenant/guanlan-simple', 'tenant/guanlan-pro'])
    expect(managedWebHarnessEntries([entry])[0]).toBe(entry)
  })
})

describe('non-managed client', () => {
  beforeEach(() => {
    managedWebClientMock.mockReturnValue(false)
  })

  it('returns the choices untouched, without filtering or reordering', () => {
    const choices = choicesWithValues(SHUFFLED_IDS)
    expect(managedWebModelChoices(choices)).toBe(choices)
  })

  it('returns the entries untouched, without filtering or reordering', () => {
    const entries = [entryWithModelIds(SHUFFLED_IDS)]
    expect(managedWebHarnessEntries(entries)).toBe(entries)
    expect(modelIdsOf(entries[0])).toEqual([...SHUFFLED_IDS])
  })
})
