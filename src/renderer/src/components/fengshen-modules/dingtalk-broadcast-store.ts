import { useSyncExternalStore } from 'react'
import { callFengshenRpc } from './fengshen-rpc-client'
import type {
  UiBroadcastAuditLogEntry,
  UiBroadcastChannelSummary,
  UiBroadcastSendOutcome,
  UiCronBroadcastSummary
} from './types'

export type RobotBroadcastTabKey = 'tasks' | 'channels'

export type DingTalkBroadcastStoreState = {
  channels: UiBroadcastChannelSummary[]
  logs: UiBroadcastAuditLogEntry[]
  loading: boolean
  loaded: boolean
  error: string | null
}

let state: DingTalkBroadcastStoreState = {
  channels: [],
  logs: [],
  loading: false,
  loaded: false,
  error: null
}

let requestedTab: RobotBroadcastTabKey | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setState(patch: Partial<DingTalkBroadcastStoreState>): void {
  state = { ...state, ...patch }
  emit()
}

export function requestRobotBroadcastTab(tab: RobotBroadcastTabKey): void {
  requestedTab = tab
  emit()
}

export function consumeRequestedRobotBroadcastTab(): RobotBroadcastTabKey | null {
  const next = requestedTab
  requestedTab = null
  return next
}

export function resetDingTalkBroadcastStoreForTest(): void {
  state = { channels: [], logs: [], loading: false, loaded: false, error: null }
  requestedTab = null
  emit()
}

export function useDingTalkBroadcastState(): DingTalkBroadcastStoreState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => state,
    () => state
  )
}

export async function refreshDingTalkBroadcastChannels(): Promise<UiBroadcastChannelSummary[]> {
  const res = await callFengshenRpc<{ channels?: UiBroadcastChannelSummary[] }>(
    'fengshen.dingtalkBroadcast.list',
    {},
    10_000
  )
  const channels = Array.isArray(res?.channels) ? res.channels : []
  setState({ channels, loaded: true, error: null })
  return channels
}

export async function refreshDingTalkBroadcastData(): Promise<void> {
  setState({ loading: true, error: null })
  try {
    const [listRes, logsRes] = await Promise.all([
      callFengshenRpc<{ channels?: UiBroadcastChannelSummary[] }>(
        'fengshen.dingtalkBroadcast.list',
        {},
        10_000
      ),
      callFengshenRpc<{ logs?: UiBroadcastAuditLogEntry[] }>(
        'fengshen.dingtalkBroadcast.logs',
        { limit: 50 },
        10_000
      )
    ])
    setState({
      channels: Array.isArray(listRes?.channels) ? listRes.channels : [],
      logs: Array.isArray(logsRes?.logs) ? logsRes.logs : [],
      loading: false,
      loaded: true,
      error: null
    })
  } catch (err) {
    setState({
      loading: false,
      loaded: true,
      error: err instanceof Error && err.message ? err.message : '暂时无法加载播报群配置，请稍后重试。'
    })
  }
}

export async function createDingTalkBroadcastChannel(input: {
  name: string
  webhookUrl: string
  secret: string
  remark?: string
  enabled?: boolean
}): Promise<UiBroadcastChannelSummary> {
  const res = await callFengshenRpc<{ ok: true; channel: UiBroadcastChannelSummary }>(
    'fengshen.dingtalkBroadcast.create',
    input,
    15_000
  )
  await refreshDingTalkBroadcastData()
  return res.channel
}

export async function updateDingTalkBroadcastChannel(input: {
  id: string
  name?: string
  webhookUrl?: string
  secret?: string
  remark?: string
  enabled?: boolean
}): Promise<UiBroadcastChannelSummary> {
  const res = await callFengshenRpc<{ ok: true; channel: UiBroadcastChannelSummary }>(
    'fengshen.dingtalkBroadcast.update',
    input,
    15_000
  )
  await refreshDingTalkBroadcastData()
  return res.channel
}

export async function deleteDingTalkBroadcastChannel(id: string): Promise<void> {
  await callFengshenRpc<{ ok: true; id: string }>(
    'fengshen.dingtalkBroadcast.delete',
    { id },
    10_000
  )
  await refreshDingTalkBroadcastData()
}

export async function testDingTalkBroadcastChannel(id: string): Promise<UiBroadcastSendOutcome> {
  const res = await callFengshenRpc<UiBroadcastSendOutcome>(
    'fengshen.dingtalkBroadcast.test',
    { id },
    15_000
  )
  void refreshDingTalkBroadcastData()
  return res
}

export async function sendManualDingTalkBroadcast(input: {
  channelId: string
  title: string
  content: string
  confirmed: true
}): Promise<UiBroadcastSendOutcome> {
  const res = await callFengshenRpc<UiBroadcastSendOutcome>(
    'fengshen.dingtalkBroadcast.send',
    input,
    15_000
  )
  void refreshDingTalkBroadcastData()
  return res
}

export async function dispatchCronDingTalkBroadcast(input: {
  jobId: string
  jobName: string
  title?: string
  content: string
  broadcastChannelIds: string[]
}): Promise<UiCronBroadcastSummary> {
  const res = await callFengshenRpc<UiCronBroadcastSummary>(
    'fengshen.dingtalkBroadcast.dispatchCron',
    input,
    25_000
  )
  void refreshDingTalkBroadcastData()
  return res
}
