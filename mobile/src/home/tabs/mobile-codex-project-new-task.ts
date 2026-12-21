import { useCallback, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { isTuiAgent } from '../../../../src/shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../src/shared/agent-launch/catalog/tui-agent'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { randomV4Uuid } from '../../platform/random-v4-uuid'
import { decodeHostStatusReply, readHostStatusReply } from '../../query/host-status-query'
import { reserveMobileAgentLaunch } from '../../session/agent-launch/mobile-agent-launch-reservation'
import { launchAgentInExistingWorkspace } from '../../session/agent-launch/mobile-existing-agent-launch'
import {
  loadMobileAgentLaunchContext,
  newTabAgentOptionsFrom
} from '../../session/agent-launch/mobile-new-tab-agent-loader'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { MobileCodexProjectRow } from './mobile-codex-projects'

export type MobileProjectNewTaskResult =
  | { kind: 'opened'; paneKey?: string }
  | { kind: 'fallback' }
  | { kind: 'failed'; message: string }

function pickDefaultProjectAgent(settings: unknown, detectedAgents: unknown[]): TuiAgent | null {
  const firstOption = newTabAgentOptionsFrom(settings, detectedAgents)[0]?.agent
  if (firstOption) {
    return firstOption
  }
  const configured =
    settings && typeof settings === 'object' && 'defaultTuiAgent' in settings
      ? (settings as { defaultTuiAgent?: unknown }).defaultTuiAgent
      : null
  return typeof configured === 'string' && isTuiAgent(configured) ? configured : null
}

export async function startNewTaskInMobileProject(args: {
  client: RpcClient
  worktreeId: string
}): Promise<MobileProjectNewTaskResult> {
  const [capabilities, context] = await Promise.all([
    readHostStatusReply(args.client)
      .then((reply) => decodeHostStatusReply(reply)?.status?.capabilities ?? [])
      .catch(() => [] as string[]),
    loadMobileAgentLaunchContext({ client: args.client, worktreeId: args.worktreeId }).catch(
      () => null
    )
  ])
  if (!context) {
    return { kind: 'fallback' }
  }
  const agent = pickDefaultProjectAgent(context.settings, context.detectedAgents)
  if (!agent) {
    return { kind: 'fallback' }
  }
  const reservation = reserveMobileAgentLaunch(agent, capabilities, randomV4Uuid)
  const launched = await launchAgentInExistingWorkspace({
    client: args.client,
    hostCapabilities: capabilities,
    worktreeId: args.worktreeId,
    agent,
    launchSource: 'mobile_project_new_task',
    reservation
  })
  if (launched.kind === 'launched') {
    const paneKey =
      launched.result.outcome.kind === 'structured'
        ? chatPaneKey(launched.result.outcome.sessionId)
        : launched.result.outcome.paneKey
    return paneKey ? { kind: 'opened', paneKey } : { kind: 'opened' }
  }
  if (launched.kind === 'unsupported' || launched.kind === 'tab-closed') {
    return { kind: 'fallback' }
  }
  return { kind: 'failed', message: launched.message }
}

export function useMobileProjectNewTask(args: {
  clientOf: (hostId: string) => RpcClient | null
  hostStates: Readonly<Record<string, ConnectionState>>
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree, paneKey?: string) => void
}): {
  creatingProjectKey: string | null
  handleNewTask: (project: MobileCodexProjectRow) => void
} {
  const t = useMobileTranslation()
  const [creatingProjectKey, setCreatingProjectKey] = useState<string | null>(null)
  const inFlightRef = useRef<string | null>(null)

  const handleNewTask = useCallback(
    (project: MobileCodexProjectRow) => {
      if (inFlightRef.current !== null) {
        return
      }
      const { host } = project
      const row = project.primaryItem.row
      if (
        host.credentialStatus === 'missing' ||
        host.credentialStatus === 'temporarily-unavailable'
      ) {
        args.onOpenHost(host)
        return
      }
      const client = args.clientOf(host.id)
      if (!client || args.hostStates[host.id] !== 'connected') {
        Alert.alert(
          t('fourZone.connectDeviceForNewTask', 'Connect this device to start a new task.')
        )
        return
      }
      inFlightRef.current = project.key
      setCreatingProjectKey(project.key)
      void startNewTaskInMobileProject({ client, worktreeId: row.worktreeId })
        .then((result) => {
          if (result.kind === 'opened') {
            args.onOpenWorktree(host, row, result.paneKey)
          } else if (result.kind === 'fallback') {
            args.onOpenWorktree(host, row)
          } else {
            Alert.alert(result.message)
          }
        })
        .catch(() => {
          args.onOpenWorktree(host, row)
        })
        .finally(() => {
          if (inFlightRef.current === project.key) {
            inFlightRef.current = null
            setCreatingProjectKey(null)
          }
        })
    },
    [args, t]
  )

  return { creatingProjectKey, handleNewTask }
}
