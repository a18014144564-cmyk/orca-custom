import { describe, expect, it } from 'vitest'
import {
  applyTargetAgentOptionPick,
  buildTargetAgentOptionDescriptors,
  type TargetAgentHostCatalog
} from './mobile-agent-switch-catalog'
import { mobileAgentSwitchPillLabel } from './use-mobile-agent-switch'

const claudeHost: TargetAgentHostCatalog = {
  catalog: {
    origin: 'live-session',
    fetchedAt: 1,
    models: [
      {
        id: 'claude-opus-4-6',
        label: 'Claude Opus 4.6',
        isDefault: true,
        defaultEffort: 'high',
        efforts: [
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'max', label: 'Max' }
        ],
        supportsFastMode: true,
        defaultFastMode: false
      },
      {
        id: 'claude-haiku-4-5',
        label: 'Claude Haiku 4.5',
        isDefault: false,
        defaultEffort: 'medium',
        efforts: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' }
        ],
        supportsFastMode: false
      }
    ]
  },
  seed: { model: 'claude-opus-4-6', effort: 'high' }
}

describe('mobile-agent-switch-catalog', () => {
  it('builds model and secondary option descriptors from host catalog and seed defaults', () => {
    const built = buildTargetAgentOptionDescriptors({
      agent: 'claude',
      host: claudeHost,
      loading: false
    })
    expect(built.effectiveModelId).toBe('claude-opus-4-6')
    expect(built.effectiveModelLabel).toBe('Claude Opus 4.6')
    const model = built.descriptors.find((row) => row.id === 'model')
    const effort = built.descriptors.find((row) => row.id === 'effort')
    expect(model?.kind.type === 'select' ? model.kind.currentValue : null).toBe('claude-opus-4-6')
    expect(model?.valueSource).toBe('default')
    expect(effort?.kind.type === 'select' ? effort.kind.currentValue : null).toBe('high')
  })

  it('prunes incompatible effort and fastMode when switching to a model without them', () => {
    const picked = applyTargetAgentOptionPick({
      agent: 'claude',
      host: claudeHost,
      currentOptions: { model: 'claude-opus-4-6', effort: 'max', fastMode: 'true' },
      optionId: 'model',
      value: 'claude-haiku-4-5'
    })
    expect(picked.options).toEqual({ model: 'claude-haiku-4-5' })
    expect(picked.modelLabel).toBe('Claude Haiku 4.5')
  })

  it('preserves compatible effort when changing to a model that supports it', () => {
    const picked = applyTargetAgentOptionPick({
      agent: 'claude',
      host: claudeHost,
      currentOptions: { model: 'claude-opus-4-6', effort: 'medium' },
      optionId: 'model',
      value: 'claude-haiku-4-5'
    })
    expect(picked.options).toEqual({ model: 'claude-haiku-4-5', effort: 'medium' })
  })

  it('formats switch pill label without duplicating the agent prefix', () => {
    expect(mobileAgentSwitchPillLabel({ label: 'Claude', modelLabel: 'Claude Opus 4.6' })).toBe(
      '→ Claude Opus 4.6'
    )
    expect(
      mobileAgentSwitchPillLabel({ label: 'Codex', modelLabel: 'TokenSwitch · GLM-5.4' })
    ).toBe('→ Codex · TokenSwitch · GLM-5.4')
    expect(mobileAgentSwitchPillLabel({ label: 'Antigravity' })).toBe('→ Antigravity')
  })
})
