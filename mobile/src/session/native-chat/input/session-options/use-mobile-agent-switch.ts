import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { tuiAgentDisplayName } from '../../../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import type { StructuredAgentId } from '../../../../../../src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { isStructuredAgentId } from '../../../../../../src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { StructuredAgentSessionTargetSelection } from '../../../../../../src/shared/agent-session/requests/structured-agent-session-send-mutation'
import type { SessionOptionValue } from '../../../../../../src/shared/native-chat/input/native-chat-session-options'
import type { useMobileNewTabAgentOptions } from '../../../agent-launch/use-mobile-new-tab-agent-options'
import type { useMobileStructuredNativeChatSendBridge } from '../../composer/delivery/use-mobile-structured-native-chat-send-bridge'
import type { StructuredAgentSessionHostSupport } from '../../agent-session/mobile-structured-agent-session-host-support'
import {
  applyTargetAgentOptionPick,
  type TargetAgentHostCatalog
} from './mobile-agent-switch-catalog'

type Send = Parameters<typeof useMobileStructuredNativeChatSendBridge>[0]['sendStructured']
type Source = Omit<
  Parameters<typeof useMobileNewTabAgentOptions>[0],
  'open' | 'prefetch' | 'hostCapabilities'
>

export type MobileAgentSwitchTarget = {
  agent: StructuredAgentId
  label: string
  options?: Readonly<Record<string, string>>
  modelLabel?: string
}

type StoredSwitch = MobileAgentSwitchTarget & {
  pickedFromAgent: string
}

export type MobileAgentSwitchUnavailableReason = 'host-unsupported' | 'host-unreachable' | 'probing'

// Persist pending switches across navigation/remounts until a send commits them or the chat moves agents.
const storedSwitches = new Map<string, StoredSwitch>()
const listeners = new Set<() => void>()

function subscribeSwitches(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifySwitches(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function readMobileAgentSwitch(scope: string): StoredSwitch | undefined {
  return storedSwitches.get(scope)
}

export function setMobileAgentSwitch(scope: string, next: StoredSwitch | null): void {
  if (next === null) {
    if (!storedSwitches.delete(scope)) {
      return
    }
  } else {
    storedSwitches.set(scope, next)
  }
  notifySwitches()
}

export function clearAllMobileAgentSwitchesForTests(): void {
  storedSwitches.clear()
  notifySwitches()
}

export function mobileAgentSwitchPillLabel(
  target: Pick<MobileAgentSwitchTarget, 'label' | 'modelLabel'>
): string {
  const model = target.modelLabel?.trim()
  if (!model) {
    return `→ ${target.label}`
  }
  if (model.toLowerCase().startsWith(target.label.toLowerCase())) {
    return `→ ${model}`
  }
  return `→ ${target.label} · ${model}`
}

export function useMobileAgentSwitch({
  agent,
  sessionId,
  hostSupport,
  send,
  ...source
}: Source & {
  agent?: string
  sessionId: string | null
  hostSupport?: Pick<
    StructuredAgentSessionHostSupport,
    'switchCapabilities' | 'modelEffortDiscovery'
  > | null
  send: Send
}) {
  const capabilities = hostSupport?.switchCapabilities
  const capabilitiesKnown = hostSupport != null
  const supportsEffortDiscovery = hostSupport?.modelEffortDiscovery === true
  const scope = JSON.stringify([source.hostId, source.worktreeId, sessionId])
  const stored = useSyncExternalStore(
    subscribeSwitches,
    () => storedSwitches.get(scope),
    () => undefined
  )

  const unavailable: MobileAgentSwitchUnavailableReason | undefined =
    source.connState !== 'connected'
      ? 'host-unreachable'
      : !capabilitiesKnown
        ? 'probing'
        : capabilities
          ? undefined
          : 'host-unsupported'

  // Clear a stored pick once the chat switches to another agent (committed) or matches the running agent.
  useEffect(() => {
    if (!stored || !agent) {
      return
    }
    if (stored.agent === agent || stored.pickedFromAgent !== agent) {
      setMobileAgentSwitch(scope, null)
    }
  }, [agent, scope, stored])

  const target: MobileAgentSwitchTarget | null =
    !unavailable && stored && agent && stored.agent !== agent && stored.pickedFromAgent === agent
      ? {
          agent: stored.agent,
          label: stored.label,
          ...(stored.options ? { options: stored.options } : {}),
          ...(stored.modelLabel ? { modelLabel: stored.modelLabel } : {})
        }
      : null

  const choose = useCallback(
    (next: { agent: string; label: string }) => {
      if (!agent || unavailable) {
        return
      }
      if (next.agent === agent) {
        setMobileAgentSwitch(scope, null)
        return
      }
      if (!isStructuredAgentId(next.agent)) {
        return
      }
      const existing = storedSwitches.get(scope)
      if (existing && existing.agent === next.agent && existing.pickedFromAgent === agent) {
        return
      }
      setMobileAgentSwitch(scope, {
        agent: next.agent,
        label: next.label,
        pickedFromAgent: agent
      })
    },
    [agent, scope, unavailable]
  )

  const setTargetOption = useCallback(
    (optionId: string, value: SessionOptionValue, host: TargetAgentHostCatalog | null) => {
      if (!agent || unavailable) {
        return
      }
      const existing = storedSwitches.get(scope)
      if (!existing || existing.pickedFromAgent !== agent || existing.agent === agent) {
        return
      }
      const applied = applyTargetAgentOptionPick({
        agent: existing.agent,
        host,
        currentOptions: existing.options,
        optionId,
        value
      })
      setMobileAgentSwitch(scope, {
        ...existing,
        ...(applied.options ? { options: applied.options } : { options: undefined }),
        ...(applied.modelLabel ? { modelLabel: applied.modelLabel } : { modelLabel: undefined })
      })
    },
    [agent, scope, unavailable]
  )

  const sendToAgent = useCallback<Send>(
    (text, images, deadline, attachments, skills, intent) => {
      if (
        !target ||
        intent?.queued ||
        intent?.goal ||
        intent?.message ||
        intent?.usageLimitContinuationOfTurnItemId ||
        text.trimStart().startsWith('/')
      ) {
        return send(text, images, deadline, attachments, skills, intent)
      }
      if (!capabilities || source.connState !== 'connected') {
        return Promise.resolve('rejected')
      }
      const targetSelection: StructuredAgentSessionTargetSelection = {
        agent: target.agent,
        ...(target.options && Object.keys(target.options).length > 0
          ? { options: target.options }
          : {})
      }
      return send(text, images, deadline, attachments, skills, {
        ...intent,
        targetSelection
      })
    },
    [capabilities, send, source.connState, target]
  )

  const picker = useMemo(
    () =>
      agent && sessionId && isStructuredAgentId(agent)
        ? {
            sessionId,
            source: {
              ...source,
              hostCapabilities: capabilities ?? null
            },
            supportsEffortDiscovery,
            unavailable,
            active: { agent, label: tuiAgentDisplayName(agent) ?? agent },
            target,
            choose,
            setTargetOption
          }
        : undefined,
    [
      agent,
      capabilities,
      choose,
      sessionId,
      setTargetOption,
      source.client,
      source.connState,
      source.hostId,
      source.worktreeId,
      supportsEffortDiscovery,
      target,
      unavailable
    ]
  )

  return { picker, sendToAgent }
}

export type MobileAgentSwitch = NonNullable<ReturnType<typeof useMobileAgentSwitch>['picker']>
