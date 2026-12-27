import { useSyncExternalStore } from 'react'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { appStoreActions } from '@/store/actions'
import { startStructuredAgentLaunch } from '@/lib/agent-session/launch/structured-agent-session-launch'
import { callFengshenRpc, getActiveManagedRuntimeBinding } from './fengshen-rpc-client'

export const GUANLAN_MODEL_TIERS = [
  { value: 'tenant/guanlan-simple', label: '简单' },
  { value: 'tenant/guanlan-pro', label: '高级' },
  { value: 'tenant/guanlan-ultra', label: '超级' }
] as const

export type GuanlanModelTierValue = (typeof GUANLAN_MODEL_TIERS)[number]['value']

export const DEFAULT_GUANLAN_MODEL_TIER: GuanlanModelTierValue = 'tenant/guanlan-simple'

export type ManagedChatSessionEntry = {
  sessionId: string
  title: string
  createdAt: number
  initialPrompt?: string
  kind?: 'advisor' | 'collection_diagnosis'
}

export type ManagedChatSessionGroup<T> = {
  key: 'today' | 'yesterday' | 'earlier'
  label: '今天' | '昨天' | '更早'
  items: T[]
}

export function groupChatSessionsByRecency<T extends { createdAt: number }>(
  sessions: readonly T[],
  nowMs = Date.now()
): ManagedChatSessionGroup<T>[] {
  const localDate = new Date(nowMs)
  const todayStart = localDate.setHours(0, 0, 0, 0)
  localDate.setDate(localDate.getDate() - 1)
  const yesterdayStart = localDate.setHours(0, 0, 0, 0)
  const todayGroup: ManagedChatSessionGroup<T> = { key: 'today', label: '今天', items: [] }
  const yesterdayGroup: ManagedChatSessionGroup<T> = { key: 'yesterday', label: '昨天', items: [] }
  const earlierGroup: ManagedChatSessionGroup<T> = { key: 'earlier', label: '更早', items: [] }
  const sortedSessions = [...sessions].sort((a, b) => b.createdAt - a.createdAt)
  for (const session of sortedSessions) {
    const group =
      session.createdAt >= todayStart
        ? todayGroup
        : session.createdAt >= yesterdayStart
          ? yesterdayGroup
          : earlierGroup
    group.items.push(session)
  }
  return [todayGroup, yesterdayGroup, earlierGroup].filter(({ items }) => items.length > 0)
}

type ManagedChatStoreState = {
  sessions: ManagedChatSessionEntry[]
  activeSessionId: string | null
  creating: boolean
  historyLoaded: boolean
  error: string | null
}

const STORAGE_KEY = 'orca.managedChatSessions'

function readStoredSessions(): ManagedChatSessionEntry[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.filter(
      (item): item is ManagedChatSessionEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.sessionId === 'string' &&
        item.sessionId.length > 0 &&
        typeof item.title === 'string' &&
        (item.kind === undefined || item.kind === 'advisor' || item.kind === 'collection_diagnosis')
    )
  } catch {
    return []
  }
}

function persistSessions(sessions: readonly ManagedChatSessionEntry[]): void {
  try {
    const recentSessions = sessions.slice(0, 30).map(({ sessionId, title, createdAt, kind }) => ({
      sessionId,
      title,
      createdAt,
      kind
    }))
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(recentSessions))
  } catch {
    // Ignore storage restrictions.
  }
}

let state: ManagedChatStoreState = {
  sessions: typeof window !== 'undefined' ? readStoredSessions() : [],
  activeSessionId: null,
  creating: false,
  historyLoaded: false,
  error: null
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setState(updater: (prev: ManagedChatStoreState) => ManagedChatStoreState): void {
  state = updater(state)
  emit()
}

export function subscribeManagedChatStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getManagedChatStoreSnapshot(): ManagedChatStoreState {
  return state
}

export function useManagedChatStore<T = ManagedChatStoreState>(
  selector?: (state: ManagedChatStoreState) => T
): T {
  return useSyncExternalStore(
    subscribeManagedChatStore,
    () =>
      selector
        ? selector(getManagedChatStoreSnapshot())
        : (getManagedChatStoreSnapshot() as unknown as T),
    () =>
      selector
        ? selector(getManagedChatStoreSnapshot())
        : (getManagedChatStoreSnapshot() as unknown as T)
  )
}

export function selectManagedChatSession(sessionId: string | null): void {
  setState((prev) => ({ ...prev, activeSessionId: sessionId, error: null }))
  appStoreActions.setActiveView('terminal')
}

export function resetToNewManagedChat(): void {
  selectManagedChatSession(null)
}

export function startCollectionDiagnosisChat(options?: {
  title?: string
}): ManagedChatSessionEntry {
  const entry: ManagedChatSessionEntry = {
    sessionId: `diag-${createNonSecureContextUuid()}`,
    title: options?.title?.trim() || '数据采集诊断',
    createdAt: Date.now(),
    kind: 'collection_diagnosis'
  }
  setState((prev) => {
    const sessions = [entry, ...prev.sessions]
    persistSessions(sessions)
    return { ...prev, sessions, activeSessionId: entry.sessionId, error: null }
  })
  appStoreActions.setActiveView('terminal')
  return entry
}

export function startNewManagedAdvisorChat(options?: {
  title?: string
  prompt?: string
  model?: string
}): ManagedChatSessionEntry | null {
  const binding = getActiveManagedRuntimeBinding()
  if (!binding) {
    setState((prev) => ({
      ...prev,
      error: '当前登录会话已断开，请重新登录后再发起对话。'
    }))
    return null
  }
  appStoreActions.setActiveView('terminal')
  setState((prev) => ({ ...prev, creating: true, error: null }))
  try {
    const trimmedPrompt = options?.prompt?.trim()
    const selectedModel = options?.model?.trim() || DEFAULT_GUANLAN_MODEL_TIER
    const launch = startStructuredAgentLaunch(FLOATING_TERMINAL_WORKTREE_ID, 'opencode', {
      requestId: createNonSecureContextUuid(),
      executionHostId: binding.executionHostId,
      activate: true,
      launchOptions: { model: selectedModel },
      ...(trimmedPrompt
        ? {
            prompt: trimmedPrompt,
            promptDelivery: 'submit-after-ready' as const
          }
        : {})
    })
    const cleanTitle = options?.title?.trim().slice(0, 32)
    const entry: ManagedChatSessionEntry = {
      sessionId: launch.sessionId,
      title: cleanTitle || trimmedPrompt?.slice(0, 20) || `参谋对话 ${state.sessions.length + 1}`,
      createdAt: Date.now(),
      ...(trimmedPrompt ? { initialPrompt: trimmedPrompt } : {})
    }
    setState((prev) => {
      const nextSessions = [entry, ...prev.sessions.filter((s) => s.sessionId !== entry.sessionId)]
      persistSessions(nextSessions)
      return {
        ...prev,
        sessions: nextSessions,
        activeSessionId: entry.sessionId,
        creating: false,
        error: null
      }
    })
    return entry
  } catch {
    setState((prev) => ({
      ...prev,
      creating: false,
      error: '创建参谋对话失败，请稍后重试。'
    }))
    return null
  }
}

export async function refreshManagedChatHistory(): Promise<void> {
  if (state.historyLoaded) {
    return
  }
  setState((prev) => ({ ...prev, historyLoaded: true }))
  try {
    const raw = await callFengshenRpc<unknown>('aiVault.listSessions', {}, 10_000)
    const rows = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { sessions?: unknown[] }).sessions)
        ? (raw as { sessions: unknown[] }).sessions
        : []
    const parsed: ManagedChatSessionEntry[] = []
    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        continue
      }
      const rec = row as Record<string, unknown>
      const structured =
        rec.structuredSession && typeof rec.structuredSession === 'object'
          ? (rec.structuredSession as Record<string, unknown>)
          : null
      const sid =
        (typeof structured?.sessionId === 'string' && structured.sessionId) ||
        (typeof rec.sessionId === 'string' && rec.sessionId) ||
        ''
      if (!sid) {
        continue
      }
      const title =
        (typeof rec.title === 'string' && rec.title.trim()) ||
        (typeof rec.firstUserMessage === 'string' && rec.firstUserMessage.trim().slice(0, 28)) ||
        '历史参谋对话'
      const createdAt = typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now()
      parsed.push({ sessionId: sid, title, createdAt })
    }
    if (parsed.length > 0) {
      setState((prev) => {
        const byId = new Map<string, ManagedChatSessionEntry>()
        for (const item of [...prev.sessions, ...parsed]) {
          if (!byId.has(item.sessionId)) {
            byId.set(item.sessionId, item)
          }
        }
        const merged = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
        persistSessions(merged)
        return { ...prev, sessions: merged }
      })
    }
  } catch {
    // Non-fatal: history stays empty until user creates a new session.
  }
}
