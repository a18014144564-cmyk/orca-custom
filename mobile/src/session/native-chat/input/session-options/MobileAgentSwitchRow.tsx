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
          title="智能体"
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
          当前主机版本暂不支持对话内切换智能体，请更新主机端 Orca。
        </SessionOptionCaption>
      )}
      {picker.unavailable === 'host-unreachable' && (
        <SessionOptionCaption>主机未连接，暂无法切换智能体。</SessionOptionCaption>
      )}
      {probeOpen && choices.length === 1 && (
        <SessionOptionCaption>
          {stillLoading
            ? '正在读取主机智能体…'
            : loadState === 'loaded' || registeredAgents !== undefined
              ? '当前主机没有其他可用的聊天智能体'
              : '暂时无法获取智能体，请检查主机连接'}
        </SessionOptionCaption>
      )}
      {picker.target && (
        <SessionOptionCaption>
          {catalogLoading
            ? `正在读取 ${picker.target.label} 的可用模型…`
            : `${working ? '当前回复结束后，' : ''}下一条消息将由 ${picker.target.label}${
                modelLabel ? `（${modelLabel}）` : ''
              } 接续本对话。`}
        </SessionOptionCaption>
      )}
    </>
  )
}
