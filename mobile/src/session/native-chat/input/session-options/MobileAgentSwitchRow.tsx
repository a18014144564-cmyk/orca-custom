import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useState } from 'react'
import { tuiAgentDisplayName } from '../../../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import { ListGroup, ListRow } from '../../../../components/list/ListGroup'
import { useMobileNewTabAgentOptions } from '../../../agent-launch/use-mobile-new-tab-agent-options'
import { useMobileRegisteredAgents } from '../../agent-session/use-mobile-registered-agent'
import { SessionOptionCaption } from './MobileNativeChatSessionOptionRows'
import type { MobileAgentSwitch } from './use-mobile-agent-switch'

type AgentChoice = { agent: string; label: string }

export function MobileAgentSwitchRow({
  picker,
  disabled,
  working,
  modelLabel,
  catalogLoading,
  onAgentChosen
}: {
  picker: MobileAgentSwitch
  disabled: boolean
  working: boolean
  modelLabel?: string
  catalogLoading?: boolean
  onAgentChosen?: () => void
}) {
  const t = useMobileTranslation()

  const [open, setOpen] = useState(false)
  const isSharedWorktree = picker.source.worktreeId.startsWith('shared:')
  const rowDisabled = disabled || picker.unavailable !== undefined
  const probeOpen = open && !rowDisabled
  const { options, loadState } = useMobileNewTabAgentOptions({
    ...picker.source,
    open: probeOpen && !isSharedWorktree,
    prefetch: false
  })
  const registeredAgents = useMobileRegisteredAgents(
    picker.source.client,
    probeOpen && picker.source.connState === 'connected'
  )

  const selected = picker.target ?? picker.active
  const choices: AgentChoice[] = [picker.active]
  const seen = new Set<string>([picker.active.agent])
  const addChoice = (choice: AgentChoice) => {
    if (!seen.has(choice.agent)) {
      seen.add(choice.agent)
      choices.push(choice)
    }
  }

  if (!isSharedWorktree && loadState === 'loaded') {
    for (const option of options) {
      if (!option.cliOnly) {
        addChoice({ agent: option.agent, label: option.label })
      }
    }
    for (const row of registeredAgents ?? []) {
      if (row.managedRuntime) {
        addChoice({ agent: row.agent, label: tuiAgentDisplayName(row.agent) ?? row.agent })
      }
    }
  } else if (isSharedWorktree || loadState === 'other-runtime' || loadState === 'error') {
    for (const row of registeredAgents ?? []) {
      addChoice({ agent: row.agent, label: tuiAgentDisplayName(row.agent) ?? row.agent })
    }
  }

  const stillLoading =
    (!isSharedWorktree && loadState === 'loading') || registeredAgents === undefined

  return (
    <>
      <ListGroup>
        <ListRow
          title={t('fourZone.agent', 'Agent')}
          value={selected.label}
          navigates={!rowDisabled}
          disabled={rowDisabled}
          onPress={rowDisabled ? undefined : () => setOpen((value) => !value)}
        />
        {probeOpen &&
          choices.map((option) => (
            <ListRow
              key={option.agent}
              title={option.label}
              selected={option.agent === selected.agent}
              disabled={rowDisabled}
              onPress={() => {
                picker.choose(option)
                onAgentChosen?.()
                setOpen(false)
              }}
            />
          ))}
      </ListGroup>
      {picker.unavailable === 'host-unsupported' && (
        <SessionOptionCaption>
          {t(
            'fourZone.updateOrcaOnTheHostToSwitchAgents',
            'Update Orca on the host to switch agents in this chat.'
          )}
        </SessionOptionCaption>
      )}
      {picker.unavailable === 'host-unreachable' && (
        <SessionOptionCaption>
          {t('fourZone.connectToTheHostToSwitchAgents', 'Connect to the host to switch agents.')}
        </SessionOptionCaption>
      )}
      {probeOpen && choices.length === 1 && (
        <SessionOptionCaption>
          {stillLoading
            ? t('fourZone.loadingAgentsFromTheHost', 'Loading agents from the host…')
            : loadState === 'loaded' || registeredAgents !== undefined
              ? t(
                  'fourZone.noOtherChatAgentsAreAvailableOnThis',
                  'No other chat agents are available on this host.'
                )
              : t(
                  'fourZone.cannotLoadAgentsCheckTheHostConnection',
                  'Cannot load agents. Check the host connection.'
                )}
        </SessionOptionCaption>
      )}
      {picker.target && (
        <SessionOptionCaption>
          {catalogLoading
            ? t(
                'fourZone.loadingAvailableModelsForValue',
                'Loading available models for {{label}}…',
                { label: picker.target.label }
              )
            : t(
                'fourZone.valueTheNextMessageWillUseValueValue',
                '{{value0}}The next message will use {{label}}{{value2}} in this chat.',
                {
                  value0: working ? t('fourZone.afterReply', 'After this reply, ') : '',
                  label: picker.target.label,
                  value2: modelLabel ? `（${modelLabel}）` : ''
                }
              )}
        </SessionOptionCaption>
      )}
    </>
  )
}
